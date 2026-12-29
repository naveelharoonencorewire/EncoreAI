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

// the year has to be there, since "in May" on its own is a month of theirs and only a year says which one
const NAMED = new RegExp(`\\b(${MONTHS.join('|')}|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)\\b\\.?,?\\s+(\\d{4})\\b`, 'i');

export interface NamedMonth {
  year: number;
  month: number;
  said: string;
}

export function monthNamed(text: string): NamedMonth | null {
  const m = NAMED.exec(text);
  if (!m) return null;
  const word = m[1].toLowerCase();
  const at = MONTHS.findIndex((name) => name.startsWith(word.replace(/\.$/, '')));
  if (at < 0) return null;
  const year = Number(m[2]);
  if (!Number.isFinite(year)) return null;
  const name = MONTHS[at];
  return { year, month: at + 1, said: `${name[0].toUpperCase()}${name.slice(1)} ${year}` };
}

const WHAT_WAS_BOUGHT =
  /\bwhat\s+(?:did|have|has)\b[^?]*\b(?:buy|purchase|order)\b|\bwhat\s+(?:products|items|lines)\s+did\b|\bwhat\s+they\s+bought\b/i;

export function asksWhatWasBought(text: string): boolean {
  return WHAT_WAS_BOUGHT.test(String(text ?? ''));
}

export function monthDays(m: NamedMonth): { from: string; to: string; said: string } {
  const two = (n: number): string => String(n).padStart(2, '0');
  const last = new Date(Date.UTC(m.year, m.month, 0)).getUTCDate();
  return { from: `${m.year}-${two(m.month)}-01`, to: `${m.year}-${two(m.month)}-${two(last)}`, said: m.said };
}

// how far back their monthly series reaches, which is the line between a month too old and one that is only early
const MONTHS_HELD = 24;

// the live provider hands the as-of back as "June 2025" and a fixture as a date, so both shapes are read
function endsAt(asOf: string): number | null {
  const iso = /^(\d{4})-(\d{2})/.exec(String(asOf ?? ''));
  if (iso) return Number(iso[1]) * 12 + Number(iso[2]);
  const said = monthNamed(String(asOf ?? ''));
  return said ? said.year * 12 + said.month : null;
}

export function monthOutOfRange(text: string, asOf: string): string | null {
  const named = monthNamed(text);
  if (!named) return null;
  const endMonths = endsAt(asOf);
  if (endMonths === null) return null;
  const askedMonths = named.year * 12 + named.month;
  if (askedMonths > endMonths) return named.said;
  return endMonths - askedMonths >= MONTHS_HELD ? named.said : null;
}

export function noSuchMonth(said: string, asOf: string): string {
  return `I don't have ${said}. Their figures run to ${asOf}, so ask me about a month inside that.`;
}
