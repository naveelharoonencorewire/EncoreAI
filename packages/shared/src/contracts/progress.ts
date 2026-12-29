import { INDUSTRY_TOOL, RECOMMEND_TOOL, RESEARCH_TOOL, VISIT_BRIEF_TOOL } from './realtime';

// shown on screen only; what is said aloud while a lookup runs is in heads-up.ts, in Nudge's own voice, since a second voice cutting in was worse than silence

export const CHECKING_THE_TRADE = 'Checking what the trade says';
export const WORKING_OUT_A_RECOMMENDATION = 'Working out what to recommend';
export const PUTTING_A_BRIEF_TOGETHER = 'Putting the visit brief together';

// a web search runs from twenty seconds to past a minute, so past this the wait is said to be normal, or it would look stuck
export const SLOW_SEARCH_MS = 20_000;
export const SLOW_SEARCH_NOTE = 'This can take a minute or two.';

export function searchingPublished(subject: string | null | undefined): string {
  const s = (subject ?? '').trim();
  return s ? `Searching published sources on ${s}` : 'Searching published sources';
}

export function lookingUpWith(tool: string, subject?: string | null): string | null {
  if (tool === RESEARCH_TOOL) return searchingPublished(subject);
  if (tool === INDUSTRY_TOOL) return CHECKING_THE_TRADE;
  if (tool === RECOMMEND_TOOL) return WORKING_OUT_A_RECOMMENDATION;
  if (tool === VISIT_BRIEF_TOOL) return PUTTING_A_BRIEF_TOGETHER;
  return null;
}

export interface MessageProgress {
  said: string | null;
  searchingWeb: boolean;
}
