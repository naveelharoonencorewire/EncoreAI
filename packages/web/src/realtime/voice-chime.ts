const C5 = 523.25;
const E5 = 659.25;
const NOTE_SPACING = 0.065;

// Use the click to unlock audio, so the confirmation can play after the connection is ready.
export class VoiceChime {
  private context: AudioContext | null = null;
  private started = false;

  prepare(): AudioContext | null {
    try {
      this.context = new AudioContext();
      void this.context.resume().catch(() => {});
    } catch {
      // Voice can still work when Web Audio is unavailable.
    }
    return this.context;
  }

  ready(): void {
    if (this.started || !this.context) return;
    this.started = true;
    play(this.context, C5, E5);
  }

  finish(): void {
    const context = this.context;
    const started = this.started;
    this.context = null;
    this.started = false;
    if (!context) return;

    const close = () => void context.close().catch(() => {});
    if (started && play(context, E5, C5, close)) return;
    close();
  }
}

function play(context: AudioContext, from: number, to: number, onEnded?: () => void): boolean {
  if (context.state !== 'running') return false;
  try {
    const now = context.currentTime;
    // The second note swells in while the first is still ringing, making one soft cue.
    playNote(context, from, now, 0.075, 0.026, 0.26);
    playNote(context, to, now + NOTE_SPACING, 0.065, 0.052, 0.36, onEnded);
    return true;
  } catch {
    return false;
  }
}

function playNote(
  context: AudioContext,
  pitch: number,
  start: number,
  peak: number,
  attack: number,
  duration: number,
  onEnded?: () => void,
): void {
  const tone = context.createOscillator();
  const gain = context.createGain();
  const end = start + duration;
  tone.frequency.setValueAtTime(pitch, start);
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(peak, start + attack);
  gain.gain.exponentialRampToValueAtTime(peak * 0.55, start + attack + 0.05);
  gain.gain.exponentialRampToValueAtTime(0.001, end - 0.01);
  gain.gain.linearRampToValueAtTime(0, end);
  tone.connect(gain).connect(context.destination);
  tone.onended = () => {
    tone.disconnect();
    gain.disconnect();
    onEnded?.();
  };
  tone.start(start);
  tone.stop(end);
}
