import { useEffect, useRef, useState } from 'react';
import type { VoiceStatus } from './realtime/voice-controller';
import { microphoneChoice, microphoneState, requestMicrophone, selectMicrophone, watchMicrophone } from './microphone';
import { MicIcon } from './icons';
import { usePopover } from './popover';

export function MicrophoneSettings({ voice }: { voice: VoiceStatus }) {
  const [open, setOpen] = useState(false);
  const { box, trigger, pop } = usePopover(open, () => setOpen(false), { menu: false });
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [choice, setChoice] = useState(microphoneChoice);
  const [active, setActive] = useState(microphoneState);
  const [error, setError] = useState('');
  const [finding, setFinding] = useState(false);
  const generation = useRef(0);
  const alive = useRef(true);
  const probe = useRef<MediaStream | null>(null);
  const locked =
    active.active ||
    ['requesting_permission', 'connecting', 'listening', 'model_speaking', 'tool_running', 'waiting_clarify'].includes(voice.state);
  useEffect(() => {
    alive.current = true;
    const refresh = (): void => {
      void navigator.mediaDevices
        ?.enumerateDevices?.()
        .then((all) => {
          if (alive.current) setDevices(all.filter((device) => device.kind === 'audioinput'));
        })
        .catch(() => {
          if (alive.current) setError('Could not list microphones. Check microphone permission and try again.');
        });
    };
    refresh();
    navigator.mediaDevices?.addEventListener?.('devicechange', refresh);
    let lastLabel = '';
    const remove = watchMicrophone(() => {
      const next = microphoneState();
      setActive(next);
      setChoice(microphoneChoice());
      if (next.label !== lastLabel) {
        lastLabel = next.label;
        refresh();
      }
    });
    // a permission request answered after the app went to the background has to release the microphone it was granted
    const leave = (): void => {
      generation.current += 1;
      for (const track of probe.current?.getTracks() ?? []) track.stop();
      probe.current = null;
      setFinding(false);
    };
    const visibility = (): void => {
      if (document.hidden) leave();
    };
    window.addEventListener('pagehide', leave);
    window.addEventListener('nudge:background', leave);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      alive.current = false;
      generation.current += 1;
      for (const track of probe.current?.getTracks() ?? []) track.stop();
      probe.current = null;
      remove();
      navigator.mediaDevices?.removeEventListener?.('devicechange', refresh);
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('nudge:background', leave);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  async function find() {
    const current = ++generation.current;
    setFinding(true);
    setError('');
    try {
      // some browsers give device labels only while permission is in use
      const stream = await requestMicrophone();
      try {
        if (!alive.current || generation.current !== current) return;
        probe.current = stream;
        setChoice(microphoneChoice());
        const all = await navigator.mediaDevices.enumerateDevices();
        if (alive.current && generation.current === current) setDevices(all.filter((device) => device.kind === 'audioinput'));
      } finally {
        for (const track of stream.getTracks()) track.stop();
        if (probe.current === stream) probe.current = null;
      }
    } catch {
      if (alive.current && generation.current === current)
        setError('Could not access the microphone. Allow microphone access in your browser or device settings, then try again.');
    } finally {
      if (alive.current && generation.current === current) setFinding(false);
    }
  }
  return (
    <div className="microphone-settings" ref={box}>
      <button
        ref={trigger}
        type="button"
        className="side-action"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
      >
        <MicIcon />
        <span>Microphone</span>
      </button>
      {open && (
        <div className="microphone-options" role="dialog" aria-label="Microphone settings" ref={pop}>
          {active.active && <p>Using {active.label}</p>}
          <p>Nudge listens hands-free while voice is on.</p>
          <label>
            Voice input
            <select
              value={choice}
              disabled={locked || finding}
              onChange={(event) => {
                selectMicrophone(event.target.value);
                setChoice(event.target.value);
              }}
            >
              <option value="">System default</option>
              {choice && !devices.some((device) => device.deviceId === choice) && (
                <option value={choice}>Previously selected microphone (unavailable)</option>
              )}
              {devices
                .filter((device) => device.deviceId)
                .map((device, index) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || `Microphone ${index + 1}`}
                  </option>
                ))}
            </select>
          </label>
          <button type="button" onClick={() => void find()} disabled={locked || finding}>
            {finding ? 'Finding microphones…' : 'Find microphones'}
          </button>
          {locked && <p>Stop voice to change the microphone.</p>}
          {voice.mode === 'fake' && <p>The offline simulator uses the browser’s speech input. This selection applies to live voice.</p>}
          {active.active && (
            <label>
              Input level <meter min={0} max={1} value={active.level} aria-label="Microphone input level" />
            </label>
          )}
          <p>Your device controls which microphones are available. Connect a headset or external microphone, then refresh the list.</p>
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </div>
  );
}
