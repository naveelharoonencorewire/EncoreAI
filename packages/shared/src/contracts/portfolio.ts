import type { MetricFact } from './metrics';
import { longDay } from './calendar-month';
import type { WhisperCategory } from '../intents';

export const PORTFOLIO_VIEWS = [
  'declines',
  'opportunity',
  'type_mix',
  'group_leaders',
  'group_items',
  'assignments',
  'largest',
  'largest_gp',
  'smallest',
  'top_items',
  'stopped',
  'returns',
  'margin_down',
  'group_gap',
  'orders_up_sales_down',
  'one_order',
  'group_stopped',
  'call_first',
  'open_quotes',
  'sales_between',
  'growth',
  'group_opportunity',
  'week_plan',
] as const;
export type PortfolioView = (typeof PORTFOLIO_VIEWS)[number];

// views the spoken tool can't carry the arguments for, or that read the rep's own words, are never offered to it
export const SPOKEN_PORTFOLIO_VIEWS = PORTFOLIO_VIEWS.filter(
  (v) =>
    v !== 'group_gap' &&
    v !== 'group_stopped' &&
    v !== 'call_first' &&
    v !== 'open_quotes' &&
    v !== 'sales_between' &&
    v !== 'growth' &&
    v !== 'group_opportunity' &&
    v !== 'week_plan' &&
    v !== 'largest_gp',
);

export function isPortfolioView(value: string): value is PortfolioView {
  return (PORTFOLIO_VIEWS as readonly string[]).includes(value);
}

// what one row of each view actually is, since counting product rows against the book size reads out "the first 5 of 30 accounts" about five products
export const PORTFOLIO_ROW_NOUN: Readonly<Record<PortfolioView, string>> = {
  declines: 'accounts',
  opportunity: 'accounts',
  type_mix: 'customer types',
  group_leaders: 'accounts',
  group_items: 'products',
  assignments: 'accounts',
  largest: 'accounts',
  largest_gp: 'accounts',
  smallest: 'accounts',
  top_items: 'products',
  stopped: 'accounts',
  returns: 'accounts',
  margin_down: 'accounts',
  group_gap: 'accounts',
  orders_up_sales_down: 'accounts',
  one_order: 'accounts',
  group_stopped: 'accounts',
  call_first: 'accounts',
  open_quotes: 'quotes',
  sales_between: 'accounts',
  growth: 'accounts',
  group_opportunity: 'accounts',
  week_plan: 'whispers',
};

export function portfolioRowsAreAccounts(view: PortfolioView): boolean {
  return PORTFOLIO_ROW_NOUN[view] === 'accounts';
}

export interface PortfolioEntry {
  name: string;
  accountNumber?: string | null;
  // their internal id where the read carried it, so the number beside a name shared by several accounts is this account's
  custId?: number | null;
  facts: MetricFact[];
  // held apart from the facts because a rank is not a figure the rep is quoted
  rank: number;
  // their own code on an item row, since the name shown may already be the maker and part number and voice says the maker without either
  itemCode?: string;
}

export interface PortfolioGroup {
  name: string;
  accounts: number;
}

export interface PortfolioResult {
  view: PortfolioView;
  entries: PortfolioEntry[];
  group?: PortfolioGroup | null;
  without?: PortfolioGroup | null;
  covers?: string | null;
  // whether their data holds any open quotes for these accounts, since only a distributor that sends the feed has them
  quotesHeld?: boolean;
  matched?: number | null;
  window?: string | null;
  span?: string | null;
  amounts?: string | null;
  customerType?: string | null;
  // the rep's own word for the group an opportunity list was read for, since one word can cover a code and a dozen group names
  groupSaid?: string | null;
  // every group a word's largest buyers were summed across, and the panelboard groups it reached and left out
  groupsRead?: string[] | null;
  groupsLeftOut?: string[] | null;
  // the goal a plan for the week was read for, one kind of whisper or everything
  planGoal?: string | null;
  // a list worked out of a view, its share or contribution beside each account, says what it is in place of the view's own title
  title?: string | null;
  // the book totals and counts a worked-out list is measured against, held so a lead line quoting them is traced
  bookFacts?: MetricFact[] | null;
  accountsConsidered: number;
  accountsWithoutData: number;
  // every account assigned to them, which can exceed the accounts carrying figures, so a count answers with both
  assigned?: number | null;
  startAt: number;
  nextStartAt: number | null;
  asOf: string;
  partial: boolean;
}

const BOOK_WORDS = /\b(accounts?|customers?|clients?|book|portfolio|territory|everyone|everybody)\b/i;

const AMBIGUOUS_VIEWS: readonly PortfolioView[] = ['declines', 'opportunity'];

// a rep talking about one account who asks where sales are down means that account, not the whole book
export function scopedToBook(text: string, view: PortfolioView): boolean {
  if (!AMBIGUOUS_VIEWS.includes(view)) return true;
  return BOOK_WORDS.test(text);
}

// "give me a list of customer" reads to the model as a list ABOUT one customer and comes back as a question
const A_LIST_OF_ACCOUNTS =
  /\b(list|lists)\b[\s\w]{0,12}?\b(customers?|accounts?)\s*$|\b(customers?|accounts?)\s+list\s*$|^\s*who are my (customers|accounts)\s*\??\s*$/i;

const NARROWS_IT = /\b(orders?|items?|invoices?|products?|groups?|sales)\b/i;

// a proper noun after in, for or of names what they want it narrowed to, and this one is deliberately case SENSITIVE
const NAMES_SOMETHING = /\b(?:in|for|at|about|of)\s+[A-Z][\w&.-]*/;

export function asksForTheBook(text: string): boolean {
  const t = String(text ?? '').trim();
  if (!A_LIST_OF_ACCOUNTS.test(t)) return false;
  return !NARROWS_IT.test(t) && !NAMES_SOMETHING.test(t);
}

function companyKey(name: string): string {
  return String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\b(inc|llc|ltd|co|corp|corporation|company)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// a rep naming their employer reads as an account and keeps a question about Nudge off the FAQ
export function withoutTheDistributor(text: string, distributor: string | null | undefined): string {
  const name = String(distributor ?? '').trim();
  if (!name) return text;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return String(text ?? '')
    .replace(new RegExp(`\\b${escaped}(?:'s)?\\b`, 'gi'), ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// the whole name and nothing looser, since their own customer list carries lookalikes of it
export function namesTheDistributor(named: string | null | undefined, distributor: string | null | undefined): boolean {
  const a = companyKey(named ?? '');
  return a.length > 0 && a === companyKey(distributor ?? '');
}

export function ownCompanyAnswer(distributor: string, pastTheData: { year: number; asOf: string } | null): string {
  const year = pastTheData ? `Their figures run to ${pastTheData.asOf}, so there's nothing for ${pastTheData.year}. ` : '';
  return `${year}${distributor} is your own company, and I answer about your accounts rather than the company as a whole. Across your book I can rank your largest accounts, the ones falling most, the ones with the most opportunity behind them, and your largest in a product group.`;
}

const PICKS_AMONG_ACCOUNTS =
  /\b(?:which|what)\s+(?:of\s+my\s+|one\s+of\s+my\s+)?(?:accounts?|customers?|clients?)\b|\bwho(?:'s|\s+is|\s+are)?\s+(?:buying|buys|bought)\b/i;

export function picksAmongAccounts(text: string): boolean {
  return PICKS_AMONG_ACCOUNTS.test(String(text ?? ''));
}

// their monthly channels say which lines moved and how, over a trailing window, unlike the calendar month the figures above it sum
export const MONTHLY_FEED_TITLE = 'What the monthly feed flagged, over the 30 or 31 days to the end of their data';

export const MONTHLY_FEED_N = 3;

export const MONTHLY_FEED_SPOKEN_N = 1;

// spelled out so no digit appears that the validator cannot trace
export const PORTFOLIO_TITLE: Record<PortfolioView, string> = {
  declines: 'accounts falling the most year on year',
  opportunity: 'accounts with the most opportunity behind them',
  type_mix: 'the customer types across your accounts',
  group_leaders: 'your largest accounts in this product group',
  group_items: 'the most popular items in this product group',
  assignments: 'the accounts you are assigned',
  largest: 'your largest accounts by sales',
  largest_gp: 'your largest accounts by gross profit in the last 12 months',
  smallest: 'your smallest accounts by sales in the last 12 months, among those that bought in that time',
  top_items: 'the largest products across your accounts',
  stopped: 'accounts with no sales in the last 12 months',
  returns: 'accounts with the largest returns in the last 12 months',
  margin_down: 'accounts selling more at a lower margin',
  group_gap: 'your accounts buying one group and nothing in another',
  orders_up_sales_down: 'accounts selling less on more orders',
  one_order: 'accounts with exactly one order in the last 24 months',
  group_stopped: 'accounts that stopped buying a product group they bought regularly',
  call_first: 'the accounts to call first',
  open_quotes: 'open quotes across your accounts',
  sales_between: 'accounts with sales in that range',
  growth: 'accounts growing the most year on year',
  group_opportunity: 'the largest opportunities in this product group, by gross profit',
  week_plan: 'your plan for the week, the largest whispers across your accounts',
};

const GROWING_MOST =
  /\b(?:grow\w*|growth)\b[^?]*\b(?:fastest|most|quickest|biggest|strongest)\b|\b(?:fastest|quickest)[\s-]+growing\b|\bgrowing\s+the\s+most\b/i;

export function asksWhoIsGrowing(text: string): boolean {
  return GROWING_MOST.test(String(text ?? ''));
}

const BY_TYPE = /\b(?:by|per|for each|each|across)\s+(?:customer\s+)?(?:segments?|types?|verticals?)\b/i;

export function asksByCustomerType(text: string): boolean {
  return BY_TYPE.test(String(text ?? ''));
}

export function customerTypeIn(text: string, types: readonly string[]): string | null {
  const t = String(text ?? '').toLowerCase();
  const key = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();
  const found = types
    .filter((type) => key(type).length > 2)
    .sort((a, b) => b.length - a.length)
    .find((type) =>
      new RegExp(
        `\\b${key(type)
          .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
          .replace(/ /g, '\\s+')}s?\\b`,
        'i',
      ).test(t),
    );
  return found ?? null;
}

const RETURNS = /\b(?:returns?|returned|negative\s+sales|credits?)\b/i;

const GREW = /\b(?:improv\w*|grew|grow\w*|increas\w*|rose|up)\b/i;
const MARGIN_FELL =
  /\b(?:marg[aei]?ns?|gp|gross profit|profitab\w*)\b[^.?]*\b(?:wors\w*|down|declin\w*|fell|fall\w*|dropp?\w*|lower|shr[ai]nk\w*)\b|\b(?:wors\w*|lower|declin\w*|dropp?\w*|fall\w*)\s+(?:gross\s+)?(?:marg[aei]?ns?|gp|profit\w*)\b/i;

export function asksGrowingAtLowerMargin(text: string): boolean {
  const t = String(text ?? '');
  return /\bsales\b/i.test(t) && GREW.test(t) && MARGIN_FELL.test(t) && PICKS_AMONG_ACCOUNTS.test(t);
}

const BUT_NOT =
  /\bbuy\w*\s+(.+?)\s+(?:but|and)\s+(?:not\s+(?:buying\s+|any\s+)?|nothing\s+(?:in\s+)?|(?:(?:do|does|did)\s*(?:n'?t|not)|never)\s+(?:buy|bought|purchase|order)\w*\s+(?:any\s+)?(?:in\s+)?)(.+?)\s*[?.!]*$/i;
const WHO_OR_WHICH = /\b(?:who\w*|which|what)\b|\b(?:customers?|accounts?|clients?)\b/i;

export function buyingButNot(text: string): { have: string; lacking: string } | null {
  const t = String(text ?? '').trim();
  const m = BUT_NOT.exec(t);
  if (!m || !WHO_OR_WHICH.test(t)) return null;
  const have = m[1].trim();
  const lacking = m[2].trim();
  // "but not much of it" is a quantity and not a group
  if (/^(?:much|many|enough|as much|a lot|any more)\b/i.test(lacking)) return null;
  return have && lacking ? { have, lacking } : null;
}

const TOP_ACCOUNTS =
  /\b(?:top|largest|biggest|(?:best|top|highest)[\s-]?selling)\s+(?:(?:\d+|three|five|ten|twenty)\s+)?(?:accounts?|customers?|custmers?|clients?)\b/i;

const MOST_SALES =
  /\b(?:which|what|wht|who)\b[^.?]*\bmost\s+(?:sale[sz]?|salez|revenue|business|spend|(?:gross\s+)?profit(?:able)?|gp)\b(?!\s+opportunit)/i;
const OF_AN_ACCOUNT = /\b(?:customers?|custmers?|accounts?|clients?|who)\b/i;

export function asksTopAccounts(text: string): boolean {
  const t = String(text ?? '');
  return TOP_ACCOUNTS.test(t) || (MOST_SALES.test(t) && OF_AN_ACCOUNT.test(t));
}

// the noun has to follow the word, so a lowest margin or the smallest items is never read as the bottom of the book
const SMALLEST_ACCOUNTS =
  /\b(?:smallest|lowest|bottom)(?:[\s-]+(?:selling|spending|buying))?\s+(?:(?:\d+|three|five|ten|twenty)\s+)?(?:accounts?|customers?|custmers?|clients?)\b/i;

const LEAST_SALES =
  /\b(?:accounts?|customers?|custmers?|clients?|who)\b[^.?]*\b(?:lowest|smallest|least)\s+(?:sale[sz]?|revenue|spend|business)\b/i;

export function asksSmallestAccounts(text: string): boolean {
  const t = String(text ?? '');
  return SMALLEST_ACCOUNTS.test(t) || LEAST_SALES.test(t);
}

// an opportunity measured in gross profit is its own view, so only a ranking by the profit earned is read here
const BY_PROFIT =
  /\b(?:by|in)\s+(?:gross\s+profit|gp|profit)\b(?!\s+opportunit)|\bmost\s+(?:gross\s+)?(?:profit(?:able)?|gp)\b(?!\s+opportunit)/i;

export function asksTopByProfit(text: string): boolean {
  const t = String(text ?? '');
  return asksTopAccounts(t) && BY_PROFIT.test(t);
}

export interface BookWindow {
  label: string;
  unit: 'days' | 'months' | 'month_to_date' | 'quarter_to_date' | 'year_to_date' | 'last_quarter';
  count: number;
}

const WINDOW_NUMBER: Record<string, number> = {
  a: 1,
  an: 1,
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
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  twenty: 20,
  thirty: 30,
};
const WINDOW_WORD =
  '\\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|twenty|thirty';
const COUNTED_SPAN = new RegExp(`\\b(?:last|las|past|previous|prior|trailing|recent)\\s+(${WINDOW_WORD})\\s+(day|week|month)[sz]?\\b`, 'i');
const SPAN_AFTER_A_WORD = new RegExp(`\\b(?:in|over|for|during|within)\\s+(?:the\\s+)?(${WINDOW_WORD})\\s+(day|week|month)[sz]?\\b`, 'i');
// a bare count of days or weeks, never months, since "12 month sales" is how a rep names the book itself
const BARE_SPAN = new RegExp(`\\b(${WINDOW_WORD})\\s+(day|week)[sz]\\b`, 'i');
// the ledger read behind a window goes back two years, and the order counts already read that far
const BOOK_WINDOW_MAX_DAYS = 730;

function countedWindow(n: number, unit: string): BookWindow | null {
  if (!Number.isInteger(n) || n < 1) return null;
  if (unit === 'month') {
    if (n === 12 || n > 24) return null;
    return { label: n === 1 ? 'the last full month' : `the last ${n} full months`, unit: 'months', count: n };
  }
  const days = unit === 'week' ? n * 7 : n;
  if (days === 365 || days > BOOK_WINDOW_MAX_DAYS) return null;
  const label = days === 1 ? 'the last day of their data' : unit === 'week' && n > 1 ? `the last ${n} weeks` : `the last ${days} days`;
  return { label, unit: 'days', count: days };
}

export function bookWindowFromText(text: string): BookWindow | null {
  const t = String(text ?? '');
  const m = COUNTED_SPAN.exec(t) ?? SPAN_AFTER_A_WORD.exec(t) ?? BARE_SPAN.exec(t);
  if (m) return countedWindow(WINDOW_NUMBER[m[1].toLowerCase()] ?? Number(m[1]), m[2].toLowerCase());
  if (/\b(?:yesterday|today|(?:last|past|previous)\s+day)\b/i.test(t)) return countedWindow(1, 'day');
  if (/\b(?:this|last|past|previous)\s+week\b/i.test(t)) return countedWindow(7, 'day');
  if (/\bfortnight\b/i.test(t)) return countedWindow(14, 'day');
  if (/\b(?:this\s+month|month\s+to\s+date|mtd)\b/i.test(t)) return { label: 'the month to date', unit: 'month_to_date', count: 0 };
  if (/\b(?:last|past|previous)\s+month\b/i.test(t)) return countedWindow(1, 'month');
  if (/\b(?:this\s+quarter|quarter\s+to\s+date|qtd)\b/i.test(t)) return { label: 'the quarter to date', unit: 'quarter_to_date', count: 0 };
  if (/\b(?:last|past|previous)\s+(?:quarter|qtr)\b/i.test(t)) return { label: 'the last full quarter', unit: 'last_quarter', count: 0 };
  if (/\b(?:year\s+to\s+date|ytd)\b/i.test(t)) return { label: 'the year to date', unit: 'year_to_date', count: 0 };
  return null;
}

export function bookWindowSpan(w: BookWindow, coverageDate: string | null | undefined): { from: string; to: string } | null {
  if (!coverageDate) return null;
  const end = new Date(`${coverageDate}T00:00:00Z`);
  if (Number.isNaN(end.getTime())) return null;
  const on = (y: number, m: number, d: number): string => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
  const y = end.getUTCFullYear();
  const m = end.getUTCMonth();
  // a month is only whole once their data reaches its last day, the same rule the named months follow
  const monthDone = new Date(Date.UTC(y, m + 1, 0)).getTime() === end.getTime();
  switch (w.unit) {
    case 'days':
      return { from: on(y, m, end.getUTCDate() - w.count + 1), to: coverageDate };
    case 'months': {
      const last = monthDone ? m : m - 1;
      return { from: on(y, last - w.count + 1, 1), to: on(y, last + 1, 0) };
    }
    case 'month_to_date':
      return { from: on(y, m, 1), to: coverageDate };
    case 'quarter_to_date':
      return { from: on(y, m - (m % 3), 1), to: coverageDate };
    case 'year_to_date':
      return { from: on(y, 0, 1), to: coverageDate };
    case 'last_quarter': {
      const last = monthDone && m % 3 === 2 ? m : m - (m % 3) - 1;
      return { from: on(y, last - 2, 1), to: on(y, last + 1, 0) };
    }
  }
}

function sayDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function bookWindowCovers(w: BookWindow, span: { from: string; to: string }, coverageDate: string): string {
  const days = span.from === span.to ? sayDay(span.to) : `${sayDay(span.from)} to ${sayDay(span.to)}`;
  return `${w.label}, ${days}, and their data runs to ${sayDay(coverageDate)}`;
}

// the two views read from the order counts, since the answer layer holds orders for one year only
export const ORDER_COUNT_VIEWS: readonly PortfolioView[] = ['orders_up_sales_down', 'one_order'];

const SALES_FELL =
  /\bsales\b[^.?]*\b(?:declin\w*|down|fell|fall\w*|dropp?\w*|lower|less|decreas\w*|shr[ai]nk\w*)\b|\b(?:buy\w*|spend\w*|sell\w*)\s+less\b|\bless\s+(?:sales|revenue|spend)\b|\b(?:declin\w*|falling|fallen|lower|decreas\w*|dropping|shrinking)\s+(?:sales|revenue)\b/i;
const ORDERS_ROSE =
  /\border(?:s|ing|\s+counts?)?\b[^.?]*\b(?:increas\w*|up|rose|grew|grow\w*|more|higher)\b|\bmore\s+orders\b|\b(?:increas\w*|rising|risen|higher|growing)\s+orders?(?:\s+counts?)?\b/i;

export function asksSalesDownOrdersUp(text: string): boolean {
  const t = String(text ?? '');
  return SALES_FELL.test(t) && ORDERS_ROSE.test(t) && /\b(?:accounts?|customers?|custmers?|clients?|which|who)\b/i.test(t);
}

const ONE_ORDER =
  /\b(?:exactly|only|just)\s+(?:one|1|a single)\s+order\b|\bone[\s-]off\s+(?:orders?|buyers?|customers?|accounts?)\b|\ba\s+single\s+order\b/i;

export function asksOneOrder(text: string): boolean {
  const t = String(text ?? '');
  return ONE_ORDER.test(t) && /\b(?:accounts?|customers?|custmers?|clients?|which|who|find)\b/i.test(t);
}

const THE_LARGEST_ACCOUNT =
  /\b(?:the|my|our)\s+(?:largest|biggest|top|(?:best|top|highest)[\s-]?selling)\s+(?:account|customer|custmer|client)\b(?!s)/i;

export function asksTheLargestAccount(text: string): boolean {
  return THE_LARGEST_ACCOUNT.test(String(text ?? '')) && !leavesOutTheLargest(text);
}

const LEAVE_OUT_WORD =
  /\b(?:remove|removing|drop|dropping|exclude|excluding|without|except|leave\s+out|leaving\s+out|take\s+out|taking\s+out|minus|other\s+than|apart\s+from|besides|ignore|ignoring|skip|not\s+counting)\b/i;

// "remove the largest customer from the list" asks for the rest of the list, never for the largest account
export function leavesOutTheLargest(text: string): boolean {
  const t = String(text ?? '');
  const m = THE_LARGEST_ACCOUNT.exec(t);
  return m !== null && LEAVE_OUT_WORD.test(t.slice(0, m.index));
}

// an account coming back to buy has a "return date" too, and read as returns it is answered with the goods sent back
export const BUYING_AGAIN =
  /\b(?:resumed|restarted|started\s+again|came\s+back\s+to|returned\s+to|re-?activated)\s+(?:purchasing|buying|ordering)\b|\b(?:started|began)\s+(?:purchasing|buying|ordering)\s+again\b|\bsince\s+returning\b|\b(?:returning|won[\s-]back|lapsed\s+and\s+returned)\s+(?:customers|buyers|accounts)\b/i;

export function asksBookReturns(text: string): boolean {
  const t = String(text ?? '');
  return RETURNS.test(t) && PICKS_AMONG_ACCOUNTS.test(t) && !BUYING_AGAIN.test(t);
}

const STOPPED =
  /\bstop(?:p?e?d|s)?\s+(?:buying|ordering|purchasing)\b|\b(?:zero|no|nothing in)\s+(?:sales|orders|purchases)\b|\b(?:haven'?t|hasn'?t|didn'?t|not)\s+(?:bought|buy|ordered|order|purchased|placed\s+(?:an?\s+|any\s+)?orders?)\b|\blapsed\b|\bgone\s+quiet\b/i;
const OF_ACCOUNTS = /\b(?:customers?|custmers?|accounts?|clients?)\b/i;

export function asksWhoStopped(text: string): boolean {
  const t = String(text ?? '');
  return STOPPED.test(t) && OF_ACCOUNTS.test(t);
}

const A_GROUP = /\b(?:product\s+groups?|categor(?:y|ies)|product\s+lines?)\b/i;

export function asksWhoStoppedAGroup(text: string): boolean {
  return asksWhoStopped(text) && A_GROUP.test(String(text ?? ''));
}

export const REGULAR_MONTHS = 4;

const CALL_FIRST =
  /\b(?:call|visit|see|contact)\s+first\b|\bwho\s+should\s+i\s+(?:call|visit|see|contact)\b|\b(?:which|what)\s+(?:\w+\s+){0,4}(?:accounts?|customers?|clients?)\s+should\s+i\s+(?:call|visit|see|contact|prioriti[sz]e)\b/i;

export function asksWhoToCallFirst(text: string): boolean {
  return CALL_FIRST.test(String(text ?? ''));
}

const A_PRIORITY =
  /\b(?:most\s+important|top\s+priorit(?:y|ies)|priorit(?:y|ies|i[sz]e)|focus\s+on|what\s+should\s+i\s+(?:do|work\s+on|tackle))\b/i;

export function asksForAPriority(text: string): boolean {
  return A_PRIORITY.test(String(text ?? ''));
}

export const BOOK_PICK_QUESTION = 'Which customer, or should I pick the top priority across your book?';
export const BOOK_PICK_OPTION = 'Pick across my book';

// read only as the answer to that question so a name is never mistaken for it
const PICKS_THE_BOOK =
  /\b(?:pick|choose|decide|you\s+pick|your\s+pick|across\s+(?:my|the)\s+(?:whole\s+)?book|whole\s+book|all\s+(?:of\s+)?(?:my\s+)?(?:accounts|customers)|top\s+priority|book[\s-]?wide)\b/i;

export function picksAcrossTheBook(text: string): boolean {
  return PICKS_THE_BOOK.test(String(text ?? ''));
}

export const CALL_FIRST_N = 3;

export const CALL_FIRST_NOTE =
  'Ranked by how high each account sits on three lists from your data: the largest fall in sales, a product group bought regularly and then stopped, and the most opportunity behind the account. Your data holds no open quotes for these accounts, so they are not one of the signals.';

export const CALL_FIRST_NOTE_QUOTES =
  'Ranked by how high each account sits on four lists from your data: the largest fall in sales, a product group bought regularly and then stopped, the most opportunity behind the account, and the most value in open quotes.';

// nothing in the feed ties a quote to an order
export const OPEN_QUOTES_NOTE =
  'Nothing in your data links a quote to an order, so these are ranked by quote value, largest first, with the older of two equal quotes first.';

export const GROWTH_NOTE = 'Ranked by the dollar increase on the year before, largest first, with the percent beside each.';

// a bare "quote" is left alone since a rep also quotes a price
const QUOTES =
  /\b(?:open|outstanding|pending|active|live|unconverted|recent|any|their|my|the|all)\s+(?:quotes|quotations?)\b|\bquotations?\b|\bquotes?\s+(?:that\s+)?(?:need|needing|to\s+follow|outstanding|still\s+open|open)\b|\bopen\s+quote\b/i;

export function asksAboutQuotes(text: string): boolean {
  return QUOTES.test(String(text ?? ''));
}

const ACROSS_THE_BOOK =
  /\b(?:across|all\s+(?:of\s+)?my|my\s+(?:book|accounts|customers|territory)|which\s+(?:accounts|customers)|every\s+(?:account|customer))\b/i;
const ABOUT_ONE = /\b(?:they|their|this\s+(?:account|customer))\b|['’]s\b/i;

export function asksForBookQuotes(text: string): boolean {
  const t = String(text ?? '');
  return asksAboutQuotes(t) && ACROSS_THE_BOOK.test(t) && !ABOUT_ONE.test(t) && !asksWhichQuoteFirst(t) && !asksWhoToCallFirst(t);
}

const QUOTE_FIRST =
  /\b(?:which|what)\b[^?]*\bquot(?:es?|ations?)\b[^?]*\b(?:first|prioriti[sz]e|most\s+urgent|chase|follow(?:[\s-]?up)?\s+(?:on\s+)?first)\b/i;

export function asksWhichQuoteFirst(text: string): boolean {
  return QUOTE_FIRST.test(String(text ?? ''));
}

export type QuoteOrder = 'largest' | 'oldest';

export function quoteOrderIn(text: string): QuoteOrder | null {
  const t = String(text ?? '');
  const largest = /\b(?:largest|biggest|highest|most\s+valuable|by\s+value|value)\b/i.test(t);
  const oldest = /\b(?:oldest|longest(?:\s+open)?|by\s+age|age|been\s+open\s+longest|earliest)\b/i.test(t);
  return largest === oldest ? null : largest ? 'largest' : 'oldest';
}

export const QUOTE_ORDER_QUESTION = 'Largest first, or oldest first?';
export const QUOTE_ORDER_OPTIONS = ['Largest first', 'Oldest first'];

// a quote is open until it is ordered or closed, which their feed does not record, so its age is counted to today, past where the sales data ends
export function daysOpen(quotedOn: string, now: Date = new Date()): number | null {
  const at = Date.parse(`${quotedOn}T00:00:00Z`);
  if (!Number.isFinite(at)) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.max(0, Math.round((today - at) / 86_400_000));
}

export function needsGroup(view: PortfolioView): boolean {
  return view === 'group_leaders' || view === 'group_items' || view === 'group_gap';
}

// the feed a view needs beyond Revenue, as each account's answer needs it for the same figure, or the book shows what the account withholds
export const VIEW_FEED: Readonly<Record<PortfolioView, WhisperCategory | null>> = {
  declines: null,
  opportunity: null,
  type_mix: null,
  group_leaders: null,
  group_items: null,
  assignments: null,
  largest: null,
  largest_gp: 'Pricing',
  smallest: null,
  top_items: null,
  stopped: null,
  returns: 'Operations',
  margin_down: 'Pricing',
  group_gap: null,
  orders_up_sales_down: 'Operations',
  one_order: 'Operations',
  group_stopped: null,
  call_first: null,
  open_quotes: null,
  sales_between: null,
  growth: null,
  group_opportunity: null,
  week_plan: null,
};

export function viewAllowed(view: PortfolioView, allowed: readonly WhisperCategory[]): boolean {
  const feed = VIEW_FEED[view];
  return allowed.includes('Revenue') && (feed === null || allowed.includes(feed));
}

export interface BookRange {
  from: string;
  to: string;
  said: string;
}

// the same calendar spans the book's own windows use, so "last month" is the last whole month and the to-date windows never come back empty
export function rangeForWindow(w: BookWindow, on: string): BookRange | null {
  if ((w.unit === 'days' || w.unit === 'months') && w.count < 1) return null;
  const span = bookWindowSpan(w, on);
  if (!span) return null;
  return { ...span, said: `${w.label}, ${longDay(span.from)} to ${longDay(span.to)}` };
}

export function yearEarlier(r: BookRange): BookRange {
  const back = (iso: string): string => {
    const d = new Date(`${iso}T00:00:00Z`);
    return new Date(Date.UTC(d.getUTCFullYear() - 1, d.getUTCMonth(), d.getUTCDate())).toISOString().slice(0, 10);
  };
  const from = back(r.from);
  const to = back(r.to);
  return { from, to, said: `${longDay(from)} to ${longDay(to)}` };
}

// the lists that read the dated ledger and so can be cut to any two days; every other reads columns already cut to their own window
export const RANGE_VIEWS: readonly PortfolioView[] = ['largest', 'one_order', 'stopped', 'sales_between', 'declines'];

export interface AmountBounds {
  min: number | null;
  minIncluded: boolean;
  max: number | null;
  maxIncluded: boolean;
  said: string;
}

// a dollar sign is required, or a day of the month and a year would be read as amounts
const AMOUNT = String.raw`\$\s?(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|m|million)?\b`;
const BETWEEN_AMOUNTS = new RegExp(String.raw`\bbetween\s+${AMOUNT}\s+and\s+${AMOUNT}`, 'i');
const ABOVE = new RegExp(String.raw`\b(?:(greater|more|higher|larger|bigger)\s+than|over|above|(at\s+least))\s+${AMOUNT}`, 'i');
const BELOW = new RegExp(String.raw`\b(?:(less|lower|smaller|fewer)\s+than|under|below|(at\s+most))\s+${AMOUNT}`, 'i');

function amountOf(figure: string, scale: string | undefined): number {
  const n = Number(figure.replace(/,/g, ''));
  const s = (scale ?? '').toLowerCase();
  return s === 'k' || s === 'thousand' ? n * 1_000 : s === 'm' || s === 'million' ? n * 1_000_000 : n;
}

const dollars = (n: number): string => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

export function amountBounds(text: string): AmountBounds | null {
  const t = String(text ?? '');
  const between = BETWEEN_AMOUNTS.exec(t);
  if (between) {
    const a = amountOf(between[1], between[2]);
    const b = amountOf(between[3], between[4]);
    const [min, max] = a <= b ? [a, b] : [b, a];
    return { min, minIncluded: true, max, maxIncluded: true, said: `between ${dollars(min)} and ${dollars(max)}` };
  }
  const above = ABOVE.exec(t);
  const below = BELOW.exec(t);
  if (!above && !below) return null;
  const min = above ? amountOf(above[3], above[4]) : null;
  const max = below ? amountOf(below[3], below[4]) : null;
  const minIncluded = Boolean(above?.[2]);
  const maxIncluded = Boolean(below?.[2]);
  const said = [
    min !== null ? `${minIncluded ? 'at least' : 'over'} ${dollars(min)}` : null,
    max !== null ? `${maxIncluded ? 'at most' : 'under'} ${dollars(max)}` : null,
  ]
    .filter(Boolean)
    .join(' and ');
  return { min, minIncluded, max, maxIncluded, said };
}

export function withinBounds(sales: number, b: AmountBounds): boolean {
  const aboveMin = b.min === null || (b.minIncluded ? sales >= b.min : sales > b.min);
  const belowMax = b.max === null || (b.maxIncluded ? sales <= b.max : sales < b.max);
  return aboveMin && belowMax;
}

export function asksSalesBetween(text: string): boolean {
  const t = String(text ?? '');
  return (
    amountBounds(t) !== null &&
    /\b(?:sales|sold|bought|revenue|spen[dt]|purchases?)\b/i.test(t) &&
    /\b(?:accounts?|customers?|custmers?|clients?|which|who|find)\b/i.test(t) &&
    !/\b(?:orders?|quotes?)\s+(?:over|above|under|below|worth|of)\b/i.test(t)
  );
}
