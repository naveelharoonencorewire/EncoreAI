import { isPhantomTranscript } from '@nudge/shared';

export interface SpeechEvidence {
  transcript: string;
  durationMs?: number;
  logprobs?: { logprob: number }[];
}
export type SpeechDecision = 'accept' | 'noise' | 'unclear';

// confidence is evidence and not proof of speech, and a turn of one word is never dropped for that alone
export function validateSpeech({ transcript, durationMs, logprobs }: SpeechEvidence): SpeechDecision {
  const text = transcript.trim();
  if (!text || isPhantomTranscript(text) || !/[\p{L}\p{N}]/u.test(text)) return 'noise';
  if (
    /^(?:cough(?:ing)?|sneez(?:e|ing)|throat clearing|background noise|silence|inaudible|unintelligible|music)$/i.test(
      text.replace(/[^\p{L}\s]/gu, '').trim(),
    )
  )
    return 'noise';
  const scores = (logprobs ?? []).map((p) => p.logprob).filter(Number.isFinite);
  if (scores.length && scores.reduce((sum, p) => sum + p, 0) / scores.length < -1.1) return 'unclear';
  // a very short impulse without a convincing transcript is usually a click or a breath
  if (durationMs !== undefined && durationMs < 120 && (!scores.length || scores.some((p) => p < -0.7))) return 'noise';
  return 'accept';
}
