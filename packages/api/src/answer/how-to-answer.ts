import { HOW_TO_NOTE } from '@nudge/shared';
import type { GeneratedAnswer, WhisperBundle } from '@nudge/shared';
import { whisperItems } from './speakable';

// the steps lead because the rep asked how, and the lines they rest on follow, so every figure on screen is one their data served
export function howToAnswer(
  name: string,
  facts: readonly string[],
  steps: readonly string[],
  questions: readonly string[],
  bundle: WhisperBundle,
): GeneratedAnswer {
  const written = [
    `## ${name} - how to go about it`,
    ...(steps.length > 0 ? ['### Steps', ...steps.map((s) => `- ${s}`), ''] : []),
    '### From their data',
    ...facts.map((f) => `- ${f}`),
    '',
    ...(questions.length > 0 ? ['### Questions to ask', ...questions.map((q) => `- ${q}`), ''] : []),
    HOW_TO_NOTE,
  ].join('\n');
  const spoken =
    steps.length > 0
      ? `For ${name}, here's how: ${steps.join(' ')} What their data shows is on screen.`
      : `For ${name}, you could ask: ${questions.join(' ')}`;
  return {
    spoken,
    written,
    factualClaims: [...facts],
    suggestedTalkingPoints: [...steps, ...questions],
    spokenItems: whisperItems(bundle.whispers.slice(0, facts.length)),
  };
}
