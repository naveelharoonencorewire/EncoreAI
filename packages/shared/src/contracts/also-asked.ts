import type { IntentName } from '../intents';
import type { ItemView, ProductGroupFilter } from './metrics';
import type { RevenueFocus } from './revenue';
import type { GroupView, PeriodWindow } from './group-performance';
import type { PortfolioView } from './portfolio';
import { editDistance } from './heard-names';

// an intent is not enough on its own, "key items" and "have any fallen away" are both item_facts and need different views
export interface FollowUp {
  intent: IntentName;
  itemView?: ItemView;
  focus?: RevenueFocus;
  groupView?: GroupView;
  periodWindow?: PeriodWindow;
  // the half asking what they buy nothing in, which opens as every group they buy if the follow-up carries no filter
  groupFilter?: ProductGroupFilter;
  portfolioView?: PortfolioView;
}

export const INTENT_TOPICS: Readonly<Partial<Record<IntentName, string>>> = {
  customer_briefing: 'what to talk to them about',
  revenue: 'where the revenue opportunities are',
  revenue_facts: 'their headline figures',
  operations: 'how their orders are running',
  pricing: 'how their margin is moving',
  trending: 'which way they are trending',
  trend_facts: 'how they compare with last year',
  item_facts: 'their top items',
  product_groups: 'which product groups they buy',
  group_performance: 'how each product group is doing',
  price_method: 'how much sits on an agreement price',
  period_sales: 'how a shorter period looks',
  pricing_risk: 'where the price is short',
  frequent_items: 'what they order most often',
  opportunity_total: 'what the opportunities add up to',
  portfolio: 'how your accounts compare',
  order_history: 'their order history',
  returns_facts: 'their returns',
  monthly: 'the monthly picture',
  inventory: 'stock',
  research: 'what I can find published about them',
  recommendation: 'what to lead with',
  visit_brief: 'a brief for the visit',
  money_case: 'the payback on their job',
  against_incumbent: 'how to position against the maker they are on',
  industry_knowledge: 'what is generally known about that kind of business',
};

export function topicFor(intent: IntentName): string | null {
  return INTENT_TOPICS[intent] ?? null;
}

export function describeFollowUp(f: FollowUp): string | null {
  if (f.intent === 'item_facts' && f.itemView === 'lapsed') return 'what they have stopped buying';
  if (f.intent === 'group_performance' && f.groupView === 'concentration') return 'how concentrated their spend is';
  if (f.intent === 'revenue_facts' && f.focus === 'margin') return 'their margin';
  if (f.intent === 'revenue_facts' && f.focus === 'orders') return 'their order figures';
  if (f.intent === 'product_groups' && f.groupFilter === 'gap') return 'which product lines they buy nothing in';
  return topicFor(f.intent);
}

export function sameFollowUp(a: FollowUp, b: FollowUp): boolean {
  return (
    a.intent === b.intent &&
    a.itemView === b.itemView &&
    a.focus === b.focus &&
    a.groupView === b.groupView &&
    a.periodWindow === b.periodWindow &&
    a.groupFilter === b.groupFilter &&
    a.portfolioView === b.portfolioView
  );
}

function coveredBy(main: FollowUp, ask: FollowUp): boolean {
  if (main.intent === 'item_facts' && main.itemView === 'lapsed' && ask.intent === 'order_history') return true;
  if (main.intent === 'group_performance' && main.groupView === 'drift' && ask.intent === 'group_performance') {
    return ask.groupView === undefined || ask.groupView === 'growth' || ask.groupView === 'decline' || ask.groupView === 'drift';
  }
  if ((main.intent === 'pricing' || main.intent === 'pricing_risk') && ask.intent === 'revenue_facts' && ask.focus === 'margin')
    return true;
  return false;
}

const CALL_PREP_COVERS: ReadonlySet<IntentName> = new Set<IntentName>([
  'customer_briefing',
  'recommendation',
  'revenue',
  'revenue_facts',
  'operations',
  'pricing',
  'pricing_risk',
  'trending',
  'trend_facts',
  'product_groups',
  'group_performance',
  'opportunity_total',
]);

export function notInCallPrep(asks: readonly FollowUp[]): FollowUp[] {
  return asks.filter((a) => !CALL_PREP_COVERS.has(a.intent));
}

// every repeat out, judged after any rewrite of the parts, since two different parts rewritten to the gaps would be offered as one thing twice
export function withoutRepeats(asks: readonly FollowUp[], main: FollowUp): FollowUp[] {
  const out: FollowUp[] = [];
  for (const ask of asks) {
    if (sameFollowUp(ask, main) || coveredBy(main, ask)) continue;
    if (out.some((o) => sameFollowUp(o, ask) || (describeFollowUp(o) !== null && describeFollowUp(o) === describeFollowUp(ask)))) continue;
    out.push(ask);
  }
  return out;
}

export function alsoAskedLine(items: readonly FollowUp[]): string | null {
  const topics = items.map(describeFollowUp).filter((t): t is string => Boolean(t));
  if (topics.length === 0) return null;
  const list = topics.length === 1 ? topics[0] : `${topics.slice(0, -1).join(', ')} and ${topics[topics.length - 1]}`;
  return `You also asked about ${list}. Say the word and I'll pull that up next.`;
}

// what a bare account name is offered, each one a whisper category that exists, so a pick is answered without asking the model again
export const ACCOUNT_OPTIONS: ReadonlyArray<{ label: string; ask: FollowUp; said: RegExp }> = [
  { label: 'Briefing', ask: { intent: 'customer_briefing' }, said: /^(?:the\s+)?(?:briefing|brief(?:\s+me)?)$/ },
  {
    label: 'Revenue opportunities',
    ask: { intent: 'revenue' },
    said: /^(?:the\s+)?(?:revenue(?:\s+opportunit(?:y|ies))?|opportunit(?:y|ies))$/,
  },
  {
    label: 'Operational concerns',
    ask: { intent: 'operations' },
    said: /^(?:the\s+)?(?:operational(?:\s+concerns?)?|operations|concerns?)$/,
  },
  { label: 'Pricing', ask: { intent: 'pricing' }, said: /^(?:the\s+)?(?:pricing|prices?)$/ },
  { label: 'Trends', ask: { intent: 'trending' }, said: /^(?:the\s+)?(?:trends?|trending)$/ },
];

export function accountOptionIn(text: string): FollowUp | null {
  const said = String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return ACCOUNT_OPTIONS.find((o) => o.said.test(said))?.ask ?? null;
}

const ASKS_SOMETHING =
  /\b(?:what|which|how|why|when|who|whose|show|tell|give|list|compare|research|sales|revenue|margin|orders?|returns?|opportunit\w*|brief\w*|price|pricing|trend\w*|items?|buy\w*|sell\w*|call\w*|visit\w*|meet\w*|news|plan\w*|last|year|month|week|look\w*|check\w*|pull\w*|see|open|about|go|going)\b/i;

const plainWords = (s: string): string[] =>
  String(s ?? '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/['’]s\b/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

// a name on its own asks nothing yet, so what the rep wants about it is asked, with no briefing guessed
export function onlyAName(text: string, names: readonly (string | null | undefined)[] = []): boolean {
  const words = String(text ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0 || words.length > 5 || ASKS_SOMETHING.test(text)) return false;
  const own = names.flatMap((n) => plainWords(n ?? ''));
  if (own.length === 0) return true;
  // any word left over once the account's own name is taken out asked something, though no pattern knows it, as a misspelt brief
  return plainWords(text).every((w) => own.some((o) => o === w || (w.length > 3 && editDistance(o, w) <= 1)));
}

// what the rep says to accept the offer, kept narrow so a new question is never mistaken for a yes
const ACCEPTANCE =
  /^\s*(y|yes|yeah|yep|yup|ya|yah|yea|yes,? please|yes,? i would|go on|please do|do it|ok|okay|sure|go ahead|correct|that'?s right|that'?s it|that'?s the one|that one|the other one|that too|and that)\b[\s.!]*$/i;

export function acceptsFollowUp(text: string): boolean {
  return ACCEPTANCE.test(text);
}
