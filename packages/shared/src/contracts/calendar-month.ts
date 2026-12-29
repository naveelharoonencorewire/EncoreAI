// the period read's monthly series is calendar months summed off their ledger, since their own monthly columns are trailing thirty day windows

import { monthNamed } from './named-month';
import type { NamedMonth } from './named-month';
import { asksYearToDate } from './group-performance';

export interface CalendarMonth {
  year: number;
  month: number;
}

const SERIES_MONTHS = 12;

function parsed(coverageDate: string | null | undefined): Date | null {
  const raw = String(coverageDate ?? '');
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (!iso) return null;
  const d = new Date(`${iso[1]}-${iso[2]}-${iso[3]}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function isLastDay(d: Date): boolean {
  const next = new Date(d);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.getUTCMonth() !== d.getUTCMonth();
}

// bucket zero is the last month their data covers in full, which the ledger read ends on by the same rule
export function lastCompleteMonth(coverageDate: string | null | undefined): CalendarMonth | null {
  const d = parsed(coverageDate);
  if (!d) return null;
  const back = isLastDay(d) ? 0 : 1;
  const at = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1));
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1 };
}

function asCount(m: CalendarMonth): number {
  return m.year * 12 + m.month;
}

export function bucketForMonth(named: CalendarMonth | NamedMonth, coverageDate: string | null | undefined): number | null {
  const zero = lastCompleteMonth(coverageDate);
  if (!zero) return null;
  const back = asCount(zero) - asCount(named);
  return back >= 0 && back < SERIES_MONTHS ? back : null;
}

export function bucketForNamedMonth(text: string, coverageDate: string | null | undefined): number | null {
  const named = monthNamed(text);
  return named ? bucketForMonth(named, coverageDate) : null;
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const;

// "in May", "for June", "during March": a preposition in front is what tells a month from the word may
const BARE = new RegExp(`\\b(?:in|for|during|of|from)\\s+(${MONTHS.join('|')})\\b(?!\\s+\\d{4})`, 'i');

const RANGE = new RegExp(
  `\\b(?:from|between)?\\s*(${MONTHS.join('|')})(?:\\s+(\\d{4}))?\\s+(?:to|through|thru|until|till|and)\\s+(${MONTHS.join('|')})(?:\\s+(\\d{4}))?\\b`,
  'i',
);

function monthAt(word: string): number {
  return MONTHS.indexOf(word.toLowerCase() as (typeof MONTHS)[number]) + 1;
}

function backTo(zero: CalendarMonth, month: number, year: number | null): number | null {
  if (month < 1) return null;
  const back = year ? asCount(zero) - (year * 12 + month) : (zero.month - month + 12) % 12;
  return back >= 0 && back < SERIES_MONTHS ? back : null;
}

export interface MonthSpan {
  // the bucket the span starts at, which is its NEWEST month since the buckets count backwards
  from: number;
  count: number;
}

export function monthRange(text: string, coverageDate: string | null | undefined): MonthSpan | null {
  const zero = lastCompleteMonth(coverageDate);
  if (!zero) return null;
  const m = RANGE.exec(String(text ?? ''));
  if (!m) return null;
  const older = backTo(zero, monthAt(m[1]), m[2] ? Number(m[2]) : null);
  const newer = backTo(zero, monthAt(m[3]), m[4] ? Number(m[4]) : null);
  if (older === null || newer === null) return null;
  if (newer > older) return null;
  return { from: newer, count: older - newer + 1 };
}

const A_NAMED_YEAR = /\b(?:in|for|during|of)\s+((?:19|20)\d{2})\b/i;

export function yearNamed(text: string): number | null {
  const m = A_NAMED_YEAR.exec(String(text ?? ''));
  return m ? Number(m[1]) : null;
}

export function namedYearRange(text: string, coverageDate: string | null | undefined): MonthSpan | null {
  const zero = lastCompleteMonth(coverageDate);
  if (!zero) return null;
  const m = A_NAMED_YEAR.exec(String(text ?? ''));
  if (!m) return null;
  const year = Number(m[1]);
  const newer = asCount(zero) - (year * 12 + 12);
  if (newer < 0 || newer + 11 >= SERIES_MONTHS) return null;
  return { from: newer, count: 12 };
}

const GRAIN_OPENINGS: ReadonlyArray<(said: string) => string> = [
  (said) => `Their figures are monthly, so I can't break out ${said}`,
  (said) => `Their figures come by the whole month, so I can't give ${said} on its own`,
  (said) => `I can only read their figures a whole month at a time, not ${said}`,
];

export const GRAIN_NOTE_VARIANTS = GRAIN_OPENINGS.length;

// their smallest grain is a whole month, so a week or a day is answered with the month and told
export function monthlyGrainNote(said: string, covers: string | null, spanned = false, variant = 0): string {
  // a span the rep named by its days is the months it covers, where a window's range is not what "last week" was answered with
  const month = covers && (spanned || !covers.includes(' to ')) ? covers : 'the last full month';
  const opening = GRAIN_OPENINGS[Math.abs(Math.trunc(variant)) % GRAIN_OPENINGS.length];
  return `${opening(said)}. This is ${month}.`;
}

export function grainNoteOpenings(said: string): string[] {
  return GRAIN_OPENINGS.map((opening) => opening(said));
}

export interface NamedDay {
  said: string;
  year: number | null;
  month: number;
  day: number;
}

const MONTH_WORD = `(${MONTHS.join('|')}|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\\.?`;
const DAY_NUM = '(\\d{1,2})(?:st|nd|rd|th)?';
const WRITTEN_DAYS: Array<{ re: RegExp; read: (m: RegExpExecArray) => [number, number, number | null] }> = [
  {
    re: new RegExp(`\\b${MONTH_WORD}\\s+${DAY_NUM}(?:,?\\s+(\\d{4}))?\\b(?!\\s*\\d)`, 'gi'),
    read: (m) => [monthOf(m[1]), Number(m[2]), m[3] ? Number(m[3]) : null],
  },
  {
    re: new RegExp(`\\b${DAY_NUM}\\s+(?:of\\s+)?${MONTH_WORD}(?:,?\\s+(\\d{4}))?\\b`, 'gi'),
    read: (m) => [monthOf(m[2]), Number(m[1]), m[3] ? Number(m[3]) : null],
  },
  { re: /\b(\d{4})-(\d{2})-(\d{2})\b/g, read: (m) => [Number(m[2]), Number(m[3]), Number(m[1])] },
  // month first, as their reps write it
  { re: /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, read: (m) => [Number(m[1]), Number(m[2]), Number(m[3])] },
];

function monthOf(word: string): number {
  const w = word.toLowerCase().replace(/\.$/, '');
  return MONTHS.findIndex((name) => name.startsWith(w.slice(0, 3))) + 1;
}

function realDay(year: number, month: number, day: number): boolean {
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function datesNamed(text: string): NamedDay[] {
  const said = String(text ?? '');
  const found: Array<NamedDay & { at: number; end: number }> = [];
  for (const { re, read } of WRITTEN_DAYS) {
    re.lastIndex = 0;
    for (let m = re.exec(said); m !== null; m = re.exec(said)) {
      const [month, day, year] = read(m);
      const overlaps = found.some((f) => m!.index < f.end && m!.index + m![0].length > f.at);
      if (month < 1 || month > 12 || overlaps || !realDay(year ?? 2024, month, day)) continue;
      found.push({ said: m[0].trim(), year, month, day, at: m.index, end: m.index + m[0].length });
    }
  }
  return found.sort((a, b) => a.at - b.at).map(({ said: s, year, month, day }) => ({ said: s, year, month, day }));
}

export type DaysAsked = { kind: 'days'; from: string; to: string; said: string } | { kind: 'backwards'; said: string; turned: string };

function twoDigits(n: number): string {
  return String(n).padStart(2, '0');
}

export function longDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

// a day with no year is the latest one on or before where their data ends
function isoDay(d: NamedDay, end: string): string {
  const endYear = Number(end.slice(0, 4));
  const at = (y: number): string => `${y}-${twoDigits(d.month)}-${twoDigits(d.day)}`;
  if (d.year !== null) return at(d.year);
  // a 29 february named with no year is the last leap day, since the year the data ends in may have none
  for (let y = at(endYear) <= end ? endYear : endYear - 1; y > endYear - 9; y--) if (realDay(y, d.month, d.day)) return at(y);
  return at(endYear - 1);
}

export function daysAsked(days: readonly NamedDay[], coverageDate: string | null | undefined): DaysAsked | null {
  if (!coverageDate || days.length === 0 || days.length > 2) return null;
  const end = coverageDate.slice(0, 10);
  const first = isoDay(days[0], end);
  if (days.length === 1) return { kind: 'days', from: first, to: first, said: longDay(first) };
  const last = isoDay(days[1], end);
  if (first > last)
    return { kind: 'backwards', said: `${longDay(first)} through ${longDay(last)}`, turned: `${longDay(last)} to ${longDay(first)}` };
  return { kind: 'days', from: first, to: last, said: first === last ? longDay(first) : `${longDay(first)} to ${longDay(last)}` };
}

export interface DayReading {
  span: MonthSpan | null;
  outside: string | null;
  wholeMonths: boolean;
}

export function daySpan(days: readonly NamedDay[], coverageDate: string | null | undefined): DayReading | null {
  const zero = lastCompleteMonth(coverageDate);
  if (!zero || days.length === 0) return null;
  const backs: number[] = [];
  for (const d of days) {
    const back = backTo(zero, d.month, d.year);
    if (back === null) return { span: null, outside: d.said, wholeMonths: false };
    backs.push(back);
  }
  const newest = Math.min(...backs);
  const oldest = Math.max(...backs);
  // in the order written, since the last day of March through the first is a range said backwards
  const [first, last] = days;
  const wholeMonths =
    days.length === 2 &&
    first.day === 1 &&
    !realDay(last.year ?? 2024, last.month, last.day + 1) &&
    backTo(zero, first.month, first.year)! >= backTo(zero, last.month, last.year)!;
  if (days.length === 2 && oldest - newest === 1 && !wholeMonths) return { span: { from: newest, count: 1 }, outside: null, wholeMonths };
  return { span: { from: newest, count: oldest - newest + 1 }, outside: null, wholeMonths };
}

export function noSuchYear(text: string, asOf: string): string | null {
  const m = A_NAMED_YEAR.exec(String(text ?? ''));
  if (!m) return null;
  return `I don't have the whole of ${m[1]}. Their monthly figures run back a year from ${asOf}, so ask me about a month, a quarter or a range inside that.`;
}

const ANY_YEAR = /(?<!\baccount\s|#|\bno\.?\s)\b((?:19|20)\d{2})\b(?!-\d)/i;
const NOT_A_WHOLE_YEAR = /\bquarters?\b|\bqtrs?\b|\bmonths?\b|\bmonthly\b|\bweeks?\b|\bweekly\b/i;

// a year asked about whole, with no quarter, half, month or day of it named
export function wholeYearNamed(text: string): number | null {
  const said = String(text ?? '');
  if (NOT_A_WHOLE_YEAR.test(said) || quarterNamed(said) !== null || halfNamed(said) !== null) return null;
  if (monthNamed(said) || RANGE.test(said) || BARE.test(said) || datesNamed(said).length > 0) return null;
  const m = A_NAMED_YEAR.exec(said) ?? ANY_YEAR.exec(said);
  return m ? Number(m[1]) : null;
}

// a year named on its own is 1 January to 31 December off the dated ledger, or to where their data ends in the year it ends in
export function yearAsDays(text: string, coverageDate: string | null | undefined): DaysAsked | null {
  const year = wholeYearNamed(text);
  if (!coverageDate || year === null) return null;
  const end = coverageDate.slice(0, 10);
  const from = `${year}-01-01`;
  if (from > end) return null;
  const to = `${year}-12-31` < end ? `${year}-12-31` : end;
  return { kind: 'days', from, to, said: `${longDay(from)} to ${longDay(to)}` };
}

// a rep saying Q1 means January to March and not the three months behind today
const QUARTER = /\b(?:q\s?([1-4])|(first|second|third|fourth|1st|2nd|3rd|4th)\s+quarter|quarter\s+([1-4]))\b/i;
const ORDINAL: Record<string, number> = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4 };

function quarterOf(m: RegExpExecArray): number | null {
  if (m[1] || m[3]) return Number(m[1] ?? m[3]);
  return ORDINAL[m[2].toLowerCase()] ?? null;
}

export function quarterNamed(text: string): number | null {
  const m = QUARTER.exec(String(text ?? ''));
  return m ? quarterOf(m) : null;
}

export interface QuartersAsked {
  year: number;
  // empty is every quarter of the year
  quarters: number[];
}

const EVERY_QUARTER = /\bquarters\b|\bquarterly\b|\b(?:by|each|every|per)\s+quarter\b|\bquarter[\s-]+(?:by|on|to)[\s-]+quarter\b/i;

// "the quarters for 2026" or "2026 q1, q2 and q3" are calendar quarters of the year named, never the latest quarters of those numbers
export function quartersAsked(text: string): QuartersAsked | null {
  const said = String(text ?? '');
  const y = A_NAMED_YEAR.exec(said) ?? ANY_YEAR.exec(said);
  if (!y) return null;
  const named = [...said.matchAll(new RegExp(QUARTER.source, 'gi'))].map((m) => quarterOf(m)).filter((n): n is number => n !== null);
  const quarters = [...new Set(named)].sort((a, b) => a - b);
  if (quarters.length === 0 && !EVERY_QUARTER.test(said)) return null;
  return { year: Number(y[1]), quarters };
}

export function halfNamed(text: string): number | null {
  const m = HALF.exec(String(text ?? ''));
  if (!m) return null;
  return m[1] ? Number(m[1]) : (HALF_ORDINAL[m[2].toLowerCase()] ?? null);
}

export function noSuchPart(kind: 'quarter' | 'half', asOf: string): string {
  const said = kind === 'quarter' ? 'that quarter' : 'that half of the year';
  return `I can't reach ${said} from their monthly figures. They run back ${SERIES_MONTHS} months from ${asOf}.`;
}

export function quarterRange(text: string, coverageDate: string | null | undefined): MonthSpan | null {
  const zero = lastCompleteMonth(coverageDate);
  if (!zero) return null;
  const m = QUARTER.exec(String(text ?? ''));
  if (!m) return null;
  const n = quarterOf(m);
  if (!n) return null;
  const year = quartersAsked(text)?.year ?? null;
  const newer = backTo(zero, n * 3, year);
  if (newer === null || newer + 2 >= SERIES_MONTHS) return null;
  return { from: newer, count: 3 };
}

const HALF = /\b(?:h\s?([12])\b|(first|second|1st|2nd)\s+half\b)/i;
const HALF_ORDINAL: Record<string, number> = { first: 1, '1st': 1, second: 2, '2nd': 2 };

export function halfRange(text: string, coverageDate: string | null | undefined): MonthSpan | null {
  const zero = lastCompleteMonth(coverageDate);
  if (!zero) return null;
  const m = HALF.exec(String(text ?? ''));
  if (!m) return null;
  const n = m[1] ? Number(m[1]) : HALF_ORDINAL[m[2].toLowerCase()];
  if (!n) return null;
  const newer = backTo(zero, n * 6, null);
  if (newer === null || newer + 5 >= SERIES_MONTHS) return null;
  return { from: newer, count: 6 };
}

// the month their data stops inside, which has no complete column and is not the one bucket zero holds
const THIS_MONTH = /\bthis month\b|\bmonth to date\b|\bmtd\b|\bso far this month\b/i;

export function thisMonthAsked(text: string): boolean {
  return THIS_MONTH.test(String(text ?? ''));
}

export function noSuchSpan(months: number, asOf: string): string {
  return `I only have ${SERIES_MONTHS} months of their monthly figures, so I can't do ${months}. They run back from ${asOf}.`;
}

export function bareMonthBucket(text: string, coverageDate: string | null | undefined): number | null {
  const zero = lastCompleteMonth(coverageDate);
  if (!zero) return null;
  // "from April to June" names a range, and this reader would take April alone and answer a third of the question
  if (RANGE.test(String(text ?? ''))) return null;
  const m = BARE.exec(String(text ?? ''));
  if (!m) return null;
  const wanted = MONTHS.indexOf(m[1].toLowerCase() as (typeof MONTHS)[number]) + 1;
  if (wanted < 1) return null;
  const back = (zero.month - wanted + 12) % 12;
  return back < SERIES_MONTHS ? back : null;
}

export function yearToDateBuckets(coverageDate: string | null | undefined): number | null {
  const zero = lastCompleteMonth(coverageDate);
  if (!zero) return null;
  return Math.min(zero.month, SERIES_MONTHS);
}

function nameOf(m: CalendarMonth): string {
  const d = new Date(Date.UTC(m.year, m.month - 1, 1));
  return d.toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function stepBack(m: CalendarMonth, by: number): CalendarMonth {
  const d = new Date(Date.UTC(m.year, m.month - 1 - by, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1 };
}

function dayOf(d: Date): string {
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function periodDates(coverageDate: string | null | undefined, from: number, count: number): string | null {
  const zero = lastCompleteMonth(coverageDate);
  const end = parsed(coverageDate);
  if (!zero || !end || count < 1) return null;
  const newest = stepBack(zero, from);
  const oldest = stepBack(zero, from + count - 1);
  const first = new Date(Date.UTC(oldest.year, oldest.month - 1, 1));
  const last = new Date(Date.UTC(newest.year, newest.month, 0));
  return `${dayOf(first)} to ${dayOf(last)}, and their data runs to ${dayOf(end)}`;
}

const ASKS_FOR_DATES =
  /\b(?:exact(?:ly)?\s+(?:dates?|date\s+range|periods?|range|endpoints?|start|end)|date\s+range|start\s+date|end\s+date|(?:data\s+)?cut-?off|period\s+endpoints?|define\s+exactly|what\s+(?:period|dates?|time\s+(?:period|frame)|timeframe)\s+(?:do|does|is|are|did)\b)\b/i;

export function asksForDates(text: string): boolean {
  return ASKS_FOR_DATES.test(String(text ?? ''));
}

const MONTH_BY_MONTH =
  /\bmonth[\s-]+(?:by|on)[\s-]+month\b|\bmonthly\s+(?:sales|figures|totals?|breakdown|trend|history|numbers)\b|\b(?:sales|figures)\s+(?:by|for each|each|per)\s+month\b|\bbroken\s+(?:down|out)\s+by\s+month\b/i;

export function asksMonthByMonth(text: string): boolean {
  return MONTH_BY_MONTH.test(String(text ?? '')) || /\beach\s+of\s+(?:those|these|the)\s+months\b/i.test(text);
}

export function monthNameAt(coverageDate: string | null | undefined, back: number): string | null {
  return monthBucketLabel(coverageDate, back, 1);
}

export function monthBucketLabel(coverageDate: string | null | undefined, from: number, count: number): string | null {
  const zero = lastCompleteMonth(coverageDate);
  if (!zero || count < 1) return null;
  const newest = stepBack(zero, from);
  const oldest = stepBack(zero, from + count - 1);
  return count === 1 ? nameOf(newest) : `${nameOf(oldest)} to ${nameOf(newest)}`;
}

export interface PeriodDays {
  from: string;
  to: string;
  said: string;
}

function lastDayOf(year: number, month: number): string {
  return `${year}-${twoDigits(month)}-${twoDigits(new Date(Date.UTC(year, month, 0)).getUTCDate())}`;
}

function daysOf(from: string, to: string, end: string): PeriodDays {
  const upTo = to < end ? to : end;
  const wholeMonth = from.endsWith('-01') && upTo === lastDayOf(Number(from.slice(0, 4)), Number(from.slice(5, 7)));
  const said = wholeMonth ? longDay(from).replace(/^1 /, '') : from === upTo ? longDay(from) : `${longDay(from)} to ${longDay(upTo)}`;
  return { from, to: upTo, said };
}

// a range reads from, one day on, and a whole month in
export function daysPhrase(said: string): string {
  return `${said.includes(' to ') ? 'from' : /^\d/.test(said) ? 'on' : 'in'} ${said}`;
}

// a month with no year is the latest one their data reaches
function yearForMonth(month: number, end: string): number {
  const endYear = Number(end.slice(0, 4));
  return `${endYear}-${twoDigits(month)}-01` <= end ? endYear : endYear - 1;
}

// a named period as days for the dated ledger, which reaches past the twelve monthly columns: dates, a month range, quarters, year to date, a year, a month
export function periodAsDays(text: string, coverageDate: string | null | undefined): PeriodDays | null {
  const said = String(text ?? '');
  if (!coverageDate) return null;
  const end = coverageDate.slice(0, 10);
  const endYear = Number(end.slice(0, 4));
  const days = daysAsked(datesNamed(said), end);
  if (days) return days.kind === 'days' ? daysOf(days.from, days.to, end) : null;
  const range = RANGE.exec(said);
  if (range) {
    const older = monthAt(range[1]);
    const newer = monthAt(range[3]);
    const newerYear = range[4] ? Number(range[4]) : range[2] && older <= newer ? Number(range[2]) : yearForMonth(newer, end);
    const olderYear = range[2] ? Number(range[2]) : older <= newer ? newerYear : newerYear - 1;
    if (olderYear * 12 + older > newerYear * 12 + newer) return null;
    return daysOf(`${olderYear}-${twoDigits(older)}-01`, lastDayOf(newerYear, newer), end);
  }
  const quarters = quartersAsked(said);
  const quarter = quarterNamed(said);
  if (quarters && quarters.quarters.length > 0) {
    const first = quarters.quarters[0];
    const last = quarters.quarters[quarters.quarters.length - 1];
    return daysOf(`${quarters.year}-${twoDigits(first * 3 - 2)}-01`, lastDayOf(quarters.year, last * 3), end);
  }
  if (quarter !== null && !quarters) {
    // with no year it is the latest one their data holds whole
    const year = lastDayOf(endYear, quarter * 3) <= end ? endYear : endYear - 1;
    return daysOf(`${year}-${twoDigits(quarter * 3 - 2)}-01`, lastDayOf(year, quarter * 3), end);
  }
  if (quarters) return daysOf(`${quarters.year}-01-01`, `${quarters.year}-12-31`, end);
  const year = yearAsDays(said, end);
  if (year?.kind === 'days') return daysOf(year.from, year.to, end);
  if (asksYearToDate(said)) return daysOf(`${endYear}-01-01`, end, end);
  const month = monthNamed(said);
  if (month) return daysOf(`${month.year}-${twoDigits(month.month)}-01`, lastDayOf(month.year, month.month), end);
  const bare = BARE.exec(said);
  if (bare) {
    const m = monthAt(bare[1]);
    const y = yearForMonth(m, end);
    return daysOf(`${y}-${twoDigits(m)}-01`, lastDayOf(y, m), end);
  }
  return null;
}
