import { closingObservation, feedPageLine, SOURCES_HEADING, BASIS_HEADING, SPOKEN_SECONDS_BUDGET, spokenSeconds } from '@nudge/shared';
import type { AnswerFraming, GeneratedAnswer, PendingMore, WhisperBundle } from '@nudge/shared';

// the account name, the recommended action and the offer take about ten seconds between them
const LIST_SECONDS = SPOKEN_SECONDS_BUDGET - 10;

// no digits in the offer, since every number a rep hears has to trace to a served figure
function offerRest(noun: string): string {
  return `Say more and I'll go through the rest of the ${noun}.`;
}

// the voice path keeps no conversation state, so it points at the screen
const REST_ON_SCREEN = 'The rest is on your screen.';

export const OTHER_PARTS_ON_SCREEN = 'The rest of what you asked is on your screen.';

export function forVoice(spoken: string): string {
  return spoken.replace(/\s*Say more and I'll go through the rest of the [a-z]+\.\s*$/, ` ${REST_ON_SCREEN}`).trim();
}

// the lines held for "more" carry the answer's spoken items, since a held line can name an item by its code
export function heldWithItems(answer: GeneratedAnswer | null | undefined): PendingMore | null {
  if (!answer?.heldBack) return null;
  return answer.spokenItems?.length ? { ...answer.heldBack, items: answer.spokenItems } : answer.heldBack;
}

export function heldBack(lines: readonly string[], noun: string): { spoken: string; held?: PendingMore } {
  const taken: string[] = [];
  let seconds = 0;
  for (const line of lines) {
    const cost = spokenSeconds(line);
    // always at least one, or a single long line would produce an answer with nothing in it
    if (taken.length > 0 && seconds + cost > LIST_SECONDS) break;
    taken.push(line);
    seconds += cost;
  }
  const rest = lines.slice(taken.length);
  const spoken = taken.join(' ');
  return rest.length === 0 ? { spoken } : { spoken, held: { lines: rest, noun } };
}

export function joinWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function tailRow(written: string, framing?: AnswerFraming): number {
  const rows = written.split('\n');
  const closing = framing ? closingObservation(framing) : null;
  if (closing) {
    const at = rows.indexOf(closing);
    if (at >= 0) return at;
  }
  const bold = rows.findIndex((r) => r.startsWith('**'));
  // everything under the sources heading is read as a link row and dropped from the screen, so nothing may be written past it
  const links = rows.findIndex((r) => r.trim() === SOURCES_HEADING);
  const ends = [bold, links].filter((i) => i >= 0);
  return ends.length > 0 ? Math.min(...ends) : rows.length;
}

// the page splits on the first labelled row and drops what follows a basis
export function laidOut(written: string): { facts: string; framing: string; end: string } {
  const rows = written.split('\n');
  const endAt = rows.findIndex((r) => r.startsWith(BASIS_HEADING) || r.trim() === SOURCES_HEADING);
  const body = endAt < 0 ? rows : rows.slice(0, endAt);
  const boldAt = body.findIndex((r) => r.startsWith('**'));
  const facts = (boldAt < 0 ? body : body.slice(0, boldAt)).join('\n').trim();
  const framing = boldAt < 0 ? '' : body.slice(boldAt).join('\n').trim();
  return { facts, framing, end: endAt < 0 ? '' : rows.slice(endAt).join('\n').trim() };
}

export function insertBeforeTail(written: string, line: string, framing?: AnswerFraming): string {
  const rows = written.split('\n');
  const at = tailRow(written, framing);
  if (at >= rows.length) return `${written}\n\n${line}`;
  return [...rows.slice(0, at), line, '', ...rows.slice(at)].join('\n');
}

export function compose(base: GeneratedAnswer, framing: AnswerFraming): GeneratedAnswer {
  const spoken = [base.spoken, base.heldBack ? offerRest(base.heldBack.noun) : null].filter(Boolean).join(' ');
  return { ...base, spoken, written: base.written, framing };
}

export function withPage(answer: GeneratedAnswer, bundle: WhisperBundle): GeneratedAnswer {
  const total = bundle.total ?? bundle.whispers.length;
  if (total <= bundle.whispers.length) return answer;
  const more = Boolean(bundle.nextStartAt);
  if (!more && (bundle.startAt ?? 1) === 1) return answer;
  const line = feedPageLine(bundle.startAt ?? 1, bundle.whispers.length, total, more);
  return {
    ...answer,
    spoken: more && !answer.heldBack ? `${answer.spoken} ${offerRest('lines')}`.trim() : answer.spoken,
    // served as a figure as well as written, or the model saying "five of thirty five" trips the grounding alarm it exists to raise
    factualClaims: [...answer.factualClaims, line],
  };
}
