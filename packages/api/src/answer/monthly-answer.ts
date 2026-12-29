import { closingObservation, grainNoteOpenings, MONTHLY_FEED_N, MONTHLY_FEED_SPOKEN_N, MONTHLY_FEED_TITLE } from '@nudge/shared';
import type { GeneratedAnswer, Whisper } from '@nudge/shared';
import { insertBeforeTail } from './answer-layout';
import { whisperItems } from './speakable';

export function withMonthlyFeed(answer: GeneratedAnswer, whispers: readonly Whisper[], lead = false): GeneratedAnswer {
  if (whispers.length === 0) return answer;
  const said = whispers.slice(0, MONTHLY_FEED_N);
  const block = [`${MONTHLY_FEED_TITLE}:`, ...said.map((w) => `- ${w.text}`)].join('\n');
  // their own precomputed sentences, copied word for word, which is why they can be added after the figures were validated
  const heard = said
    .slice(0, MONTHLY_FEED_SPOKEN_N)
    .map((w) => w.spokenText ?? w.shortText ?? w.text)
    .join(' ');
  if (lead) return leadingWithFeed(answer, block, heard, said);
  const closing = answer.framing ? closingObservation(answer.framing) : null;
  const before = closing && answer.spoken.endsWith(closing) ? answer.spoken.slice(0, -closing.length).trimEnd() : answer.spoken;
  return {
    ...answer,
    spoken: [before, heard, closing && answer.spoken.endsWith(closing) ? closing : null].filter(Boolean).join(' '),
    written: insertBeforeTail(answer.written, block, answer.framing),
    factualClaims: [...answer.factualClaims, ...said.map((w) => w.text)],
    spokenItems: [...(answer.spokenItems ?? []), ...whisperItems(said)],
  };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function leadingWithFeed(answer: GeneratedAnswer, block: string, heard: string, said: readonly Whisper[]): GeneratedAnswer {
  // their flags say "this month" in their own words, so saying under them that this month cannot be broken out contradicts the line above
  const notes = grainNoteOpenings('this month');
  const rows = answer.written.split('\n').filter((r) => !notes.some((n) => r.startsWith(n)));
  const at = rows[0]?.startsWith('## ') ? 1 : 0;
  const written = [...rows.slice(0, at), block, '', 'The whole account over the calendar month:', ...rows.slice(at)]
    .join('\n')
    .replace(/(The whole account over the calendar month:)\n\n+/, '$1\n');
  const name = at === 1 ? rows[0].slice(3).split(' - ')[0] : '';
  const spoken = notes.reduce((said, n) => said.replace(new RegExp(`${escapeRegExp(n)}\\.[^.]*\\.\\s*`), ''), answer.spoken);
  const rest = name && spoken.startsWith(`${name}. `) ? spoken.slice(name.length + 2) : spoken;
  return {
    ...answer,
    spoken: [name ? `${name}.` : null, heard, rest ? `Across the whole account over the calendar month, ${rest}` : null]
      .filter(Boolean)
      .join(' '),
    written,
    factualClaims: [...answer.factualClaims, ...said.map((w) => w.text)],
    spokenItems: [...(answer.spokenItems ?? []), ...whisperItems(said)],
  };
}

export function otherMonthFlagsAnswer(name: string, others: readonly Whisper[]): GeneratedAnswer {
  if (others.length === 0) {
    const msg = `No other product group fell below its usual month for ${name}. Ask about the year to see the groups down on last year.`;
    return { spoken: msg, written: msg, factualClaims: [], suggestedTalkingPoints: [] };
  }
  const heard = others
    .slice(0, MONTHLY_FEED_SPOKEN_N)
    .map((w) => w.spokenText ?? w.shortText ?? w.text)
    .join(' ');
  return {
    spoken: `${name}. ${heard}`,
    written: [`## ${name} - other product groups below their usual month`, ...others.map((w) => `- ${w.text}`)].join('\n'),
    factualClaims: others.map((w) => w.text),
    suggestedTalkingPoints: [],
    spokenItems: whisperItems(others),
  };
}
