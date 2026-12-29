import { BUYING_AGAIN, type PortfolioView } from './portfolio';

// the analyses a whole-book view holds most of, worked out from the book's own sales rows
export type BookAnalysis = 'share_of_book' | 'concentration' | 'contribution_up' | 'contribution_down' | 'level_fall' | 'rises_and_falls';

export type AccountAnalysis = 'group_share' | 'best_months';

export interface AnalysisNotWorkedOut {
  what: string;
  offer: { view: PortfolioView; said: string } | null;
  book: BookAnalysis | null;
  // one a single account's own view mostly holds, let through to that account's answer
  account: AccountAnalysis | null;
}

const GROWING = { view: 'growth', said: 'the accounts growing the most year on year' } as const;
const FALLING = { view: 'declines', said: 'the accounts falling the most year on year' } as const;
const LARGEST = { view: 'largest', said: 'your largest accounts by sales' } as const;

// a price or margin share is a view of its own, so a share of sales on agreement price is never caught here
const PRICE_WORDS = /\b(?:agreement|contract|pric\w*|margins?|returns?|rebates?)\b/i;

const SHARE_OF_ACCOUNT = /\b(?:share|percentage|percent|proportion)\s+of\s+(?:the\s+)?account(?:'s)?\s+sales\b/i;

const BEST_AND_WORST_MONTHS =
  /\b(?:highest|lowest|best|worst|biggest|strongest|weakest)(?:[\s-]+selling)?\s+(?:and\s+(?:the\s+)?(?:highest|lowest|best|worst)\s+)?(?:sales\s+)?months?\b/i;

export function asksBestAndWorstMonths(text: string): boolean {
  return BEST_AND_WORST_MONTHS.test(String(text ?? ''));
}

export function asksShareOfAccountSales(text: string): boolean {
  const t = String(text ?? '').replace(/\u2019/g, "'");
  return SHARE_OF_ACCOUNT.test(t) && !PRICE_WORDS.test(t);
}

// in order, the narrower readings first, since a concentration question also asks for a share of the total
const ANALYSES: ReadonlyArray<{
  asks: RegExp;
  what: string;
  offer: AnalysisNotWorkedOut['offer'];
  price?: true;
  book?: BookAnalysis;
  account?: AccountAnalysis;
}> = [
  {
    asks: BUYING_AGAIN,
    what: 'which accounts came back after months without buying',
    offer: null,
  },
  {
    asks: /\b(?:purchased|bought|ordered|buying|purchasing|ordering)\s+(?:\w+\s+){0,2}for\s+the\s+first\s+time\b|\bfirst[\s-]time\s+(?:customers|buyers|accounts)\b/i,
    what: 'which accounts bought from you for the first time',
    offer: null,
  },
  {
    asks: /\b(?:in\s+)?both\s+(?:comparison\s+)?periods\b[^.?]*\bonly\s+one\s+period\b|\b(?:repeat|returning)\s+(?:customers|buyers|accounts)\b[^.?]*\b(?:one-?time|one-?off|one\s+period)\b/i,
    what: 'how your sales split between accounts buying in both periods and accounts buying in only one',
    offer: null,
  },
  {
    asks: /\b(?:consecutive|successive|straight)\s+(?:completed\s+)?months\b|\bmonths?\s+in\s+a\s+row\b/i,
    what: 'which accounts have grown month after month',
    offer: GROWING,
  },
  {
    asks: /\b(?:above|over|more\s+than|greater\s+than)\s+\$\s?[\d,.]+\s*(?:k|m|thousand|million)?\b[^?]*\b(?:declin\w*|fell|fallen|dropped|down)\s+(?:by\s+)?(?:more\s+than|over|at\s+least)\s+\d+(?:\.\d+)?\s*(?:%|percent)/i,
    what: 'which accounts above a sales level fell by more than a given percentage',
    offer: FALLING,
    book: 'level_fall',
  },
  {
    asks: /\bcontribut\w*\s+(?:the\s+)?most\s+to\s+(?:the\s+)?(?:increase|growth|rise|gain)\b|\bcontribution\s+to\s+(?:\w+\s+)?(?:growth|increase)\b/i,
    what: 'how much each account added to the rise in your total sales',
    offer: GROWING,
    book: 'contribution_up',
  },
  {
    asks: /\bcontribut\w*\s+(?:the\s+)?most\s+to\s+(?:the\s+)?(?:decrease|decline|fall|drop|loss)\b|\bcontribution\s+to\s+(?:\w+\s+)?(?:decline|decrease)\b/i,
    what: 'how much each account took off your total sales',
    offer: FALLING,
    book: 'contribution_down',
  },
  {
    asks: /\b(?:top|largest|biggest)\s+(?:increases|gains|risers|rises)\s+and\s+(?:decreases|declines|falls|fallers|drops)\b|\bincreases\s+and\s+decreases\b/i,
    what: 'the largest rises and falls side by side',
    offer: FALLING,
    book: 'rises_and_falls',
  },
  {
    asks: /\b(?:product\s+)?groups?\b[^.?]*\b(?:increased|grew|rose|gained)\b[^.?]*\bwhile\s+(?:the\s+)?(?:total|entity|overall)\s+(?:entity\s+)?sales\s+(?:declined|fell|dropped|decreased)\b/i,
    what: 'which product groups rose while your total sales fell',
    offer: null,
  },
  {
    asks: /\b(?:product\s+)?groups?\b[^.?]*\b(?:gained|gaining|lost|losing|added|adding)\s+(?:the\s+)?(?:most\s+)?(?:purchasing\s+|buying\s+|new\s+)?(?:customers|buyers|accounts)\b/i,
    what: 'which product groups gained or lost the most buying accounts',
    offer: null,
  },
  {
    asks: /\bmonths?\b[^.?]*\bcontribut\w*\b[^.?]*\b(?:annual|year(?:'s)?|yearly)\b/i,
    what: "how much one month added to the year's sales",
    offer: null,
  },
  {
    asks: BEST_AND_WORST_MONTHS,
    what: 'which months sold the most and the least',
    offer: null,
    account: 'best_months',
  },
  {
    asks: /\beach\s+(?:product\s+)?group\s+(?:each|every|by)\s+month\b/i,
    what: "how each product group's share of an account's sales moves",
    offer: null,
  },
  {
    asks: SHARE_OF_ACCOUNT,
    what: "each product group's share of an account's sales",
    offer: null,
    price: true,
    account: 'group_share',
  },
  {
    asks: /\bconcentrat\w*\b[^.?]*\btop\s+\d+\b[^.?]*\b(?:customers|accounts)\b/i,
    what: 'how much of your total sales sits with your top accounts',
    offer: LARGEST,
    price: true,
    book: 'concentration',
  },
  {
    asks: /\b(?:share|percentage|percent|proportion)\s+of\s+(?:the\s+|your\s+|our\s+|my\s+)?(?:entity|total|overall|company|all)\s+sales\b|\bshare\s+of\s+(?:the\s+|your\s+|my\s+)?book\b/i,
    what: "each account's share of your total sales",
    offer: LARGEST,
    price: true,
    book: 'share_of_book',
  },
];

// analysis no tool holds is said plainly, never as a nearby view that looks like it, and one a view mostly holds names its book analysis
export function analysisNotWorkedOut(text: string): AnalysisNotWorkedOut | null {
  const t = String(text ?? '').replace(/\u2019/g, "'");
  const hit = ANALYSES.find((a) => a.asks.test(t) && !(a.price && PRICE_WORDS.test(t)));
  return hit ? { what: hit.what, offer: hit.offer, book: hit.book ?? null, account: hit.account ?? null } : null;
}

const MONEY_LEVEL = /\b(?:above|over|more\s+than|greater\s+than)\s+\$\s?([\d,.]+)\s*(k|m|thousand|million)?\b/i;
const FALL_PCT = /\b(?:declin\w*|fell|fallen|dropped|down)\s+(?:by\s+)?(?:more\s+than|over|at\s+least)\s+(\d+(?:\.\d+)?)\s*(?:%|percent)/i;

export interface LevelAndFall {
  level: number;
  fall: number;
  // which of the two years the level is set on, the year before unless the rep names this one
  on: 'previous' | 'current';
  // a calendar year said with the level, which the two years held cannot answer
  yearNamed: string | null;
}

const THIS_YEAR =
  /\b(?:this\s+(?:year|period)|(?:the\s+)?(?:last|past)\s+(?:12|twelve)\s+months|currently|current\s+(?:year|period)|year[\s-]to[\s-]date|ytd)\b/i;
const YEAR_BEFORE = /\b(?:last\s+year|(?:the\s+)?year\s+before|(?:prior|previous)\s+(?:year|period)|previously|a\s+year\s+ago)\b/i;
const CALENDAR_YEAR = /\b((?:19|20)\d{2})\b/;

// "sales above $100,000 but declined by more than 20%", as the level in dollars, the fall as a fraction and the year the level is on
export function levelAndFall(text: string): LevelAndFall | null {
  const t = String(text ?? '');
  const m = MONEY_LEVEL.exec(t);
  const f = FALL_PCT.exec(t);
  if (!m || !f) return null;
  const unit = (m[2] ?? '').toLowerCase();
  const scale = unit === 'k' || unit === 'thousand' ? 1_000 : unit === 'm' || unit === 'million' ? 1_000_000 : 1;
  const level = Number(m[1].replace(/,/g, '')) * scale;
  const fall = Number(f[1]) / 100;
  if (!(Number.isFinite(level) && level > 0 && fall > 0 && fall < 1)) return null;
  // only the sentence the level is said in, since "show current sales, prior-period sales" after it names columns and no year
  const start = Math.max(t.lastIndexOf('.', m.index), t.lastIndexOf('?', m.index), t.lastIndexOf('!', m.index)) + 1;
  const end = t.slice(m.index).search(/[.?!](?:\s|$)/);
  const said = t.slice(start, end < 0 ? t.length : m.index + end).replace(m[0], ' ');
  const on = THIS_YEAR.test(said) && !YEAR_BEFORE.test(said) ? 'current' : 'previous';
  return { level, fall, on, yearNamed: CALENDAR_YEAR.exec(said)?.[1] ?? null };
}

// "the top 5, 10, and 20 customers" as [5, 10, 20], each a count of accounts from the top
export function topCounts(text: string): number[] {
  const m = /\btop\s+(\d{1,2}(?:\s*(?:,\s*(?:and\s+|or\s+)?|and\s+|or\s+|&\s*)\d{1,2})*)/i.exec(String(text ?? ''));
  if (!m) return [];
  const ns = (m[1].match(/\d{1,2}/g) ?? []).map(Number).filter((n) => n > 0 && n <= 50);
  return [...new Set(ns)].sort((a, b) => a - b);
}

// the account a share of the book is asked of, "what share of my book does Hidalgo make up"
export function accountInShareAsked(text: string): string | null {
  const t = String(text ?? '').replace(/\u2019/g, "'");
  const m =
    /\bdoes\s+(.+?)\s+(?:make\s+up|account\s+for|represent|hold)\b/i.exec(t) ??
    /\b(?:share|percentage|percent|proportion)\s+of\s+(?:the\s+|your\s+|my\s+|our\s+)?(?:book|total\s+sales)\s+(?:is|are)\s+(.+?)[?.!]*$/i.exec(
      t,
    );
  const name = m?.[1]?.trim() ?? '';
  return name && !/^(?:it|they|this|that|them|each|every|my|our)\b/i.test(name) ? name : null;
}

export function analysisNotWorkedOutLine(a: AnalysisNotWorkedOut): string {
  return `I can't work out ${a.what} from your figures yet.${a.offer ? ` Say the word and I'll show you ${a.offer.said}.` : ''}`;
}
