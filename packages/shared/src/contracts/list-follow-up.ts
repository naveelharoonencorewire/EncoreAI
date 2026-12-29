import type { PortfolioEntry, PortfolioView } from './portfolio';

export interface ShownList {
  view: PortfolioView;
  group: string | null;
  entries: PortfolioEntry[];
}

// the turn after a list and the one after that, as far as "those" or a tap on a name reaches back
export const LIST_TURNS_KEPT = 2;

// the label a list row is offered under, which the pick and the resolver read back by its account number
export function listOption(e: PortfolioEntry): string {
  return e.accountNumber ? `${e.name} (account ${e.accountNumber})` : e.name;
}

export interface HeldLists {
  original: ShownList;
  shown: ShownList;
}

export type ListFollowUp =
  | { kind: 'pick'; index: number }
  | { kind: 'filter'; direction: 'down' | 'up' }
  | { kind: 'drop_top' }
  | { kind: 'several'; from: 'first' | 'last'; count: number }
  | { kind: 'resort'; view: PortfolioView }
  | { kind: 'rewindow' };

const ORDINALS: Record<string, number> = {
  first: 1,
  '1st': 1,
  top: 1,
  second: 2,
  '2nd': 2,
  third: 3,
  '3rd': 3,
  fourth: 4,
  '4th': 4,
  fifth: 5,
  '5th': 5,
  last: -1,
  bottom: -1,
};

// "the second one", "the last account", "number 3", never "the second quarter" or "last year"
const PICK =
  /\bthe\s+(first|1st|top|second|2nd|third|3rd|fourth|4th|fifth|5th|last|bottom)\s+(?:one|account|customer|on the list)\b|\b(?:number|no\.?|#)\s*([1-9])\b/i;

const NARROW = /\b(?:keep|only|just|filter|show)\b/i;
const THOSE = /\b(?:ones|those|them|these|the list|that list)\b/i;
const DOWN = /\b(?:declin\w*|down|fell|fall(?:en|ing)?|dropp?\w*|lower|shr[ai]nk\w*|lost)\b/i;
const UP = /\b(?:grew|grow\w*|up|rose|ris\w*|increas\w*|higher)\b/i;

const DROP_TOP = /\b(?:remove|drop|exclude|without|leave out|take out)\b[^.?!]*\b(?:largest|biggest|top|first)\b/i;
// about the list and its accounts, so "sales without the largest order" is not taken for it
const OF_THE_LIST = /\b(?:list|customers?|accounts?|re-?rank\w*|rank\w*)\b/i;

const WHICH_OF = /\bwhich\s+of\b/i;
const LESS = /\b(?:less|fewer)\b/i;
const MORE = /\bmore\b/i;

// "the biggest drop" on a list ranked by drop is its first row, as "the biggest one" is on the largest accounts
const BIGGEST_DROP = /\bthe\s+(?:biggest|largest|steepest|worst)\s+(?:drop|declin\w*|fall|faller|loss|loser)\b/i;
const BIGGEST_ONE = /\bthe\s+(?:biggest|largest)\s+(?:one|account|customer)\b/i;
const RANKED_BY_DROP: readonly PortfolioView[] = ['declines', 'stopped'];

// "the last two" and "the top three", never "the last two quarters"
const SEVERAL = /\bthe\s+(first|top|last|bottom)\s+(two|three|2|3)\b(?!\s+(?:full\s+)?(?:days?|weeks?|months?|quarters?|years?))/i;
const COUNT_WORDS: Record<string, number> = { two: 2, three: 3, '2': 2, '3': 3 };

const RESORT =
  /\b(?:sort|rank|order|re-?rank)\s+(?:them|those|these|it|the list|that list)\s+by\s+(?:the\s+)?(sales|revenue|gross\s+profit|gp|profit|drop|declin\w*|fall)\b/i;

// a period and nothing else, which on a list that can be cut to one is the same list over that period
const ONLY_A_PERIOD =
  /^\s*(?:(?:only|just)\s+)?(?:for\s+|over\s+|in\s+)?the\s+(?:last|past)\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:full\s+)?(?:months?|weeks?|quarters?)\s*[.?!]?\s*$/i;
const WINDOWED: readonly PortfolioView[] = ['largest', 'declines', 'stopped'];

const GROUP_POINTER = /\b(?:that|this|the same)\s+(?:product\s+)?(?:group|category|line)\b/i;

// "that group" straight after the product groups is the first one shown, written into the words so the item list narrows to it
export function pointedGroup(text: string, shown: readonly string[] | null | undefined): { text: string; group: string } | null {
  const group = shown?.[0];
  if (!group || !GROUP_POINTER.test(text)) return null;
  return { text: text.replace(GROUP_POINTER, group), group };
}

export function listFollowUp(text: string, view?: PortfolioView | null, entries?: readonly PortfolioEntry[] | null): ListFollowUp | null {
  const t = String(text ?? '');
  if (DROP_TOP.test(t) && OF_THE_LIST.test(t)) return { kind: 'drop_top' };
  const resort = RESORT.exec(t);
  if (resort) {
    const by = resort[1].toLowerCase();
    return { kind: 'resort', view: /^(?:sales|revenue)$/.test(by) ? 'largest' : /profit|gp/.test(by) ? 'largest_gp' : 'declines' };
  }
  if (NARROW.test(t) && THOSE.test(t)) {
    if (DOWN.test(t)) return { kind: 'filter', direction: 'down' };
    if (UP.test(t)) return { kind: 'filter', direction: 'up' };
  }
  if (WHICH_OF.test(t) && THOSE.test(t)) {
    if (DOWN.test(t) || LESS.test(t)) return { kind: 'filter', direction: 'down' };
    if (UP.test(t) || MORE.test(t)) return { kind: 'filter', direction: 'up' };
  }
  const several = SEVERAL.exec(t);
  if (several)
    return {
      kind: 'several',
      from: /^(?:last|bottom)$/i.test(several[1]) ? 'last' : 'first',
      count: COUNT_WORDS[several[2].toLowerCase()],
    };
  if (view && RANKED_BY_DROP.includes(view) && BIGGEST_DROP.test(t)) return { kind: 'pick', index: 1 };
  const fell = BIGGEST_DROP.test(t) && entries ? biggestFall(entries) : null;
  if (fell) return { kind: 'pick', index: fell };
  if (view === 'largest' && BIGGEST_ONE.test(t)) return { kind: 'pick', index: 1 };
  if (view && WINDOWED.includes(view) && ONLY_A_PERIOD.test(t)) return { kind: 'rewindow' };
  const m = PICK.exec(t);
  if (m) return { kind: 'pick', index: m[2] ? Number(m[2]) : ORDINALS[m[1].toLowerCase()] };
  return null;
}

export function withPickNamed(text: string, name: string): string {
  return String(text ?? '').replace(PICK, name);
}

export function severalFrom(held: HeldLists, from: 'first' | 'last', count: number): PortfolioEntry[] {
  const rows = held.shown.entries;
  return from === 'last' ? rows.slice(-count) : rows.slice(0, count);
}

// so the second after a filter to one is still the second
export function pickFrom(held: HeldLists, index: number): PortfolioEntry | null {
  const at = (list: ShownList): PortfolioEntry | null =>
    index === -1 ? (list.entries[list.entries.length - 1] ?? null) : (list.entries[index - 1] ?? null);
  if (index === -1) return at(held.shown);
  return held.shown.entries.length >= index ? at(held.shown) : at(held.original);
}

function valueOf(e: PortfolioEntry, key: string): number | null {
  const v = e.facts.find((f) => f.key === key)?.value;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

// an account's year on year, or its year on year in the group a group list is about
const YEAR_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['sales_this_year', 'sales_previous_year'],
  ['group_sales', 'group_sales_before'],
  ['group_sales_now', 'group_sales_before'],
];

function yearChange(e: PortfolioEntry): number | null {
  for (const [now, before] of YEAR_PAIRS) {
    const a = valueOf(e, now);
    const b = valueOf(e, before);
    if (a !== null && b !== null) return a - b;
  }
  return null;
}

// a list not ranked by drop still says which row fell most when its rows carry last year
function biggestFall(entries: readonly PortfolioEntry[]): number | null {
  let at: number | null = null;
  let worst = 0;
  entries.forEach((e, i) => {
    const change = yearChange(e);
    if (change !== null && change < worst) {
      worst = change;
      at = i + 1;
    }
  });
  return at;
}

// null when the rows carry no year before
export function byYear(entries: readonly PortfolioEntry[], direction: 'down' | 'up'): PortfolioEntry[] | null {
  const dated = entries.filter((e) => yearChange(e) !== null);
  if (dated.length === 0) return null;
  return dated.filter((e) => {
    const change = yearChange(e) as number;
    return direction === 'down' ? change < 0 : change > 0;
  });
}

export function withoutTop(entries: readonly PortfolioEntry[]): PortfolioEntry[] {
  return entries.slice(1);
}
