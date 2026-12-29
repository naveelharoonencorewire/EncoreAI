import { bookWindowFromText, periodAsDays, rangeForWindow, type BookRange } from '@nudge/shared';
import { twelveMonths } from '../tools/portfolio-ranges';
import type { RoutedTurn } from './turn-context';

// the coverage date only places a period with no year, so it is read once the words name one
const ANY_END = '9999-12-31';

export async function namedDays(t: RoutedTurn, text: string): Promise<BookRange | null> {
  if (!periodAsDays(text, ANY_END)) return null;
  return periodAsDays(text, await t.deps.tools.coverageDate());
}

// whether the words name a period or a window that windowDays can read as days
export function namesDays(text: string): boolean {
  return periodAsDays(text, ANY_END) !== null || bookWindowFromText(text) !== null;
}

// a window counted back from where their data ends (last quarter, this month, the last 90 days) as days, when no period is named
export async function windowDays(t: RoutedTurn, text: string): Promise<BookRange | null> {
  const named = await namedDays(t, text);
  if (named) return named;
  const window = bookWindowFromText(text);
  const end = window ? await t.deps.tools.coverageDate() : null;
  return window && end ? rangeForWindow(window, end) : null;
}

// read for item totals only: elsewhere "this year" and "12 months" name the book's own rolling year, which item totals already default to
const THIS_YEAR = /\b(?:this|the current) year\b|\bso far this year\b|\ball (?:of )?(?:the )?year\b/i;
const TWELVE_MONTHS =
  /\b(?:last|past|previous|prior|trailing) (?:12|twelve) months\b|\b(?:rolling|trailing) (?:year|12 months|twelve months)\b/i;
const BOTH = /\bboth\b/i;

// named as the book names its windows ("the year to date, 1 January ... to ..."), so two periods said together are never taken for each other
function yearToDate(end: string): BookRange | null {
  const days = periodAsDays('year to date', end);
  return days ? { ...days, said: `the year to date, ${days.said}` } : null;
}
function lastTwelveMonths(end: string): BookRange | null {
  const days = twelveMonths(end);
  return days ? { ...days, said: `the last 12 months, ${days.said}` } : null;
}
const sameDays = (a: BookRange, b: BookRange): boolean => a.from === b.from && a.to === b.to;

// an item total over the period named, read off the dated ledger so a year to date and the twelve months beside it are counted the same way
export async function itemTotalDays(t: RoutedTurn, text: string): Promise<BookRange | null> {
  const named = await windowDays(t, text);
  if (named) return named;
  if (!THIS_YEAR.test(text) && !TWELVE_MONTHS.test(text)) return null;
  const end = await t.deps.tools.coverageDate();
  if (!end) return null;
  return THIS_YEAR.test(text) ? yearToDate(end) : lastTwelveMonths(end);
}

// periods an item total reads beyond the book's own ("this year", "the last twelve months", "both"), so a follow-up naming one isn't given the last
export function namesItemPeriod(text: string): boolean {
  return THIS_YEAR.test(text) || TWELVE_MONTHS.test(text) || BOTH.test(text);
}

// the periods an item total is asked over: both when the words name both or say "both" after one, otherwise the one named
export async function itemTotalPeriods(t: RoutedTurn, text: string, held: BookRange | null): Promise<(BookRange | null)[]> {
  const end = THIS_YEAR.test(text) || TWELVE_MONTHS.test(text) || BOTH.test(text) ? await t.deps.tools.coverageDate() : null;
  const ytd = end ? yearToDate(end) : null;
  const rolling = end ? lastTwelveMonths(end) : null;
  if (ytd && rolling && THIS_YEAR.test(text) && TWELVE_MONTHS.test(text)) return [ytd, rolling];
  if (ytd && rolling && held && BOTH.test(text)) {
    return sameDays(held, ytd) ? [ytd, rolling] : sameDays(held, rolling) ? [rolling, ytd] : [held, ytd];
  }
  return [await itemTotalDays(t, text)];
}
