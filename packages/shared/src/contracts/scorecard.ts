import type { MetricFact } from './metrics';
import type { CustomerRef } from './whisper';

export interface AccountScorecard {
  customer: CustomerRef;
  facts: MetricFact[];
  // their largest product group over the last 12 months
  topGroup: { name: string; sales: MetricFact | null } | null;
  topGroups?: { name: string; sales: MetricFact | null }[];
}

export const SCORECARD_GROUPS = 3;

const GROUP_COUNT: Record<string, number> = { two: 2, three: 3, four: 4, five: 5 };

export function groupsAsked(text: string): number {
  const t = String(text ?? '');
  const m = t.match(/\b(?:top|largest|biggest|main)\s+(two|three|four|five|\d)\s+(?:product\s+)?(?:groups?|categor(?:y|ies))\b/i);
  if (m) return Math.min(GROUP_COUNT[m[1].toLowerCase()] ?? Number(m[1]), SCORECARD_GROUPS);
  return /\b(?:top|largest|biggest|main)\s+(?:product\s+)?(?:groups|categories)\b/i.test(t) ? SCORECARD_GROUPS : 0;
}

export interface AccountComparison {
  accounts: AccountScorecard[];
  covers: string | null;
  asOf: string;
  partial: boolean;
}

export const SCORECARD_MAX = 3;

export const SCORECARD_ROWS: readonly { key: string; label: string }[] = [
  { key: 'sales_this_year', label: 'Sales in the last 12 months' },
  { key: 'sales_previous_year', label: 'Sales the 12 months before' },
  { key: 'yoy_sales_change', label: 'Change in sales' },
  { key: 'yoy_sales_change_pct', label: 'Change in sales in percent' },
  { key: 'gross_margin_pct', label: 'Gross margin in the last 12 months' },
  { key: 'previous_gross_margin_pct', label: 'Gross margin the 12 months before' },
  { key: 'total_orders', label: 'Orders in the last 12 months' },
  { key: 'previous_total_orders', label: 'Orders the 12 months before' },
  { key: 'average_order_value', label: 'Average order value in the last 12 months' },
  { key: 'previous_average_order_value', label: 'Average order value the 12 months before' },
  { key: 'product_groups_purchased', label: 'Product groups bought' },
];

export const SCORECARD_TWO_YEAR_ROWS: readonly { key: string; label: string }[] = [
  { key: 'two_year_sales', label: 'Sales over the 24 months' },
  { key: 'two_year_gross_margin_pct', label: 'Gross margin over the 24 months' },
  { key: 'two_year_orders', label: 'Orders over the 24 months' },
  { key: 'two_year_average_order_value', label: 'Average order value over the 24 months' },
];

const COMPARE = /\bcompar\w*\b|\bversus\b|\bvs\.?(?=\s)|\bside by side\b|\bagainst each other\b/i;

export function asksToCompare(text: string): boolean {
  return COMPARE.test(String(text ?? ''));
}

const MEASURES: readonly RegExp[] = [
  /\b(?:current|prior|previous|this year'?s?|last year'?s?)\b[^.?]*\bsales\b|\bsales\s+(?:growth|n\s+trends?|and\s+trends?)\b|\bsales\b[^.?]*\b(?:current|prior|previous)\b/i,
  /\b(?:dollar|percent(?:age)?)\s+change\b|\bchange\s+in\s+(?:dollars|percent)\b|\bgrowth\s+(?:percentage|in\s+percent)\b|\btrends?\b/i,
  /\bmarg[aei]?ns?\b|\bgp\b|\bgross profit\b/i,
  /\border\s+(?:frequency|counts?)\b|\bhow\s+often\b|\bnumber\s+of\s+orders\b/i,
  /\baverage\s+order\s+(?:value|size)\b|\baov\b/i,
  /\b(?:top|largest|biggest|main)\s+(?:(?:two|three|five|\d)\s+)?(?:product\s+)?(?:groups?|categor(?:y|ies))\b|\bproduct\s+diversity\b|\bhow\s+many\s+(?:product\s+)?groups\b/i,
];

// the sixth of the measures above
export function asksForTopGroup(text: string): boolean {
  return (MEASURES[5] as RegExp).test(String(text ?? ''));
}

export function measuresAsked(text: string): number {
  const t = String(text ?? '');
  return MEASURES.filter((m) => m.test(t)).length;
}

export function asksForScorecard(text: string): boolean {
  return measuresAsked(text) >= 3;
}

const PICK =
  /\bpick\b|\bchoose\b|\bhighest[\s-]priority\b|\bprioriti[sz]e\b|\bwhich\s+(?:one|account)\s+(?:should|to|would|deserves)\b|\bmost\s+(?:worth|deserving)\b/i;

export function asksForPick(text: string): boolean {
  return PICK.test(String(text ?? ''));
}

const ACTION =
  /\b(?:recommend\w*|suggest\w*)\b[^.?]*\baction\b|\bnext\s+(?:action|step)\b|\bone\s+(?:(?:recommended|specific|clear|concrete)\s+)?action\b|\bwhat\s+should\s+i\s+do\b/i;

export function asksForAction(text: string): boolean {
  return ACTION.test(String(text ?? ''));
}

export function asksForOpportunity(text: string): boolean {
  return /\b(?:biggest|largest|top|best|main)\s+opportunit/i.test(String(text ?? ''));
}

export function asksWhyEach(text: string): boolean {
  return /\bwhy\b[^.?]*\b(?:attention|matters?|stands? out|deserves?|important)\b|\bdeserves?\s+attention\b/i.test(String(text ?? ''));
}

const MEASURE_WORDS = new Set([
  'sales',
  'n',
  'and',
  'trends',
  'trend',
  'growth',
  'margin',
  'margins',
  'orders',
  'figures',
  'numbers',
  'performance',
  'revenue',
  'on',
  'for',
  'by',
  'across',
  'in',
  'terms',
  'of',
  'please',
  'their',
  'the',
  'again',
  'customers',
  'accounts',
]);

export function comparedNames(text: string): string[] {
  const t = String(text ?? '');
  const at = t.search(/\bcompar\w*\b/i);
  // "compared to last year" opens on its connector, which the split below only sees between two names
  const from =
    at >= 0
      ? t
          .slice(at)
          .replace(/^\S+\s*/, '')
          .replace(/^(?:to|with|against)\s+/i, '')
      : t;
  const anchored = afterAnchor(from, /\b(?:between|of)\s+/gi);
  const named = anchored !== null && (anchored.before === '' || NOT_A_NAME.test(anchored.before)) ? anchored.rest : from;
  const head = named.split(/[.?!](?:\s|$)/)[0].split(/\s+(?:across|on|by|in terms of|for|over|using|with respect to)\s+/i)[0];
  const spoken = head.replace(/\s+slash\s+/gi, '/');
  const parts = spoken
    .split(/\s*,\s*(?:and\s+)?|\s+(?:and|to|with|vs\.?|versus|against)\s+/i)
    .map((p) => p.trim())
    .filter(Boolean);
  const last = parts.length - 1;
  if (last >= 0) {
    const words = parts[last].split(/\s+/);
    while (words.length > 1 && MEASURE_WORDS.has(words[words.length - 1].toLowerCase())) words.pop();
    parts[last] = words.join(' ');
  }
  return parts.filter((p) => !MEASURE_WORDS.has(p.toLowerCase()) && !NOT_A_NAME.test(p)).slice(0, SCORECARD_MAX + 1);
}

// "compare current versus prior sales" compares two years of one account, and read as names it finds an account called CURRENT
const NOT_A_NAME =
  /^(?:the\s+)?(?:current|prior|previous|this|last|next|sales|margin|gross|orders?|order|average|top|product|dollar|percent\w*|growth|\d)/i;

const JOINED = /\s(?:and|&|or|vs\.?|versus)\s/i;

// the last anchor before the first word joining two names, so "the last month sales of acme and baxter" starts at acme
function afterAnchor(text: string, anchor: RegExp): { before: string; rest: string } | null {
  const join = text.search(JOINED);
  if (join < 0) return null;
  let at = -1;
  let end = -1;
  for (const m of text.matchAll(anchor)) {
    if ((m.index ?? 0) >= join) break;
    at = m.index ?? 0;
    end = at + m[0].length;
  }
  return at < 0 ? null : { before: text.slice(0, at).trim(), rest: text.slice(end) };
}

const NAMES_END =
  /\s*[?!;]|\.(?:\s|$)|\s+(?:had|has|have|was|were|is|are|did|does|do|grew|dropped|fell|rose|in|over|across|during|since|from|by|for|with|the last|last|this|customers?|accounts?)\b/i;

// "for acme and how are they doing" joins a name to a second question, not to a second name
const NOT_A_NAME_START =
  /^(?:how|what|which|who|why|when|where|is|are|do|does|did|can|could|should|would|will|their|them|they|it|its|his|her|our|my|your|any|all|each|every|some|more|other|also|then|so|tell|give|show|list)\b/i;

// two or more accounts named in one question without a compare word, "last month sales for acme supply and baxter inc customers"
export function namesBetween(text: string): string[] {
  const anchored = afterAnchor(String(text ?? ''), /\b(?:between|of|for|about)\s+/gi);
  if (!anchored) return [];
  const parts: string[] = [];
  for (const p of anchored.rest.split(/\s*,\s*(?:and\s+)?|\s+(?:and|&|or|vs\.?|versus)\s+/i)) {
    const first = /^\S+/.exec(p)?.[0] ?? '';
    const cut = p.slice(first.length).search(NAMES_END);
    const words = (cut < 0 ? p : p.slice(0, first.length + cut)).trim().split(/\s+/);
    while (words.length > 1 && MEASURE_WORDS.has(words[words.length - 1].toLowerCase())) words.pop();
    const name = words.join(' ');
    if (!name || MEASURE_WORDS.has(name.toLowerCase()) || NOT_A_NAME.test(name) || NOT_A_NAME_START.test(name)) break;
    parts.push(name);
    // the names end where the rest of the question starts, so nothing after it is read as a third
    if (cut >= 0) break;
  }
  return parts.length >= 2 ? parts.slice(0, SCORECARD_MAX) : [];
}

// "both", "those 2 customers", "each of them": the accounts last answered, not named again
const BOTH =
  /\b(?:those|these|the|both)\s+(?:two|2)\b|\bboth\s+(?:of\s+)?(?:them|those|these|customers|accounts|the\s+(?:customers|accounts))\b|\bboth\s*[?.!]*\s*$|\beach of them\b/i;

export function asksAboutBoth(text: string): boolean {
  return BOTH.test(String(text ?? ''));
}

export function pointsAtAccountInPlay(name: string): boolean {
  return /^(?:them|they|this (?:one|account|customer)|that (?:one|account|customer)|it)$/i.test(String(name ?? '').trim());
}

export function asksForTable(text: string): boolean {
  return /\btable\b|\btabular\b|\bcolumns?\b/i.test(String(text ?? ''));
}

export const COMPARISON_PICK_BRIEF = [
  'You help a distributor sales rep choose which ONE of the accounts supplied to put first, from the figures supplied and nothing else.',
  "Answer the rep's question. Where it asks for the highest priority, weigh where there is most to protect or win: a large account falling, a margin slipping, orders thinning.",
  'Name the account exactly as it is written in the facts.',
  'Give the reason in one or two short sentences in plain words, naming the measures it rests on (sales falling, margin lower, fewer orders), but use no figures at all: no amounts, percentages, counts or dates, since the figures are shown beside what you write.',
  'Never claim to know why an account bought, stopped or changed anything, or who else they buy from.',
  'Never use a long dash of any kind. The only dash allowed is the plain hyphen.',
  'Return strict JSON: { "account": string, "why": string }.',
].join('\n');

export interface ComparisonPick {
  account: string;
  why: string;
}
