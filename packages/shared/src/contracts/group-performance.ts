import type { CustomerRef } from './whisper';
import type { MetricFact } from './metrics';

export interface GroupPerformance {
  name: string;
  facts: MetricFact[];
  sales: number;
  changeValue: number | null;
  // null when the rep is not cleared for Pricing so the rate never travels with an answer that hid it
  marginValue?: number | null;
  marginBefore?: number | null;
}

export const GROUP_VIEWS = [
  'size',
  'growth',
  'decline',
  'drift',
  'concentration',
  'margin',
  'margin_low',
  'margin_high',
  'margin_change',
] as const;
export type GroupView = (typeof GROUP_VIEWS)[number];

// a margin squeeze is read from the words in code and left out so the spoken tool's schema stays as it is
export const ROUTED_GROUP_VIEWS = GROUP_VIEWS.filter((v) => v !== 'margin_change');

export function isGroupView(value: string): value is GroupView {
  return (GROUP_VIEWS as readonly string[]).includes(value);
}

const GREW = /\b(grow|grew|grown|growing|growth|increas\w*|rose|risen|rising|up)\b/i;
const FELL = /\b(declin\w*|fell|fall\w*|drop\w*|shrank|shrunk|shrink\w*|down|lost|losing|decreas\w*)\b/i;

const CHANGED = /\b(chang\w*|mov\w*|shift\w*|swing\w*|difference)\b/i;

export function viewForBothWays(view: GroupView, text: string): GroupView {
  if (view !== 'growth' && view !== 'decline') return view;
  const t = String(text ?? '');
  const grew = GREW.test(t);
  const fell = FELL.test(t);
  if (grew && fell) return 'drift';
  return !grew && !fell && CHANGED.test(t) ? 'drift' : view;
}

export function groupViewNoun(view: GroupView): string {
  if (view === 'growth') return 'product groups that grew';
  if (view === 'decline') return 'product groups that fell';
  if (view === 'drift') return 'product groups that moved';
  if (view === 'margin' || view === 'margin_low' || view === 'margin_high') return 'product groups with a margin';
  if (view === 'margin_change') return 'product groups whose margin fell';
  return 'product groups';
}

export function isMarginView(view: GroupView): boolean {
  return view === 'margin' || view === 'margin_low' || view === 'margin_high' || view === 'margin_change';
}

const MARGIN_SQUEEZED =
  /\bmargins?\b[\w\s-]{0,24}\b(?:compress\w*|erosion|erod\w*|squeez\w*)|\b(?:compress\w*|erosion|erod\w*|squeez\w*)\b[\w\s-]{0,24}\bmargins?\b/i;
const MARGIN_FELL_BY_GROUP =
  /\b(?:categor\w*|product\s+groups?|product\s+lines?)\b[^.?]*\bmargins?\b[^.?]*\b(?:fell|fallen|drop\w*|declin\w*|shrunk|down)\b|\bmargins?\b[^.?]*\b(?:fell|fallen|drop\w*|declin\w*|shrunk)\b[^.?]*\b(?:categor\w*|product\s+groups?|product\s+lines?)\b/i;

export function asksAboutMarginChange(text: string): boolean {
  const t = String(text ?? '');
  return MARGIN_SQUEEZED.test(t) || MARGIN_FELL_BY_GROUP.test(t);
}

export interface GroupPerformanceList {
  customer: CustomerRef;
  view: GroupView;
  groups: GroupPerformance[];
  // null meaning their annual table
  window?: PeriodWindow | null;
  covers?: string | null;
  // the days of a calendar period named, read off the ledger in place of a window
  between?: string | null;
  // how many the account has before the view narrows them
  groupCount: number;
  inView?: number;
  group?: string | null;
  totals: MetricFact[];
  asOf: string;
  partial: boolean;
  // the groups the grew and fell view leaves out for moving by under 1% of the account's sales
  belowFloor?: string[];
  // the share of their sales a group has to move by to be listed in the grew and fell view, as said, e.g. '1%'
  floorShare?: string | null;
  // set when no group moved by the floor and the list is kept whole, with the largest move's share of their sales as said
  largestMove?: { name: string; share: string } | null;
  // on the grew and fell views, every typed group's movement each way, so a chart can bridge the groups the list leaves out
  movement?: GroupMovement;
}

export interface GroupMovement {
  rose: { groups: number; change: number };
  fell: { groups: number; change: number };
  // the change in what they bought with no product type, which the lists never rank
  untyped: number;
}

// a year is never one of these since the annual rollup answers it
export const PERIOD_WINDOWS = ['last_month', 'last_quarter', 'last_6_months'] as const;

// their monthly channels are computed against the closed month, so only a month question is answered with them
export function isMonthWindow(window: PeriodWindow): boolean {
  return window === 'last_month';
}
export type PeriodWindow = (typeof PERIOD_WINDOWS)[number];

export function isPeriodWindow(value: string): value is PeriodWindow {
  return (PERIOD_WINDOWS as readonly string[]).includes(value);
}

export const PERIOD_BUCKETS: Record<PeriodWindow, number> = {
  last_month: 1,
  last_quarter: 3,
  last_6_months: 6,
};

// spelled out in words, since a digit in a label is a figure the validator has nothing to trace it to
export const PERIOD_LABEL: Record<PeriodWindow, string> = {
  last_month: 'the last month',
  last_quarter: 'the last quarter',
  last_6_months: 'the last six months',
};

export function periodPhrase(window: PeriodWindow | null | undefined, covers?: string | null): string {
  const label = `over ${window ? PERIOD_LABEL[window] : 'the last year'}`;
  if (covers && window === 'last_month' && !covers.includes(' to ')) return `in ${covers}`;
  return covers ? `${label}, ${covers}` : label;
}

// a rolling window runs back from where their data ends, not from today, so the dates are the only honest answer to which month it was
export function windowCovers(
  coverageDate: string | null | undefined,
  window: PeriodWindow | null | undefined,
  days?: number | null,
): string | null {
  if (!coverageDate) return null;
  const to = new Date(`${coverageDate}T00:00:00Z`);
  if (Number.isNaN(to.getTime())) return null;
  const from = new Date(to);
  // every read cuts after the day that many days back, so the first day it holds is the one after, and a year labelled from 31 March held 1 April on
  from.setUTCDate(from.getUTCDate() - (days ?? (window ? PERIOD_DAYS[window] : YEAR_DAYS)) + 1);
  return `${spokenDate(from)} to ${spokenDate(to)}`;
}

// the window a rollup with no period covers, which their own tables build over a trailing year
const YEAR_DAYS = 365;

// their previous-year columns cut the 365 days before the current ones
export function yearCovers(coverageDate: string | null | undefined, yearsBack = 0): string | null {
  if (!coverageDate) return null;
  const to = new Date(`${coverageDate}T00:00:00Z`);
  if (Number.isNaN(to.getTime())) return null;
  to.setUTCDate(to.getUTCDate() - YEAR_DAYS * yearsBack);
  return windowCovers(to.toISOString().slice(0, 10), null);
}

function spokenDate(d: Date): string {
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export const PERIOD_DAYS: Record<PeriodWindow, number> = {
  last_month: 31,
  last_quarter: 91,
  last_6_months: 181,
};

export function namedPeriodWindow(period: string | { from: string; to: string } | null | undefined): PeriodWindow | null {
  if (!period || typeof period !== 'string') return null;
  if (period === 'last_30_days') return 'last_month';
  if (period === 'last_quarter') return 'last_quarter';
  // a year is what the rollup already covers, so narrowing it would answer a wider question with a smaller figure
  return null;
}

export function windowForDays(days: number): PeriodWindow {
  return PERIOD_WINDOWS.reduce((best, w) => (Math.abs(PERIOD_DAYS[w] - days) < Math.abs(PERIOD_DAYS[best] - days) ? w : best));
}

const SPOKEN_NUMBER: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

const UNIT_DAYS: Record<string, number> = { day: 1, week: 7, month: 30 };

const COUNT_MAX = 20;

// a number beside a ranking word, never one beside a unit, so "the last six months" is a window and "the top three" is a count
const ASKED_COUNT =
  /\b(?:top|first|best|biggest|largest|leading|bottom|lowest|smallest)\s+(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\b|\b(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:biggest|largest|leading|top|best|bottom|lowest|smallest)\b|\bremaining\s+(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\b(?!\s+(?:days?|weeks?|months?|quarters?|years?)\b)/i;

export function countFromText(text: string): number | null {
  const m = ASKED_COUNT.exec(text);
  if (!m) return null;
  const said = (m[1] ?? m[2] ?? m[3]).toLowerCase();
  const n = SPOKEN_NUMBER[said] ?? Number(said);
  return Number.isInteger(n) && n > 0 && n <= COUNT_MAX ? n : null;
}

const COUNTED_MONTHS = /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+months?\b/i;

export function countedMonths(text: string, held = 12): number | null {
  const m = COUNTED_MONTHS.exec(String(text ?? ''));
  if (!m) return null;
  const n = SPOKEN_NUMBER[m[1].toLowerCase()] ?? Number(m[1]);
  return Number.isInteger(n) && n >= 1 && n <= held ? n : null;
}

export function monthsBeyondSeries(text: string, held = 12): number | null {
  const m = COUNTED_MONTHS.exec(String(text ?? ''));
  if (!m) return null;
  const n = SPOKEN_NUMBER[m[1].toLowerCase()] ?? Number(m[1]);
  return Number.isInteger(n) && n > held ? n : null;
}

// two years is both of their annual columns, which is a figure they hold
const TWO_YEARS = /\b(?:2|two)\s+years?\b|\b(?:24|twenty[\s-]?four)\s+months?\b/i;

export function asksTwoYears(text: string): boolean {
  return TWO_YEARS.test(String(text ?? ''));
}

// a day, a week or yesterday, which their monthly columns have no grain for
const SUB_MONTH =
  /\b(yesterday|today|this week|last week|past week|(?:the\s+)?last\s+\d{1,3}\s+days?|\d{1,3}\s+days?|(?:the\s+)?last\s+\d{1,2}\s+weeks?|\d{1,2}\s+weeks?|fortnight)\b/i;

export function subMonthAsked(text: string): string | null {
  const m = SUB_MONTH.exec(String(text ?? ''));
  return m ? m[1].toLowerCase() : null;
}

function daysNamed(text: string): number | null {
  if (/\b(?:last|previous|past)\s+(?:quarter|qtr)\b/i.test(String(text ?? ''))) return PERIOD_DAYS.last_quarter;
  const m = /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(day|week|month)s?\b/i.exec(String(text ?? ''));
  if (!m) return null;
  const count = SPOKEN_NUMBER[m[1].toLowerCase()] ?? Number(m[1]);
  const days = count * UNIT_DAYS[m[2].toLowerCase()];
  return Number.isFinite(days) && days > 0 ? days : null;
}

// "the last 3 months" named in a trend question, which the year-on-year trend has no column for; twelve months is the trend's own year
export function windowUnderAYear(text: string): PeriodWindow | null {
  const days = daysNamed(text);
  return days !== null && days < 300 ? windowFromText(text) : null;
}

export function windowFromText(text: string): PeriodWindow | null {
  if (/\b(?:last|previous|past)\s+(?:quarter|qtr)\b/i.test(String(text ?? ''))) return 'last_quarter';
  const days = daysNamed(text);
  if (days === null) return null;
  // the nearest bucket, since answering a two week question with six months uses the furthest one
  return PERIOD_WINDOWS.reduce((best, w) => (Math.abs(PERIOD_DAYS[w] - days) < Math.abs(PERIOD_DAYS[best] - days) ? w : best));
}

export interface PeriodSummary {
  customer: CustomerRef;
  window: PeriodWindow;
  said?: string | null;
  named?: boolean;
  group?: string | null;
  note?: string | null;
  covers?: string | null;
  dates?: string | null;
  facts: MetricFact[];
  groups: GroupPerformance[];
  asOf: string;
  partial: boolean;
}

export interface PricingRisk {
  customer: CustomerRef;
  facts: MetricFact[];
  gaps: GroupPerformance[];
  // aggregated so no peer is identifiable
  peerItems: GroupPerformance[];
  asOf: string;
  partial: boolean;
  // the login has no Pricing feed, so nothing was read and the answer says so
  withheld?: boolean;
}

export interface PriceMethodMix {
  customer: CustomerRef;
  facts: MetricFact[];
  window?: PeriodWindow | null;
  covers?: string | null;
  candidates: GroupPerformance[];
  asOf: string;
  partial: boolean;
  // the login has no Pricing feed, so nothing was read and the answer says so
  withheld?: boolean;
}

// profit is served only where the question was about the profit, including margn typed on a phone and gp as their reps write it
const ABOUT_MARGIN = /\b(marg[aei]?ns?|gross profit|gp|profitability|profitable|markup|mark-up)\b/i;

export function asksAboutMargin(text: string): boolean {
  return ABOUT_MARGIN.test(text);
}

// their windows stop at six months, so a year has no bucket
const A_YEAR =
  /\b(?:12|twelve)[\s-]+months?\b|\b(?:52)[\s-]+weeks?\b|\b(?:365)[\s-]+days?\b|\b(?:the\s+)?(?:last|past|previous|trailing)\s+year\b/i;

// the part of this year that has closed, which the rollup overstates by every month of last year still inside its trailing twelve
const YEAR_TO_DATE = /\byear\s+to\s+date\b|\bytd\b|\bso\s+far\s+(?:this|in\s+the)\s+year\b|\bthis\s+year\s+so\s+far\b/i;

export function asksForTheYear(text: string): boolean {
  // year to date inside this line would take the trailing year's figure, which is the wider period and the bigger number
  return !YEAR_TO_DATE.test(text) && A_YEAR.test(text);
}

export function asksYearToDate(text: string): boolean {
  return YEAR_TO_DATE.test(text);
}

const WANTS_RANKED =
  /\b(top|first|biggest|main|most important|key)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)?\s*(things|items|points|issues|priorities|topics)?\b(?=[\s\S]*\b(speak|talk|raise|discuss|mention|bring up|cover)\b)|\bwhat should i (raise|talk about|speak to them about|discuss|bring up)\b|\bwhat should i talk to [\w\s]+ about\b|\btheir priorities\b|\bmost important things\b/i;

// "top three largest opportunities" puts a second word before the noun, and "three largest" leads with the count
const RANKED_OPPORTUNITIES =
  /\b(?:(?:top|biggest|largest|greatest|main|key|best)\s+(?:(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+)?(?:(?:biggest|largest|greatest|best)\s+)?|(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:biggest|largest|greatest|best)\s+)opportunit(?:y|ies)\b/i;

const NAMES_A_CATEGORY = /\b(revenue|sales|pricing|price|operations|operational|trend|trending|monthly|inventory)\b/i;
const ASKS_A_TOTAL = /\b(add up|adds up|added up|total|altogether|combined|all worth|overall)\b/i;

const ABOUT_THE_MONTH = /\b(?:usual|normal|typical|average)\s+month\b|\bthis\s+month\b|\bbelow\s+(?:their\s+)?(?:usual|normal|average)\b/i;

export function asksAboutTheMonth(text: string): boolean {
  return ABOUT_THE_MONTH.test(String(text ?? ''));
}

const OTHERS =
  /^\s*(?:and\s+|so\s+)?(?:what|which|any)\s+(?:other|others|else|more)(?:\s+(?:product|products|groups?|categor(?:y|ies)|lines?|ones?|fell|dropped|went|down|are|were|was|is|did|there|then|too))*\s*\??\s*$|^\s*(?:any|what about the)\s+others?\??\s*$/i;

export function asksForOthers(text: string): boolean {
  return OTHERS.test(String(text ?? ''));
}

const FIRST_THING =
  /\b(?:most important|number one|top|single biggest|biggest|first)\s+(?:thing|priority|job)\b|\bwhat\s+should\s+i\s+(?:focus\s+on|prioriti[sz]e|work\s+on|do\s+first)\b/i;

export function asksForRanked(text: string): boolean {
  if (RANKED_OPPORTUNITIES.test(text) && !NAMES_A_CATEGORY.test(text) && !ASKS_A_TOTAL.test(text)) return true;
  return WANTS_RANKED.test(text) || FIRST_THING.test(text);
}

const ONE_THING = /\b(?:most important|number one|top|single biggest|biggest|first)\s+(?:thing|priority|job)\b(?!s)/i;

export function rankedCount(text: string): number | null {
  return countFromText(text) ?? (ONE_THING.test(text) ? 1 : null);
}
