import type { Whisper, WhisperBundle } from '@nudge/shared';

export const FOCUSED_RECORDS = 3;

// on unless set off, which gives back the whole page for a feed question
export function answerModesOn(): boolean {
  return process.env.NUDGE_ANSWER_MODES !== 'off';
}

const NOT_A_TOPIC =
  /^(?:what|which|their|them|they|have|this|that|customer|account|information|please|about|explain|tell|show|give|does|with|from|there|where|when)$/;

// the page's whispers ranked by how many of the question's words they hold, ties kept in the page's order, the first few shown and the rest held for "more"
export function focusOn(bundle: WhisperBundle, question: string, max = FOCUSED_RECORDS): { shown: WhisperBundle; held: Whisper[] } {
  const terms = (question.toLowerCase().match(/[a-z]{4,}/g) ?? []).filter((w) => !NOT_A_TOPIC.test(w));
  const score = (w: Whisper): number =>
    terms.filter((t) => `${w.channelDescription} ${w.productCategory ?? ''} ${w.text}`.toLowerCase().includes(t)).length;
  const ranked = bundle.whispers.map((w, i) => ({ w, i, s: score(w) })).sort((a, b) => b.s - a.s || a.i - b.i);
  const shown = ranked.slice(0, max).map((r) => r.w);
  const held = ranked
    .slice(max)
    .sort((a, b) => a.i - b.i)
    .map((r) => r.w);
  return { shown: { ...bundle, whispers: shown }, held };
}
