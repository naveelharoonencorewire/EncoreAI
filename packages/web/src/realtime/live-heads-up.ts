const CLIP_URL = '/brand/cedar-search-heads-up.wav';
const QUIET_RMS = 0.012;

let clipBytes: Promise<ArrayBuffer> | undefined;

function loadClip(): Promise<ArrayBuffer> {
  return (clipBytes ??= fetch(CLIP_URL)
    .then((response) => {
      if (!response.ok) throw new Error('Cedar clip unavailable');
      return response.arrayBuffer();
    })
    .catch((error: unknown) => {
      clipBytes = undefined;
      throw error;
    }));
}

// Playback lives outside GPT Live, so stopping it never interrupts the real answer.
export class LiveHeadsUp {
  private context: AudioContext | null = null;
  private clip: AudioBuffer | null = null;
  private playing: AudioBufferSourceNode | null = null;
  private activityTimer: ReturnType<typeof setInterval> | undefined;
  private microphone: AnalyserNode | null = null;
  private remote: AnalyserNode | null = null;
  private readonly samples = new Float32Array(2048);

  prepare(context: AudioContext | null): void {
    if (!context) return;
    this.context = context;
    void loadClip()
      .then((bytes) => (this.context === context ? context.decodeAudioData(bytes.slice(0)) : null))
      .then((clip) => {
        if (this.context === context) this.clip = clip;
      })
      .catch(() => {});
  }

  watchMicrophone(stream: MediaStream): void {
    this.microphone = this.watch(stream);
  }

  watchRemote(stream: MediaStream): void {
    this.remote = this.watch(stream);
  }

  play(): boolean {
    const { context, clip } = this;
    if (!clip || context?.state !== 'running' || this.playing || !this.quiet()) return false;
    let source: AudioBufferSourceNode | undefined;
    try {
      source = context.createBufferSource();
      source.buffer = clip;
      source.connect(context.destination);
      source.start();
      this.playing = source;
      source.onended = () => this.stop();
      this.activityTimer = setInterval(() => {
        if (!this.quiet()) this.stop();
      }, 25);
      return true;
    } catch {
      source?.disconnect();
      return false;
    }
  }

  stop(): void {
    clearInterval(this.activityTimer);
    this.activityTimer = undefined;
    const source = this.playing;
    this.playing = null;
    if (!source) return;
    source.onended = null;
    // Disconnect first so even queued audio is silenced before the result is sent.
    source.disconnect();
    source.stop();
  }

  reset(): void {
    this.stop();
    this.context = null;
    this.clip = null;
    this.microphone = null;
    this.remote = null;
  }

  private watch(stream: MediaStream): AnalyserNode | null {
    try {
      if (!this.context) return null;
      const analyser = this.context.createAnalyser();
      analyser.fftSize = this.samples.length;
      this.context.createMediaStreamSource(stream).connect(analyser);
      return analyser;
    } catch {
      return null;
    }
  }

  private quiet(): boolean {
    return Boolean(this.microphone && this.remote && this.isQuiet(this.microphone) && this.isQuiet(this.remote));
  }

  private isQuiet(analyser: AnalyserNode): boolean {
    analyser.getFloatTimeDomainData(this.samples);
    const meanSquare = this.samples.reduce((sum, sample) => sum + sample * sample, 0) / this.samples.length;
    return meanSquare < QUIET_RMS * QUIET_RMS;
  }
}
