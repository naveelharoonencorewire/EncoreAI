import type { IntentName } from '../intents';
import { describeFollowUp, sameFollowUp } from './also-asked';
import { possessive } from './house-style';
import type { FollowUp } from './also-asked';

interface Way {
  // a whole question so it routes as one asked fresh
  ask: (account: string) => string;
  said: string;
  // the same view as a follow-up, so going deeper runs it without asking the model
  view: FollowUp;
  pricing?: boolean;
}

const GROWTH: Way = {
  ask: (a) => `Which of ${possessive(a)} product groups drove their growth and which declined?`,
  said: 'which of their product groups grew and which fell',
  view: { intent: 'group_performance', groupView: 'drift' },
};
const STOPPED: Way = {
  ask: (a) => `What has ${a} stopped buying recently?`,
  said: "what they've stopped buying",
  view: { intent: 'item_facts', itemView: 'lapsed' },
};
const MISSING: Way = {
  ask: (a) => `Which product lines does ${a} buy nothing in?`,
  said: 'the product lines they buy nothing in',
  view: { intent: 'product_groups', groupFilter: 'gap' },
};
const TOP_ITEMS: Way = {
  ask: (a) => `What are ${possessive(a)} top items?`,
  said: 'their top items',
  view: { intent: 'item_facts', itemView: 'top' },
};
const LEAD: Way = { ask: (a) => `What should I lead with at ${a}?`, said: 'what to lead with', view: { intent: 'recommendation' } };
const MARGIN: Way = {
  ask: (a) => `Where is ${possessive(a)} margin being squeezed?`,
  said: 'where their margin is being squeezed',
  view: { intent: 'group_performance', groupView: 'margin_low' },
  pricing: true,
};
const PRICED_LOW: Way = {
  ask: (a) => `Where am I priced too low with ${a}?`,
  said: "where you're priced too low",
  view: { intent: 'pricing_risk' },
  pricing: true,
};

const NEXT: Partial<Record<IntentName, Way[]>> = {
  customer_briefing: [GROWTH, STOPPED, MARGIN, LEAD],
  opportunity_total: [MISSING, STOPPED, LEAD],
  revenue: [GROWTH, STOPPED, MARGIN, TOP_ITEMS],
  revenue_facts: [GROWTH, STOPPED, MARGIN, TOP_ITEMS],
  period_sales: [GROWTH, STOPPED, TOP_ITEMS],
  monthly: [GROWTH, STOPPED, TOP_ITEMS],
  trending: [GROWTH, STOPPED, MARGIN, TOP_ITEMS],
  trend_facts: [GROWTH, STOPPED, MARGIN, TOP_ITEMS],
  product_groups: [STOPPED, MISSING, TOP_ITEMS],
  group_performance: [STOPPED, MISSING, TOP_ITEMS],
  item_facts: [GROWTH, MISSING, LEAD],
  frequent_items: [GROWTH, STOPPED, LEAD],
  order_history: [GROWTH, STOPPED, TOP_ITEMS],
  returns_facts: [GROWTH, STOPPED, TOP_ITEMS],
  pricing: [PRICED_LOW, GROWTH, STOPPED],
  pricing_risk: [MARGIN, GROWTH, STOPPED],
  price_method: [PRICED_LOW, MARGIN, GROWTH],
  operations: [GROWTH, STOPPED, LEAD],
  recommendation: [MISSING, STOPPED, TOP_ITEMS],
  // the brief already holds what grew and fell, what stopped and what they don't buy
  visit_brief: [LEAD, TOP_ITEMS, MARGIN],
  money_case: [LEAD, MISSING, STOPPED],
  against_incumbent: [LEAD, MISSING, TOP_ITEMS],
};

// reached only by going deeper, each another of the account's own reads
const TREND: Way = {
  ask: (a) => `How does ${a} compare with last year?`,
  said: 'how they compare with last year',
  view: { intent: 'trend_facts' },
};
const FREQUENT: Way = {
  ask: (a) => `What does ${a} order most often?`,
  said: 'what they order most often',
  view: { intent: 'frequent_items' },
};
const RETURNS: Way = { ask: (a) => `What has ${a} returned?`, said: 'their returns', view: { intent: 'returns_facts' } };
const OPPORTUNITIES: Way = {
  ask: (a) => `What do ${possessive(a)} opportunities add up to?`,
  said: 'what their opportunities add up to',
  view: { intent: 'opportunity_total' },
};

// after the ways that follow from the last answer, every other way the account can be read
const EVERY_WAY: readonly Way[] = [GROWTH, STOPPED, MISSING, TOP_ITEMS, MARGIN, PRICED_LOW, LEAD, TREND, FREQUENT, RETURNS, OPPORTUNITIES];

export interface DeeperView {
  view: FollowUp;
  said: string;
  ask: string;
}

// what the account has not been answered with yet, nearest to the last answer first, or null where going deeper has no meaning
export function deeperViews(
  lastIntent: IntentName | null,
  account: string | null,
  canSeePricing: boolean,
  read: (view: FollowUp) => boolean,
): DeeperView[] | null {
  if (!account || !lastIntent || !NEXT[lastIntent]) return null;
  const near = (NEXT[lastIntent] ?? []).filter((w) => w !== LEAD);
  return [...new Set([...near, ...EVERY_WAY])]
    .filter((w) => (canSeePricing || !w.pricing) && !read(w.view))
    .map((w) => ({ view: w.view, said: w.said, ask: w.ask(account) }));
}

// what going deeper left unread, offered as Nudge's own suggestion since the rep never asked for these by name
export function deeperOfferLine(views: readonly FollowUp[]): string | null {
  const topics = views
    .map((v) => EVERY_WAY.find((w) => sameFollowUp(w.view, v))?.said ?? describeFollowUp(v))
    .filter((t): t is string => Boolean(t));
  if (topics.length === 0) return null;
  const list = topics.length === 1 ? topics[0] : `${topics.slice(0, -1).join(', ')} or ${topics[topics.length - 1]}`;
  return `I can also go into ${list}. Say yes and I'll pull that up.`;
}

const BOOK = {
  options: ['Who should I call first?', 'Which accounts have stopped buying?', 'Which of my accounts are growing fastest?'],
  said: ['who to call first', 'which accounts have stopped buying', 'which are growing fastest'],
};

const DETAIL = {
  options: ['Where did that come from?', 'What do I do about it?'],
  said: ['where that came from', 'what to do about it'],
};

const OFFERED = 3;

export interface WaysIn {
  question: string;
  options: string[];
}

export function waysIn(lastIntent: IntentName | null, account: string | null, canSeePricing: boolean, hasDetail: boolean): WaysIn | null {
  if (account && lastIntent) {
    const ways = (NEXT[lastIntent] ?? []).filter((w) => canSeePricing || !w.pricing).slice(0, OFFERED);
    if (ways.length >= 2)
      return offer(
        ways.map((w) => w.said),
        ways.map((w) => w.ask(account)),
      );
  }
  if (lastIntent === 'portfolio') return offer(BOOK.said, BOOK.options);
  if (hasDetail) return offer(DETAIL.said, DETAIL.options);
  return null;
}

function offer(said: string[], options: string[]): WaysIn {
  const list = said.length > 1 ? `${said.slice(0, -1).join(', ')} or ${said[said.length - 1]}` : said[0];
  return { question: `I can go into ${list}. Which would help?`, options };
}
