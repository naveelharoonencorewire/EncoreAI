import {
  asksForTheYear,
  asksTwoYears,
  asksWhatWasBought,
  asksYearToDate,
  datesNamed,
  isPeriodWindow,
  namedPeriodWindow,
  windowFromText,
} from '@nudge/shared';
import type { Classification, PeriodWindow } from '@nudge/shared';

export const MANY_ACCOUNTS = /\b(?:accounts|customers|clients)\b/i;

export const NAMES_SALES = /\b(?:sales|revenue|turnover)\b/i;

// what was sold or bought asks for the things, and the totals alone answer how much
const WHAT_WAS_BOUGHT =
  /\bwhat\s+(?:did|have|has|do|does)\s+(?:i|we|they|[\w.&'-]+(?:\s+[\w.&'-]+){0,4}?)\s+(?:sell|sold|buy|bought|purchased?)\b/i;

// asking what Nudge would do in the rep's place is asking it to choose, and pointing at them or their is the account in play instead
const WHAT_YOU_WOULD_DO =
  /\bif\s+(?:you\s+were|you'?re|i\s+were\s+you)\b[^?]*\b(?:what|which|where|who)\b|\bwhat\s+would\s+you\s+(?:do|recommend|suggest|start\s+with)\b|\bwhat\s+do\s+you\s+(?:recommend|suggest)\b|\bwhere\s+would\s+you\s+start\b/i;
const AT_THE_ACCOUNT = /\b(?:them|their|they|this\s+account|that\s+account|this\s+customer|that\s+customer)\b/i;

export function asksWhatYouWouldDo(text: string): boolean {
  const t = String(text ?? '');
  return WHAT_YOU_WOULD_DO.test(t) && !AT_THE_ACCOUNT.test(t);
}

export function asksWhatWasSold(text: string): boolean {
  return WHAT_WAS_BOUGHT.test(String(text ?? ''));
}

export const NAMES_PRODUCT_LINES = /\b(?:product\s+(?:lines?|groups?|categor(?:y|ies)|families)|categor(?:y|ies))\b/i;
export const NAMES_ITEMS = /\b(?:skus?|items?|part\s+numbers?|products)\b/i;

export const ABOUT_THEM = /\b(?:they|them|their|this\s+(?:account|customer))\b/i;
export const ASKS_FOR_OPPORTUNITY = /\b(?:opportunit(?:y|ies)|whispers?|missing|upside|wallet\s+share)\b/i;
// "what is the revenue for X" asks the figure, which the model sends to the opportunity whispers about as often as to the summary
export const ASKS_THE_REVENUE_FIGURE =
  /\b(?:what(?:\s+(?:is|was|are|were)|'s)|how\s+much)\s+(?:is\s+|was\s+)?(?:the\s+|their\s+|its\s+)?(?:total\s+|annual\s+)?(?:sales|revenue|turnover)\b/i;
// buying more of something is what to push, where which lines they should be buying is the list of gaps
export const ASKS_TO_BUY_MORE = /\b(?:buy|buying|purchas(?:e|ing)|order(?:ing)?)\s+more(?:\s+of)?\b/i;
// monthly concerns or a review ask for the Monthly whispers as well as the figures, so an empty feed is said to be empty
export const ASKS_FOR_MONTHLY_WHISPERS =
  /\bmonthly\s+(?:reviews?|concerns?|issues?|whispers?|flags?|red\s+flags?|alerts?|warnings?|risks?|problems?|worries)\b/i;
const GROWTH_WORDS = /\b(?:grow\w*|potential|could|more|increase|expand\w*|improve\w*)\b/i;

export function asksTheRevenueFigure(text: string): boolean {
  return ASKS_THE_REVENUE_FIGURE.test(text) && !ASKS_FOR_OPPORTUNITY.test(text) && !GROWTH_WORDS.test(text);
}
export const SELLS_A_GROUP = /\bsell\b/i;
// asks how to sell or what to ask a buyer, which is the trade's question however many group and opportunity words it holds
export const ASKS_HOW_TO_SELL =
  /\bquestions?\b[^.?!]*\bask\b|\bwhat\s+(?:do|should|can|could|would)\s+I\s+(?:ask|say)\b|\bhow\s+(?:do|would|should|can|could)\s+I\s+(?:go\s+about|pitch|approach|position)\b|\bgo\s+about\s+(?:it|that|this|selling)\b|\bhow\s+to\s+(?:pitch|approach|position|go\s+about)\b/i;
// asks who across the book to take a group to, which an account in play doesn't answer
export const ASKS_WHICH_ACCOUNTS =
  /\b(?:which|what)\s+(?:of\s+my\s+)?(?:customers|accounts|clients)\b|\bwho\s+(?:should|could|can)\s+I\s+sell\b/i;
// a misspelled customers still says the whole book once "across" or "all" is there
export const ACROSS_ALL =
  /\b(?:across|all\s+(?:of\s+)?(?:my\s+)?(?:accounts|customers|clients|cust\w*)|every\s+(?:account|customer)|whole\s+book)\b/i;
// the group a whispers question ends on, as "what whispers do I have for telecommunications", where a time, the book or a kind of whisper is no group
const ENDS_ON_A_GROUP = /\b(?:for|in|on|around)\s+(?:the\s+)?([a-z][a-z0-9&/ -]{2,40}?)\s*[?.!]*$/i;
const NOT_A_GROUP_ASKED =
  /\b(?:my|our|me|us|them|it|this|that|these|those|accounts?|customers?|clients?|book|territory|today|tomorrow|week|month|quarter|year|now|revenue|operations?|pricing|price|margins?|trend\w*|monthly|briefing|inventory|quotes?|costs?|issues?|everything|all|general|any|one|account)\b/i;

// whispers are their data's own word, where opportunities for a name is as often a company as a group
export const ASKS_FOR_WHISPERS = /\bwhispers?\b/i;

export function groupAskedFor(text: string): string | null {
  const m = ENDS_ON_A_GROUP.exec(String(text ?? '').trim());
  if (!m || NOT_A_GROUP_ASKED.test(m[1])) return null;
  return m[1].trim();
}

export const POINTS_AT_THE_BOOK = /\b(?:my|our|accounts?|customers?|clients?|across|book|territory)\b/i;
// what the rep holds, as "what whispers do I have for Telecommunications", is their book and not the account just briefed
export const ASKS_WHAT_THEY_HOLD = /\b(?:do|did)\s+I\s+have\b|\bhave\s+I\s+got\b|\bI(?:'ve|\s+have)\s+got\b/i;
// the rep's own customers, not customers talked about in general ("why customers might buy it"), so a question the model reads as the world stays there
export const POINTS_AT_THEIR_OWN_BOOK =
  /\b(?:my|our|across|book|territory)\b|\b(?:which|what|all|every|any)\s+(?:of\s+(?:my|our|the)\s+)?(?:accounts|customers|clients)\b/i;

// asks what the last answer means for the account, which after a trade answer is a question for the trade as well as the figures
export const POINTS_BACK =
  /\bhow\s+(?:might|would|will|could|does|do|is|can)\s+(?:that|this|it)\s+(?:be\s+going\s+to\s+|going\s+to\s+)?(?:affect|impact|change|hit)\b|\bwhat\s+(?:does|would|might|will|could)\s+(?:that|this|it)\s+mean\s+for\b|\b(?:effect|impact)\s+of\s+(?:that|this|it)\s+on\b/i;

// asks what fits with no account, pronoun or figure of theirs in it, which straight after a trade answer is still the trade's subject
export const FITS_THE_TRADE =
  /\b(?:which|what)\s+(?:products?|brands?|makers?|manufacturers?|systems?|models?|options?|kinds?|types?)\b[^?]*\b(?:fits?|good|best|suits?|works?|recommend\w*|go\s+with|lead\s+with|choose|pick)\b/i;
export const NAMES_THEIR_FIGURES = /\b(?:sales|revenue|margins?|profit|orders?|bought|buying|buys?|spend\w*|purchas\w*|figures?)\b/i;

export const ASKS_A_BRIEFING = /\bbrief(?:ing)?\b/i;

export const ASKS_MORE = /\b(?:and|also|plus|then|as well as)\b|\?[^?]*\?/i;

export const PICKS_FROM_THE_LIST =
  /\bwhich\s+(?:one|is|was)\b|\bthe\s+(?:largest|biggest|oldest|newest|smallest|most\s+recent|latest)(?:\s+one)?\s*\??\s*$|\bhow\s+old\b/i;

export const MOVES_TO_AN_ACCOUNT =
  /\b(?:look(?:ing)?\s+at|switch(?:ing)?\s+to|mov(?:e|ing)\s+on\s+to|turn(?:ing)?\s+to|pull\s+up|go(?:ing)?\s+to|over\s+to|what\s+about|how\s+about|tell\s+me\s+about)\b/i;

const HOW_MANY_OF_THEIR_TYPE =
  /\bhow\s+many\s+(?:other\s+)?(?:customers|accounts|clients)\b.*\b(?:that|their|this|the\s+same)\s+(?:type|kind|segment)\b|\bhow\s+many\s+(?:other\s+)?(?:customers|accounts|clients)\s+like\s+(?:them|that|this)\b/i;

export function asksHowManyOfTheirType(text: string): boolean {
  return HOW_MANY_OF_THEIR_TYPE.test(text);
}

export const WHAT_TYPE_THEY_ARE = /\bwhat\s+(?:type|kind|sort)\s+of\s+(?:customer|account|client)\s+(?:is|are)\b/i;

const ORDER_FIGURES =
  /\bhow\s+many\s+(?:\w+\s+){0,3}orders\b|\baverage\s+order\s+(?:size|value)\b|\b(?:small|single[\s-]+(?:line|item))(?:\s+\w+){0,2}\s+orders\b/i;

export function asksOrderCountOrSize(text: string): boolean {
  return ORDER_FIGURES.test(text);
}

const WHAT_ONE_BOUGHT = /\bwhat\s+(?:\w+\s+){1,4}?(?:bought|purchased|ordered)\b/i;

// "what Frye Worldwide bought" as well as "what did they buy", for a question about one account's sales over a period
export function asksWhatOneBought(text: string): boolean {
  return asksWhatWasBought(text) || WHAT_ONE_BOUGHT.test(text);
}

const HOW_MANY_ORDERS = /\bhow\s+many\s+(?:\w+\s+){0,3}orders\b|\bnumber\s+of\s+orders\b/i;

export function asksHowManyOrders(text: string): boolean {
  return HOW_MANY_ORDERS.test(text) && !/\baverage\b/i.test(text);
}

export const ASKS_ORDER_COST =
  /\bcost\s+(?:to|of)\s+(?:process|processing|handle|handling|fulfil|fulfill|fulfilling)\b|\bcost\s+per\s+order\b/i;

export function namesAShorterPeriod(text: string): boolean {
  return (
    windowFromText(text) !== null ||
    datesNamed(text).length > 0 ||
    asksYearToDate(text) ||
    /\b(?:months?|quarters?|weeks?|days?|half|ytd)\b/i.test(text)
  );
}

// a year, a month by its name or a series over time, read loosely since a false match only keeps the words as they are
const LONGER_PERIOD =
  /\b(?:years?|annual(?:ly)?|monthly|quarterly|today|yesterday|q[1-4]|h[12]|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\b|\b(?:19|20)\d{2}\b/i;

export function namesAnyPeriod(text: string): boolean {
  return namesAShorterPeriod(text) || LONGER_PERIOD.test(text);
}

export const ASKS_OVERRIDES = /\boverrid(?:e|es|den|ing)\b/i;

export const ASKS_OFF_AGREEMENT =
  /\b(?:not|isn'?t|aren'?t)\s+(?:\w+\s+){0,3}(?:on|under|covered\s+by)\s+(?:an?\s+|the\s+|their\s+|our\s+|my\s+)?(?:spa|special\s+pricing|agreement|contract)\b|\b(?:missing\s+from|without|no)\s+(?:an?\s+|the\s+|their\s+|our\s+|my\s+)?(?:spa|special\s+pricing|agreement|contract)(?:\s+price)?\b|\bshould\s+be\s+on\s+(?:an?\s+|the\s+|their\s+|our\s+|my\s+)?(?:spa|agreement|contract)\b/i;

export const ASKS_WHAT_PEERS_PAY =
  /\b(?:similar|comparable|other)\s+(?:customers|accounts|contractors|installers|buyers)\b|\b(?:accounts|customers)\s+like\s+(?:them|this|these)\b|\bpeers?\b/i;

export const ASKS_GROUP_DETAIL =
  /\bcosts?\b(?!\s+(?:to|of|per)\s+(?:process|handl|fulfil|order))|\bgross\s+margin\b|\brange\s+of\s+(?:items|products|skus)\b|\bhow\s+many\s+(?:different\s+)?(?:items|skus|products)\b/i;

const BOOK_BEST_SELLERS =
  /\b(?:my|our)\s+(?:best[\s-]+selling|top[\s-]+selling|biggest[\s-]+selling|most\s+popular|top)\s+(?:\d+\s+)?(?:skus?|items?|products?)\b(?!\s+(?:in|for|within|from)\b)/i;

export function asksBookBestSellers(text: string): boolean {
  return BOOK_BEST_SELLERS.test(text);
}

export const ASKS_FOR_ITEMS = /\b(?:items?|skus?|products?)\b/i;

export const ASKS_THE_MAKER = /\b(?:brands?|makers?|manufacturers?|who makes|made by|make of)\b/i;

const DID_YOU_MEAN = /\bdid you mean\s+(.+?)\s*(?:\?|[,.;]|$)/i;

// the account the classifier's own question offers, which it writes as a sentence and never as a candidate
export function nameOffered(question: string | null | undefined): string | null {
  const m = DID_YOU_MEAN.exec(String(question ?? ''));
  return m ? m[1].trim() : null;
}

const NAMED_CODE = /\b(?:item|sku|part|product|code)\s*(?:number|no\.?|#)?\s*#?\s*([a-z0-9][\w-]*\d[\w-]*)/i;
const BARE_NUMBER = /(?<![\w$.,#-])(\d{3,})(?![\w.,%-])/;

// the code a who-makes question names, and whether a word for an item came before it, since a bare number can as well be a year or an amount
export function itemCodeAsked(text: string): { code: string; named: boolean } | null {
  const said = String(text ?? '');
  const named = NAMED_CODE.exec(said);
  if (named) return { code: named[1].toUpperCase(), named: true };
  const bare = BARE_NUMBER.exec(said);
  return bare ? { code: bare[1], named: false } : null;
}

const ACCOUNTS_IN_GROUP =
  /\b(?:largest|biggest|top|best|main|leading)\s+(?:\d+\s+)?(?:customers|accounts|clients|buyers)\s+(?:in|for|buying|of)\s+(.+?)(?=[?.!,;]|\s+(?:and|this|last|over|by|in\s+the)\b|$)/i;

export function accountsInGroup(text: string): string | null {
  const m = ACCOUNTS_IN_GROUP.exec(text);
  return m ? m[1].trim() : null;
}

const WORD_BEFORE_ACCOUNTS =
  /\b(?:largest|biggest|top|best|main|leading)\s+(?:(?:\d+|three|five|ten|twenty)\s+)?([a-z][a-z&-]*(?:\s+[a-z][a-z&-]*)?)\s+(?:customers|accounts|clients|buyers)\b/i;

// words that say what kind of customer, which their product group names also hold (Industrial & Commercial Fans, Electrical fittings)
const KIND_OF_CUSTOMER = new Set(
  'electrical commercial residential industrial institutional retail government municipal service utility internal new old active inactive local national key repeat loyal lost growing declining profitable'.split(
    ' ',
  ),
);

// "my biggest conduit customers" names the product before the accounts, unless a word says what kind of customer, which is a type and not a group
export function productBeforeAccounts(text: string, customerTypes: readonly string[]): string | null {
  const m = WORD_BEFORE_ACCOUNTS.exec(text);
  if (!m) return null;
  const phrase = m[1].trim().toLowerCase();
  const typeWords = new Set(customerTypes.flatMap((t) => t.toLowerCase().split(/[^a-z0-9]+/)).filter((w) => w.length > 1));
  const words = phrase.split(/\s+/);
  return words.some((w) => KIND_OF_CUSTOMER.has(w) || typeWords.has(w) || typeWords.has(w.replace(/s$/, ''))) ? null : phrase;
}

// one derivation for every branch whose source is annual, so two tools can never read the same question as different spans
export function askedWindow(text: string, c: Classification): PeriodWindow | null {
  // their windows stop at six months, so a year takes the annual rollup
  if (asksForTheYear(text) || asksYearToDate(text) || asksTwoYears(text)) return null;
  // a counted window in what they actually said beats the model's pick, which reaches for the widest bucket when the nearest is meant
  const counted = windowFromText(text);
  if (counted) return counted;
  const named = c.periodWindow;
  if (named && isPeriodWindow(named)) return named;
  return namedPeriodWindow(c.entities.period);
}

// one opportunity asked for, as "the biggest lighting opportunity", where "the top lighting opportunities" asks for the list
export function asksForTheBiggest(text: string): boolean {
  return /\b(?:the|my)\s+(?:single\s+)?(?:biggest|largest|best|greatest|top)\s+(?:[\w&'-]+\s+){0,3}?(?:opportunity|account|customer|one)\b/i.test(
    text,
  );
}

// the rep asking where they lose business, which is the declines view, of the book or of the account in play as its words decide
export function asksWhereLosing(text: string): boolean {
  return /\bwhere\s+(?:am\s+i|are\s+we|i'?m|we'?re)\s+losing\b/i.test(text);
}

export function asksForOneAccount(text: string): boolean {
  return /\bwhich\s+(?:[\w.&'-]+\s+){0,4}?(customer|account|one)\b(?!s)/i.test(text);
}

// "too" never comes before a ranked noun in English, so "too opportunities" is a slip for top, and left as typed the router reads it as asking for a total
const TOO_BEFORE_RANKED =
  /\b(too)(\s+(?:\d+\s+)?(?:(?:revenue|sales|growth|new|best|biggest)\s+)?(?:opportunit(?:y|ies)|accounts|customers|clients|items|products|skus|sellers|groups|lines|whispers|insights|issues|risks|priorities|movers|buyers|spenders|deals|quotes)\b)/gi;

export function topNotToo(text: string): string {
  return String(text ?? '').replace(TOO_BEFORE_RANKED, (_m, too: string, rest: string) => `${too[0] === 'T' ? 'Top' : 'top'}${rest}`);
}
