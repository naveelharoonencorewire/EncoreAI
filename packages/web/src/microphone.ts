const KEY = 'nudge.microphone';
const EVENT = 'nudge:microphone';
export interface MicrophoneState {
  active: boolean;
  label: string;
  level: number;
}
let state: MicrophoneState = { active: false, label: '', level: 0 };
export function microphoneState(): MicrophoneState {
  return state;
}
export function selectedMicrophone(): string {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}
export function selectMicrophone(id: string): void {
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    // the choice still holds for this launch
  }
  selected = id;
}
let selected: string | undefined;
export function microphoneChoice(): string {
  return selected ?? selectedMicrophone();
}
function publish(next: MicrophoneState): void {
  state = next;
  if (typeof window !== 'undefined') window.dispatchEvent?.(new Event(EVENT));
}
export function watchMicrophone(update: () => void): () => void {
  window.addEventListener(EVENT, update);
  return () => window.removeEventListener(EVENT, update);
}
export async function requestMicrophone(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access is unavailable. Open Nudge over HTTPS.');
  const id = microphoneChoice();
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { ...audio, ...(id ? { deviceId: { exact: id } } : {}) } });
  } catch (error) {
    if (!id || !['NotFoundError', 'OverconstrainedError'].includes((error as Error).name)) throw error;
    selectMicrophone('');
    window.dispatchEvent(
      new CustomEvent('nudge:notice', { detail: 'Your selected microphone is unavailable. Nudge is using the system default.' }),
    );
    return navigator.mediaDevices.getUserMedia({ audio });
  }
}

// reads the stream voice already uses, never opens another microphone or plays it to the speakers, and records, stores and uploads nothing
export function monitorMicrophone(stream: MediaStream, onEnded: () => void): () => void {
  const track = stream.getAudioTracks?.()[0];
  const label = track?.label || 'System default microphone';
  let context: AudioContext | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    track?.removeEventListener?.('ended', ended);
    void context?.close().catch(() => {});
    publish({ active: false, label: '', level: 0 });
  };
  const ended = (): void => {
    stop();
    onEnded();
  };
  track?.addEventListener?.('ended', ended);
  publish({ active: true, label, level: 0 });
  try {
    context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    void context.resume().catch(() => {});
    timer = setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      const power = samples.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0) / samples.length;
      publish({ active: true, label, level: track?.enabled === false ? 0 : Math.min(1, Math.sqrt(power) * 4) });
    }, 120);
  } catch {
    // voice still works on a device without an audio analyser
  }
  return stop;
}
