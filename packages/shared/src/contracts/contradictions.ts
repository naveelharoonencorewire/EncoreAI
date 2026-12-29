import { publisherOf } from './research';

// a passage copied from a searched page, with the passage dating that page where the text gives one
export interface SourcedPassage {
  passage: string;
  url: string;
  dated?: string;
  // the figures code parsed from the passage, when it reads them better than figuresOf would
  figures?: string[];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const YEAR = /\b(19[89]\d|20\d\d)\b/g;
const MONTH_WORD =
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;
const ISO = /\b(19[89]\d|20\d\d)-(\d{2})(?:-\d{2})?\b/;

// months since year 0, from the latest year a date passage gives, with its month where one is written
export function dateValue(dated: string | null | undefined): number | null {
  const text = String(dated ?? '');
  const iso = ISO.exec(text);
  if (iso) return Number(iso[1]) * 12 + Number(iso[2]) - 1;
  const years = [...text.matchAll(YEAR)].map((m) => Number(m[1]));
  if (years.length === 0) return null;
  const month = MONTH_WORD.exec(text);
  const m = month ? MONTHS.indexOf(month[1].slice(0, 3).toLowerCase()) : 0;
  return Math.max(...years) * 12 + Math.max(m, 0);
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

// the date a passage gives, as a month and year or a year, so a whole sentence about a document's date never stands in for one
export function dateWords(dated: string | null | undefined): string | null {
  const v = dateValue(dated);
  if (v === null) return null;
  const year = Math.floor(v / 12);
  const monthed = ISO.test(String(dated)) || MONTH_WORD.test(String(dated));
  return monthed ? `${MONTH_NAMES[v % 12]} ${year}` : String(year);
}

const FIGURE = /(\$\s?)?(\d[\d,]*(?:\.\d+)?)\s*(%|percent\b|per cent\b|[a-z]+)?/gi;
const UNITS = new Set([
  'k',
  'm',
  'million',
  'thousand',
  'years',
  'year',
  'yr',
  'yrs',
  'hours',
  'hour',
  'hrs',
  'months',
  'month',
  'watts',
  'watt',
  'w',
  'kw',
  'kwh',
  'lumens',
  'lm',
  'v',
  'volts',
  'amps',
  'a',
  'hp',
  'days',
  'weeks',
  'fixtures',
]);

// the figures a passage states, each with its unit, and never a year or a bare model number
export function figuresOf(passage: string): string[] {
  const out: string[] = [];
  for (const m of String(passage ?? '').matchAll(FIGURE)) {
    const dollars = Boolean(m[1]);
    const digits = m[2].replace(/,/g, '');
    const unit = (m[3] ?? '').toLowerCase();
    const percent = unit === '%' || unit.startsWith('per');
    if (!dollars && !percent && !UNITS.has(unit)) continue;
    if (!dollars && !percent && /^(19[89]\d|20\d\d)$/.test(digits)) continue;
    out.push(`${dollars ? '$' : ''}${Number(digits)}${percent ? '%' : UNITS.has(unit) ? ` ${unit}` : ''}`);
  }
  return [...new Set(out)].sort();
}

export function isOfficialPage(url: string): boolean {
  const host = /^https?:\/\/([^/?#:]+)/i.exec(url)?.[1]?.toLowerCase() ?? '';
  return /(?:^|\.)gov(?:\.[a-z]{2})?$/.test(host);
}

function differ(a: SourcedPassage, b: SourcedPassage): boolean {
  if (a.url === b.url) return false;
  const fa = [...(a.figures ?? figuresOf(a.passage))].sort();
  const fb = [...(b.figures ?? figuresOf(b.passage))].sort();
  return fa.length > 0 && fb.length > 0 && fa.join('|') !== fb.join('|');
}

// an undated page's age is unknown, so a dated one is never taken as newer than it
function newerThan(a: SourcedPassage, b: SourcedPassage): boolean {
  const x = dateValue(a.dated);
  const y = dateValue(b.dated);
  return x !== null && y !== null && x > y;
}

function when(p: SourcedPassage): string {
  const d = dateWords(p.dated);
  return d ? ` (${d})` : '';
}

function said(p: SourcedPassage): string {
  return `${publisherOf(p.url)} gives "${p.passage}"${when(p)}`;
}

export interface Settled<T extends SourcedPassage> {
  kept: T[];
  // what the answer says about the passages set aside or left disagreeing, written here and never by the model
  notes: string[];
}

// the passage an answer uses from what settle kept: the source's own or an official page first, then the newer
export function leading<T extends SourcedPassage>(kept: readonly T[], primary: (url: string) => boolean): T | null {
  return kept.reduce<T | null>((best, p) => {
    if (!best) return p;
    if (primary(p.url) !== primary(best.url)) return primary(p.url) ? p : best;
    return newerThan(p, best) ? p : best;
  }, null);
}

// an older page loses to a newer one, and where figures clash the source's own page (as whose names it, none when null) or an official one wins, then the newer
export function settle<T extends SourcedPassage>(
  group: readonly T[],
  primary: (url: string) => boolean,
  whose: string | null = "the maker's own",
): Settled<T> {
  const notes: string[] = [];
  let kept = [...group];
  // a page gives way only to a newer one at least as close to the source, so a maker's own older page is never dropped for a newer third party
  const outdated = new Map<T, T>();
  for (const p of kept) {
    const by = kept
      .filter((q) => q.url !== p.url && newerThan(q, p) && (primary(q.url) || !primary(p.url)))
      .sort((a, b) => dateValue(b.dated)! - dateValue(a.dated)!)[0];
    if (by) outdated.set(p, by);
  }
  for (const [p, by] of outdated)
    notes.push(`An older page is left out: ${publisherOf(p.url)}${when(p)}, for ${publisherOf(by.url)}${when(by)} on the same point`);
  kept = kept.filter((p) => !outdated.has(p));
  const clashing = kept.filter((p) => kept.some((q) => differ(p, q)));
  if (clashing.length === 0) return { kept, notes };
  const own = clashing.filter((p) => primary(p.url));
  const pool = own.length > 0 ? own : clashing;
  const top = pool.reduce<T | null>((best, p) => {
    if (!best) return p;
    const a = dateValue(p.dated);
    const b = dateValue(best.dated);
    return a !== null && (b === null || a > b) ? p : best;
  }, null)!;
  const tied = pool.filter((p) => p !== top && differ(p, top) && !newerThan(top, p));
  const others = clashing.filter((p) => p !== top);
  if (tied.length > 0) {
    notes.push(
      `Sources disagree: ${[top, ...tied].map(said).join(', and ')}. Neither is clearly the newer or ${whose ?? 'the official one'}, so check both before quoting a figure`,
    );
    return { kept, notes };
  }
  const reason =
    own.length > 0 && own.length < clashing.length
      ? own.length > 1
        ? `the newer of ${whose ? `${whose} or` : 'the'} official pages`
        : `${whose ? `${whose} or` : 'the'} official page`
      : 'the newer source';
  notes.push(`Sources disagree: ${[top, ...others].map(said).join(', and ')}. This uses ${publisherOf(top.url)}, ${reason}`);
  return { kept: kept.filter((p) => !others.includes(p) || !differ(p, top)), notes };
}
