export const LADDER_WINDOWS = ['month', 'quarter', 'six_months', 'ytd', 'year', 'two_years'] as const;
export type LadderWindow = (typeof LADDER_WINDOWS)[number];

export interface LadderFigures {
  sales: number;
  units: number;
  orders: number;
}

export interface PeriodLadderRow {
  itemCode: string | null;
  name?: string;
  figures: Record<LadderWindow, LadderFigures>;
}

export type LadderSplit = 'group' | 'item';

export function ladderSplitsAsked(text: string): LadderSplit[] {
  const out: LadderSplit[] = [];
  if (/\bby\s+(?:product\s+)?(?:groups?|lines?|categor(?:y|ies))\b|\bproduct\s+groups?\b/i.test(text)) out.push('group');
  if (/\bskus?\b|\bby\s+(?:item|product)s?\b(?!\s+(?:groups?|lines?|categor))/i.test(text)) out.push('item');
  return out;
}

export interface PeriodLadder {
  // the last day their data holds, which every window ends on, as yyyy-mm-dd
  on: string | null;
  rows: PeriodLadderRow[];
}

const WINDOW_WORDS: ReadonlyArray<[LadderWindow, RegExp]> = [
  ['month', /\bmonth\b/i],
  ['quarter', /\bquarter\b/i],
  ['six_months', /\b(?:six|6)\s+months\b/i],
  ['ytd', /\b(?:ytd|year[\s-]+to[\s-]+date)\b/i],
  ['year', /\byear\b(?![\s-]+to[\s-]+date)/i],
  ['two_years', /\b(?:two|2)\s+years\b/i],
];

// a single period named is the period answer's to read and not a ladder
export function ladderWindowsAsked(text: string): LadderWindow[] {
  const named = WINDOW_WORDS.filter(([, re]) => re.test(text)).map(([w]) => w);
  return named.length >= 3 ? named : [];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function parts(iso: string): { y: number; m: number; d: number } {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return { y, m, d };
}

function dayBefore(iso: string, days: number): { y: number; m: number; d: number } {
  const { y, m, d } = parts(iso);
  const t = new Date(Date.UTC(y, m - 1, d) - days * 86_400_000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

function day(p: { y: number; m: number; d: number }): string {
  return `${p.d} ${MONTHS[p.m - 1]} ${p.y}`;
}

// the dates a window covers, cut as the ledger read cuts them: calendar months for the first three, then 1 January, then 365 and 730 days back
export function ladderSpan(window: LadderWindow, on: string): string {
  const end = parts(on);
  const last = day(end);
  const month = (m: number, y: number): string => `${MONTHS[m - 1]} ${y}`;
  if (window === 'month') return month(end.m, end.y);
  // the last three calendar months, as six months is the last six, since a quarter to date repeats the month after a quarter end
  if (window === 'quarter') {
    const back = end.m - 2;
    const from = back >= 1 ? { m: back, y: end.y } : { m: back + 12, y: end.y - 1 };
    return `${day({ y: from.y, m: from.m, d: 1 })} to ${last}`;
  }
  if (window === 'six_months') {
    const back = end.m - 5;
    const from = back >= 1 ? { m: back, y: end.y } : { m: back + 12, y: end.y - 1 };
    return `${day({ y: from.y, m: from.m, d: 1 })} to ${last}`;
  }
  if (window === 'ytd') return `1 January ${end.y} to ${last}`;
  if (window === 'year') return `${day(dayBefore(on, 364))} to ${last}`;
  return `${day(dayBefore(on, 729))} to ${last}`;
}

export function yearBeforeSpan(on: string): string {
  return `${day(dayBefore(on, 729))} to ${day(dayBefore(on, 365))}`;
}

export const LADDER_NAMES: Readonly<Record<LadderWindow, string>> = {
  month: 'the last month',
  quarter: 'the last quarter',
  six_months: 'the last six months',
  ytd: 'the year to date',
  year: 'the last 12 months',
  two_years: 'the last two years',
};
