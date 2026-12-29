import { WHISPER_CATEGORIES } from '@nudge/shared';
import type { WhisperCategory } from '@nudge/shared';

// the per-user category switch on their user record, where 0 disables that category and nothing upstream enforces it

export interface FeedFlagRow {
  rev_feed: boolean | null;
  ops_feed: boolean | null;
  prc_feed: boolean | null;
  trend_feed: boolean | null;
  invent_feed: boolean | null;
}

const FLAG_FOR: Partial<Record<WhisperCategory, keyof FeedFlagRow>> = {
  Revenue: 'rev_feed',
  Operations: 'ops_feed',
  Pricing: 'prc_feed',
  Trending: 'trend_feed',
  Inventory: 'invent_feed',
};

// Monthly and Briefing carry no flag on the user record, so they stay allowed, where a column that does not exist would otherwise deny them
export function categoriesFromFlags(row: FeedFlagRow | null): WhisperCategory[] {
  if (!row) return [...WHISPER_CATEGORIES];
  return WHISPER_CATEGORIES.filter((category) => {
    const flag = FLAG_FOR[category];
    return flag === undefined ? true : row[flag] !== false;
  });
}

// the narrower of the two wins, so a demo login can restrict further than the record but never wider than it
export function narrowest(fromRecord: readonly WhisperCategory[], demoLimit: readonly WhisperCategory[] | undefined): WhisperCategory[] {
  if (!demoLimit) return [...fromRecord];
  return fromRecord.filter((c) => demoLimit.includes(c));
}
