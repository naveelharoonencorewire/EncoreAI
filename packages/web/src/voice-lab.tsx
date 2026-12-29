import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import {
  VOICE_LAB_LINES,
  VOICE_LAB_OPENINGS,
  VOICE_LAB_PAUSE_MAX,
  VOICE_LAB_PAUSE_MIN,
  VOICE_LAB_SENSITIVITY_MAX,
  VOICE_LAB_SENSITIVITY_MIN,
  VOICE_LAB_TALK_MS,
  VOICE_LAB_TONES,
  VOICE_SPEED_MAX,
  VOICE_SPEED_MIN,
  voiceLabJson,
  voiceLabPresets,
  voiceLabSettings,
} from '@nudge/shared';
import type { VoiceLabConfig, VoiceLabFill, VoiceLabMode, VoiceLabSettings } from '@nudge/shared';
import { startVoiceLab } from './api';
import { isNativeApp } from './device-actions';
import './voice-lab.css';

const KEPT = 'nudge.voiceLab';

// the server decides by the host name, and the phone apps never offer the page
export function voiceLabOffered(): boolean {
  return !isNativeApp();
}

interface Line {
  id: number;
  text: string;
  now?: boolean;
}

interface Live {
  pc: RTCPeerConnection;
  dc: RTCDataChannel;
  finish?: () => void;
  timer?: ReturnType<typeof setTimeout>;
}

function hangUp(l: Live | null): void {
  if (!l) return;
  if (l.timer) clearTimeout(l.timer);
  try {
    l.dc.close();
  } catch {
    // already closed
  }
  for (const sender of l.pc.getSenders()) sender.track?.stop();
  l.pc.close();
}

function kept(defaults: VoiceLabSettings): VoiceLabSettings {
  try {
    const raw = localStorage.getItem(KEPT);
    return raw ? voiceLabSettings(JSON.parse(raw), defaults) : defaults;
  } catch {
    return defaults;
  }
}

interface Props {
  token: string;
  config: VoiceLabConfig;
  onClose: () => void;
}

interface FillsProps {
  label: string;
  fills: readonly VoiceLabFill[];
  value: string;
  now?: string;
  onFill: (text: string) => void;
}

// chips that fill a text box, which stays editable afterwards
function Fills({ label, fills, value, now, onFill }: FillsProps): JSX.Element {
  return (
    <div className="voice-lab-fills" role="group" aria-label={label}>
      {fills.map((f) => (
        <button
          key={f.label}
          type="button"
          className="voice-lab-fill"
          aria-pressed={value.trim() === f.text.trim()}
          onClick={() => onFill(f.text)}
        >
          {f.label}
          {now !== undefined && f.text.trim() === now.trim() && <span className="voice-lab-tag">now</span>}
        </button>
      ))}
    </div>
  );
}

function Now({ children }: { children: string }): JSX.Element {
  return <span className="voice-lab-now">Nudge now: {children}</span>;
}

export function VoiceLab({ token, config, onClose }: Props): JSX.Element {
  const [s, setS] = useState<VoiceLabSettings>(() => kept(config.defaults));
  const presets = voiceLabPresets(config.defaults);
  const [left, setLeft] = useState(config.left);
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState<VoiceLabMode | null>(null);
  const [pasted, setPasted] = useState('');
  const [copied, setCopied] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const live = useRef<Live | null>(null);
  const counter = useRef(0);

  useEffect(() => {
    try {
      localStorage.setItem(KEPT, JSON.stringify(s));
    } catch {
      // a browser that refuses storage still runs the page, only without remembering it
    }
  }, [s]);

  useEffect(() => {
    const held = live;
    return () => hangUp(held.current);
  }, []);

  const set = <K extends keyof VoiceLabSettings>(key: K, value: VoiceLabSettings[K]): void => setS((now) => ({ ...now, [key]: value }));

  const say = (text: string, now = false): void => {
    counter.current += 1;
    const line = { id: counter.current, text, now };
    setLines((all) => [line, ...all].slice(0, 60));
  };

  function close(): void {
    const l = live.current;
    live.current = null;
    hangUp(l);
  }

  const stop = (): void => {
    const finish = live.current?.finish;
    if (finish) finish();
    else close();
    setBusy(null);
  };

  async function connect(mode: VoiceLabMode, onEvent: (e: Record<string, unknown>) => void): Promise<Live> {
    const minted = await startVoiceLab(token, { mode, settings: s });
    setLeft(minted.left);
    if (!minted.clientSecret || !minted.realtimeUrl) throw new Error('This server has no voice model set up, so nothing can be played.');
    const pc = new RTCPeerConnection();
    pc.ontrack = (e) => {
      if (audio.current) audio.current.srcObject = e.streams[0];
    };
    if (mode === 'talk') {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const track of mic.getTracks()) pc.addTrack(track, mic);
    } else {
      pc.addTransceiver('audio', { direction: 'recvonly' });
    }
    const dc = pc.createDataChannel('oai-events');
    dc.onmessage = (m) => {
      try {
        onEvent(JSON.parse(String(m.data)) as Record<string, unknown>);
      } catch {
        // an event that isn't JSON says nothing the page shows
      }
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const answer = await fetch(minted.realtimeUrl, {
      method: 'POST',
      body: offer.sdp,
      headers: { authorization: `Bearer ${minted.clientSecret}`, 'content-type': 'application/sdp' },
    });
    if (!answer.ok) {
      pc.close();
      throw new Error(`The voice service refused the connection (${answer.status}).`);
    }
    await pc.setRemoteDescription({ type: 'answer', sdp: await answer.text() });
    const l: Live = { pc, dc };
    live.current = l;
    return l;
  }

  const failed = (e: Record<string, unknown>): string | null => {
    if (e.type !== 'error') return null;
    const detail = e.error as { message?: unknown } | undefined;
    return typeof detail?.message === 'string' ? detail.message : 'The voice service sent an error.';
  };

  async function play(): Promise<void> {
    const text = s.line.trim();
    if (!text) return say('Give it something to say first.');
    close();
    setBusy('read');
    try {
      const l = await connect('read', (e) => {
        if (e.type === 'output_audio_buffer.stopped') l.finish?.();
        const err = failed(e);
        if (err) {
          say(err);
          l.finish?.();
        }
      });
      l.finish = () => {
        close();
        setBusy(null);
      };
      l.timer = setTimeout(() => l.finish?.(), 90_000);
      l.dc.onopen = () => {
        say(`Playing in ${s.voice} at ${s.speed.toFixed(2)}`, true);
        l.dc.send(
          JSON.stringify({
            type: 'conversation.item.create',
            item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
          }),
        );
        l.dc.send(JSON.stringify({ type: 'response.create' }));
      };
    } catch (err) {
      say((err as Error).message);
      close();
      setBusy(null);
    }
  }

  async function talk(): Promise<void> {
    if (busy === 'talk') return stop();
    close();
    setBusy('talk');
    try {
      const l = await connect('talk', (e) => {
        if (e.type === 'conversation.item.input_audio_transcription.completed') say(`You: ${String(e.transcript ?? '')}`);
        if (e.type === 'response.output_audio_transcript.done') say(`Nudge: ${String(e.transcript ?? '')}`);
        const err = failed(e);
        if (err) say(err);
      });
      l.finish = () => {
        close();
        setBusy(null);
        say('Chat ended.');
      };
      l.timer = setTimeout(() => {
        say(`Chats stop after ${VOICE_LAB_TALK_MS / 60000} minutes. Start another to carry on.`);
        l.finish?.();
      }, VOICE_LAB_TALK_MS);
      l.dc.onopen = () => {
        say(`Chatting with ${s.voice}. Speak when you're ready.`, true);
        const greeting = s.greeting.trim();
        if (greeting) l.dc.send(JSON.stringify({ type: 'response.create', response: { instructions: greeting } }));
      };
    } catch (err) {
      say((err as Error).message);
      close();
      setBusy(null);
    }
  }

  async function copy(): Promise<void> {
    const json = voiceLabJson(s);
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setPasted(json);
      say("The browser wouldn't copy, so the settings are in the box below to copy by hand.");
    }
  }

  const load = (): void => {
    try {
      setS(voiceLabSettings(JSON.parse(pasted), config.defaults));
      say('Settings loaded.');
    } catch {
      say("That isn't settings copied from this page.");
    }
  };

  return (
    <div className="voice-lab" role="dialog" aria-modal="true" aria-labelledby="voice-lab-title">
      <div className="voice-lab-inner">
        <header className="voice-lab-head">
          <div>
            <h1 id="voice-lab-title">Voice Tests</h1>
            <p className="voice-lab-sub">
              {left} of {config.dailyCap} tests left today
            </p>
          </div>
          <button
            type="button"
            className="voice-lab-close"
            onClick={() => {
              stop();
              onClose();
            }}
          >
            Back to Nudge
          </button>
        </header>

        <section className="voice-lab-card" aria-labelledby="vl-presets">
          <h2 id="vl-presets">Start from</h2>
          <div className="voice-lab-voices" role="group" aria-labelledby="vl-presets">
            {presets.map((p) => (
              <button
                key={p.label}
                type="button"
                className="voice-lab-chip"
                aria-pressed={s.voice === p.voice && s.speed === p.speed && s.tone.trim() === p.tone.trim()}
                onClick={() => setS((now) => ({ ...now, voice: p.voice, speed: p.speed, tone: p.tone }))}
              >
                {p.label}
              </button>
            ))}
          </div>
        </section>

        <section className="voice-lab-card" aria-labelledby="vl-voice">
          <h2 id="vl-voice">Voice</h2>
          <div className="voice-lab-voices" role="radiogroup" aria-labelledby="vl-voice">
            {config.voices.map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={s.voice === v}
                className="voice-lab-chip"
                onClick={() => set('voice', v)}
              >
                {v}
                {v === config.defaults.voice && <span className="voice-lab-tag">now</span>}
              </button>
            ))}
          </div>
          <label className="voice-lab-slider">
            <span>
              Speed <b>{s.speed.toFixed(2)}</b> <Now>{config.defaults.speed.toFixed(2)}</Now>
            </span>
            <input
              type="range"
              min={VOICE_SPEED_MIN}
              max={VOICE_SPEED_MAX}
              step={0.05}
              value={s.speed}
              onChange={(e) => set('speed', Number(e.target.value))}
            />
          </label>
          <label className="voice-lab-field">
            <span>How it should sound</span>
            <textarea
              rows={3}
              value={s.tone}
              placeholder="Nothing added, as Nudge is now. Pick one below or write your own."
              onChange={(e) => set('tone', e.target.value)}
            />
          </label>
          <Fills
            label="Fill how it should sound"
            fills={VOICE_LAB_TONES}
            value={s.tone}
            now={config.defaults.tone}
            onFill={(t) => set('tone', t)}
          />
        </section>

        <section className="voice-lab-card" aria-labelledby="vl-read">
          <h2 id="vl-read">Hear it read a line</h2>
          <div className="voice-lab-field">
            <textarea rows={5} aria-label="What it says" value={s.line} onChange={(e) => set('line', e.target.value)} />
          </div>
          <Fills label="Fill what it says" fills={VOICE_LAB_LINES} value={s.line} onFill={(t) => set('line', t)} />
          <div className="voice-lab-row">
            <button type="button" className="voice-lab-go" disabled={busy !== null} onClick={() => void play()}>
              {busy === 'read' ? 'Playing' : 'Play'}
            </button>
            <button type="button" className="voice-lab-ghost" disabled={busy !== 'read'} onClick={stop}>
              Stop
            </button>
          </div>
        </section>

        <section className="voice-lab-card" aria-labelledby="vl-talk">
          <h2 id="vl-talk">Chat with it</h2>
          <label className="voice-lab-field">
            <span>How it opens the chat</span>
            <textarea
              rows={2}
              value={s.greeting}
              placeholder="Nothing, so it waits for you to speak first."
              onChange={(e) => set('greeting', e.target.value)}
            />
          </label>
          <Fills
            label="Fill how it opens the chat"
            fills={VOICE_LAB_OPENINGS}
            value={s.greeting}
            now={config.defaults.greeting}
            onFill={(t) => set('greeting', t)}
          />
          <label className="voice-lab-slider">
            <span>
              Pause before it replies <b>{s.pause} ms</b> <Now>{`${config.defaults.pause} ms`}</Now>
            </span>
            <input
              type="range"
              min={VOICE_LAB_PAUSE_MIN}
              max={VOICE_LAB_PAUSE_MAX}
              step={50}
              value={s.pause}
              onChange={(e) => set('pause', Number(e.target.value))}
            />
          </label>
          <label className="voice-lab-slider">
            <span>
              How loud speech must be to count <b>{s.sensitivity.toFixed(2)}</b> <Now>{config.defaults.sensitivity.toFixed(2)}</Now>
            </span>
            <input
              type="range"
              min={VOICE_LAB_SENSITIVITY_MIN}
              max={VOICE_LAB_SENSITIVITY_MAX}
              step={0.05}
              value={s.sensitivity}
              onChange={(e) => set('sensitivity', Number(e.target.value))}
            />
          </label>
          <div className="voice-lab-segmented" role="radiogroup" aria-label="Microphone">
            <button type="button" role="radio" aria-checked={s.noise === 'near_field'} onClick={() => set('noise', 'near_field')}>
              Headset or phone
              {config.defaults.noise === 'near_field' && <span className="voice-lab-tag">now</span>}
            </button>
            <button type="button" role="radio" aria-checked={s.noise === 'far_field'} onClick={() => set('noise', 'far_field')}>
              Laptop or speakerphone
              {config.defaults.noise === 'far_field' && <span className="voice-lab-tag">now</span>}
            </button>
          </div>
          <div className="voice-lab-row">
            <button type="button" className="voice-lab-go" disabled={busy === 'read'} onClick={() => void talk()}>
              {busy === 'talk' ? 'Stop chatting' : 'Start chatting'}
            </button>
          </div>
        </section>

        <section className="voice-lab-card" aria-labelledby="vl-share">
          <h2 id="vl-share">Share settings</h2>
          <div className="voice-lab-row">
            <button type="button" className="voice-lab-go" onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy settings'}
            </button>
            <button type="button" className="voice-lab-ghost" onClick={() => setS(config.defaults)}>
              Back to how Nudge sounds now
            </button>
          </div>
          <label className="voice-lab-field">
            <span>Paste settings</span>
            <textarea rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)} />
          </label>
          <div className="voice-lab-row">
            <button type="button" className="voice-lab-ghost" disabled={!pasted.trim()} onClick={load}>
              Load settings
            </button>
          </div>
        </section>

        <section className="voice-lab-card" aria-label="What happened" hidden={lines.length === 0}>
          <ul className="voice-lab-log" aria-live="polite">
            {lines.map((l) => (
              <li key={l.id} className={l.now ? 'now' : undefined}>
                {l.text}
              </li>
            ))}
          </ul>
        </section>
        <audio ref={audio} autoPlay />
      </div>
    </div>
  );
}
