export interface BookTrendLine {
  // the group's name, or the item code
  name: string;
  group: string | null;
  current: number;
  previous: number;
}

export interface BookMonthFigures {
  sales: number;
  orders: number;
}

// the last complete month off the ledger, against the month before and the same month a year earlier
export interface BookMonth {
  // the last day of that month, as yyyy-mm-dd
  end: string;
  now: BookMonthFigures;
  before: BookMonthFigures;
  lastYear: BookMonthFigures;
}

export interface BookTrend {
  // the last day the 12 months end on, as yyyy-mm-dd
  on: string | null;
  current: number;
  previous: number;
  groups: BookTrendLine[];
  items: BookTrendLine[];
  month?: BookMonth | null;
}

const BOOK_TREND =
  /\b(?:is|are|has|have)\s+(?:my|our)\s+(?:business|book|territory)\s+(?:been\s+)?(?:growing|shrinking|grown|shrunk|up|down|declining|improving)\b|\b(?:my|our)\s+(?:whole\s+)?(?:business|book|territory)\s+(?:year\s+over\s+year|year\s+on\s+year)\b|\bhow(?:\s+is|['\u2019]?s)\s+(?:my|our)\s+(?:business|book|territory)\s+(?:doing|trending|looking|going)\b/i;

export function asksBookTrend(text: string): boolean {
  return BOOK_TREND.test(text);
}

const A_MONTH = /\b(?:this|last|past|the)\s+month\b|\bmonth\s+to\s+date\b|\bmonthly\b/i;

export function asksBookMonth(text: string): boolean {
  return A_MONTH.test(text);
}
