export const BUNDLE_TTL_MS = 60 * 1000;

// a fixed label and not the load's version, so a new load is picked up when the entry's time runs out and not before
export const CACHE_LABEL = 'jun-2025';

export const ORDER_COUNTS_TTL_MS = 60 * 60 * 1000;

export const ITEM_TOP_N = 5;

export const HISTORY_LIMIT = 10;

export const BRIEFING_TOP_N = 3;

export const BRIEFING_MAX = 10;

// one account can carry hundreds of operations whispers and every one would reach the model
export const FEED_TOP_N = 5;

export const PORTFOLIO_TOP_N = 5;

export const IDENTITY_GROUPS = 3;

export const PORTFOLIO_MAX = 10;

// what the answer writer is handed for one account; a briefing or a feed page runs to about 5 KB, so this only bites if an engine writes much longer whispers
export const EVIDENCE_MAX_BYTES = 8000;
