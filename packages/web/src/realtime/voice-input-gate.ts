import type { VoiceInputMode } from '../voice-preferences';
import { validateSpeech } from './speech-validation';

export interface InputAudioEvent {
  type?: string;
  item_id?: string;
  audio_start_ms?: number;
  audio_end_ms?: number;
  transcript?: string;
  logprobs?: { logprob: number }[];
}
interface PendingInput {
  start?: number;
  duration?: number;
  timer?: ReturnType<typeof setTimeout>;
}

// each turn is held by its item id, so a late, repeated or failed transcript never answers the question before
export class VoiceInputGate {
  private pending = new Map<string, PendingInput>();
  private completed = new Set<string>();
  private holdingSince: number | null = null;
  private releasedDuration: number | null = null;
  private awaitingCommit = false;
  private closed = false;

  constructor(
    private readonly mode: VoiceInputMode,
    private readonly send: (event: Record<string, unknown>) => void,
    private readonly microphone: (enabled: boolean) => void,
    private readonly accepted: (text: string) => void,
    private readonly rejected: (unclear: boolean) => void,
    private readonly waiting: (pending: boolean) => void = () => {},
  ) {}

  begin(): boolean {
    if (this.closed || this.mode !== 'push-to-talk' || this.holdingSince !== null || this.awaitingCommit || this.pending.size) return false;
    this.send({ type: 'input_audio_buffer.clear' });
    this.holdingSince = Date.now();
    this.microphone(true);
    return true;
  }

  end(cancelled = false): void {
    this.microphone(false);
    if (this.holdingSince === null) return;
    const duration = Date.now() - this.holdingSince;
    this.holdingSince = null;
    if (cancelled || duration < 150) {
      this.send({ type: 'input_audio_buffer.clear' });
      return;
    }
    this.releasedDuration = duration;
    this.awaitingCommit = true;
    this.waiting(true);
    // the audio and the event channel travel apart, so the last frames are given time to arrive before the commit
    this.flushTimer = setTimeout(() => {
      if (this.closed) return;
      this.send({ type: 'input_audio_buffer.commit' });
      // a lost commit acknowledgement would otherwise leave the hold button disabled for good
      this.commitTimer = setTimeout(() => {
        this.awaitingCommit = false;
        this.releasedDuration = null;
        this.waiting(false);
        this.rejected(true);
      }, 12000);
    }, 150);
  }
  private commitTimer?: ReturnType<typeof setTimeout>;
  private flushTimer?: ReturnType<typeof setTimeout>;

  event(event: InputAudioEvent): boolean {
    if (this.closed) return true;
    if (
      ![
        'input_audio_buffer.speech_started',
        'input_audio_buffer.speech_stopped',
        'input_audio_buffer.committed',
        'conversation.item.input_audio_transcription.completed',
        'conversation.item.input_audio_transcription.failed',
      ].includes(event.type ?? '')
    )
      return false;
    const id = event.item_id;
    if (!id || this.completed.has(id)) return true;
    if (this.mode === 'push-to-talk' && event.type?.startsWith('conversation.item.') && !this.pending.has(id)) {
      this.discard(id, false);
      return true;
    }
    const entry = this.pending.get(id) ?? {};
    if (event.type === 'input_audio_buffer.speech_started') entry.start = event.audio_start_ms;
    if (event.type === 'input_audio_buffer.speech_stopped' && entry.start !== undefined && event.audio_end_ms !== undefined)
      entry.duration = Math.max(0, event.audio_end_ms - entry.start - 300 - 650);
    if (event.type === 'input_audio_buffer.committed') {
      if (this.mode === 'push-to-talk') {
        clearTimeout(this.commitTimer);
        if (!this.awaitingCommit) {
          this.discard(id, false);
          return true;
        }
        this.awaitingCommit = false;
        entry.duration = this.releasedDuration ?? undefined;
        this.releasedDuration = null;
      }
      entry.timer ??= setTimeout(() => this.discard(id, true), 12000);
    }
    this.pending.set(id, entry);
    if (event.type === 'conversation.item.input_audio_transcription.completed') {
      const decision = validateSpeech({ transcript: event.transcript ?? '', durationMs: entry.duration, logprobs: event.logprobs });
      if (decision !== 'accept') this.discard(id, decision === 'unclear');
      else {
        this.finish(id);
        this.accepted(event.transcript!.trim());
      }
    } else if (event.type === 'conversation.item.input_audio_transcription.failed') this.discard(id, true);
    return true;
  }

  private finish(id: string): void {
    clearTimeout(this.pending.get(id)?.timer);
    this.pending.delete(id);
    if (this.mode === 'push-to-talk') this.waiting(this.awaitingCommit || this.pending.size > 0);
    this.completed.add(id);
    if (this.completed.size > 128) this.completed.delete(this.completed.values().next().value!);
  }
  private discard(id: string, unclear: boolean): void {
    this.finish(id);
    this.send({ type: 'conversation.item.delete', item_id: id });
    this.rejected(unclear);
  }
  close(): void {
    this.closed = true;
    this.microphone(false);
    clearTimeout(this.commitTimer);
    clearTimeout(this.flushTimer);
    for (const entry of this.pending.values()) clearTimeout(entry.timer);
    this.pending.clear();
    this.holdingSince = null;
    this.waiting(false);
  }
}
