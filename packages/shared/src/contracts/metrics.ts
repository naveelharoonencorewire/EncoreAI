import type { CustomerRef } from './whisper';
import type { PeriodWindow } from './group-performance';
import type { FactOrigin } from './table-sources';

// quoted verbatim and never recomputed
export interface MetricFact {
  origin?: FactOrigin;
  key: string;
  label: string;
  // for the validation allow-list
  value: number | null;
  // exactly what the answer says, e.g '$323,081' - authoritative
  display: string;
}

export interface AccountMetrics {
  customer: CustomerRef;
  source: string;
  facts: MetricFact[];
  window?: PeriodWindow | null;
  covers?: string | null;
  // what the period is called where the days cut are not one of the three windows, since sixty days would otherwise be called the last month
  said?: string | null;
  asOf: string;
  partial: boolean;
  // an item the facts name by its label, with the group it is filed under, so voice can say the group where the label is a code
  namedItems?: { label: string; group: string | null }[];
}

export interface AccountItem {
  label: string;
  facts: MetricFact[];
  code?: string | null;
}

export const ITEM_VIEWS = ['top', 'lapsed', 'smallest'] as const;
export type ItemView = (typeof ITEM_VIEWS)[number];

export function isItemView(value: string): value is ItemView {
  return (ITEM_VIEWS as readonly string[]).includes(value);
}

export interface ItemRef {
  code: string;
  label: string;
  name: string;
}

export interface InvoiceRef {
  invoiceNumber: string;
  // formatted for speech
  date: string;
}

export const ITEM_SORTS = ['sales', 'units', 'orders'] as const;
export type ItemSort = (typeof ITEM_SORTS)[number];

export function isItemSort(value: string): value is ItemSort {
  return (ITEM_SORTS as readonly string[]).includes(value);
}

// a group counts as bought when its sales are above zero
export const PRODUCT_GROUP_FILTERS = ['all', 'buying', 'gap'] as const;
export type ProductGroupFilter = (typeof PRODUCT_GROUP_FILTERS)[number];

export function isProductGroupFilter(value: string): value is ProductGroupFilter {
  return (PRODUCT_GROUP_FILTERS as readonly string[]).includes(value);
}

export interface ProductGroup {
  name: string;
  buying: boolean;
  // ranks the list and is never quoted
  target: MetricFact | null;
  sales: MetricFact | null;
  // how many of its type bought it over two years, of how many bought anything
  peers?: { buyers: number; of: number; customerType: string } | null;
  model?: MetricFact | null;
}

export interface ProductGroupList {
  customer: CustomerRef;
  source: string;
  filter: ProductGroupFilter;
  groups: ProductGroup[];
  buyingCount: number;
  potentialCount: number;
  // what they bought filed under no product type, said apart from the list
  untyped?: MetricFact | null;
  asOf: string;
  partial: boolean;
}

export interface AccountItemList {
  customer: CustomerRef;
  source: string;
  sort?: ItemSort;
  title: string;
  items: AccountItem[];
  asOf: string;
  partial: boolean;
  also?: { title: string; items: AccountItem[]; partial: boolean } | null;
  between?: string | null;
  // an item the title names, apart from the rows, so voice can say its maker where the label is a code
  namedItems?: { label: string; group: string | null }[];
}

export const CAUSE_NOT_IN_DATA =
  'Their data shows that they stopped, not why. Nothing in it records a competitor or a reason for a lost sale, so buying elsewhere would be an inference rather than something the data shows.';

// buying from a competitor is about what they stopped buying, where who their competitors are is about their own market
const BUYING_FROM_A_COMPETITOR =
  /\bfrom\s+(?:a\s+|the\s+|another\s+|their\s+)?competit(?:ors?|ion)\b|\b(?:go|goes|gone|went|going|move[sd]?|moving|switch(?:e[sd]|ing)?)\s+(?:over\s+)?to\s+(?:a\s+|the\s+|another\s+)?competit(?:ors?|ion)\b|\bcompetit(?:ors?|ion)\s+(?:took|take|takes|taken|taking|has\s+taken|stole|won)\b|\b(?:which|what)\s+competit(?:ors?|ion)\b[^.?]*\b(?:(?:switch\w*|mov(?:e|es|ed|ing)|go|goes|gone|went|going)\s+(?:over\s+)?to|buy\w*|get(?:s|ting)?|order\w*|us(?:e|es|ed|ing))\b/i;

const ASKS_WHY_STOPPED =
  /\bwhy\b[^.?]*\b(?:stop|stopped|stopping|drop|dropped|quit|no longer|fell away|fallen away|lapsed|lost)\b|\bbuying (?:it |them |those )?(?:from )?(?:elsewhere|someone else|somebody else)\b|\bother (?:suppliers?|distributors?|sources)\b/i;

// the competitors are what is asked about, so "a competitor opened nearby" or "what do competitors charge" is said in passing
const THEIR_COMPETITORS =
  /(?:['\u2019]s|s['\u2019]|\btheir|\bits|\bwho\s+(?:are|is|were))\s+(?:\w+\s+){0,2}competit(?:ors?|ion)\b|\b(?:what|which)\s+competit(?:ors?|ion)\b|\bwho\b[^.?!]*\bcompet(?:e|es|ing)\s+(?:with|against)\b/i;

export function asksTheirCompetitors(text: string): boolean {
  const t = String(text ?? '');
  return THEIR_COMPETITORS.test(t) && !BUYING_FROM_A_COMPETITOR.test(t) && !ASKS_WHY_STOPPED.test(t);
}

// the rep saying their data shows a figure, which is a claim to check before it is a premise to explain
const SAYS_THE_DATA =
  /\b(?:our|the|their|my)\s+(?:data|figures|numbers|system|report|records?)\s+(?:says?|shows?|showed|said)\b|\bthey\s+(?:bought|spent|ordered)\s+\$/i;
const AN_AMOUNT = /\$\s?(\d[\d,]*(?:\.\d+)?)\s*(million|mil|m|thousand|k|billion|bn|b)?\b/i;
const SCALE: Record<string, number> = { million: 1e6, mil: 1e6, m: 1e6, thousand: 1e3, k: 1e3, billion: 1e9, bn: 1e9, b: 1e9 };

export function claimedFigure(text: string): { amount: number; said: string } | null {
  const t = String(text ?? '');
  if (!SAYS_THE_DATA.test(t)) return null;
  const m = AN_AMOUNT.exec(t);
  if (!m) return null;
  const amount = Number(m[1].replace(/,/g, '')) * (m[2] ? SCALE[m[2].toLowerCase()] : 1);
  return Number.isFinite(amount) && amount > 0 ? { amount, said: m[0].trim() } : null;
}

export function asksWhyTheyStopped(text: string): boolean {
  const t = String(text ?? '');
  return ASKS_WHY_STOPPED.test(t) || BUYING_FROM_A_COMPETITOR.test(t);
}

export const OTHER_DISTRIBUTORS_NOT_IN_DATA =
  "Their data only holds what they buy from you, so it doesn't say which other distributors they use.";

const ASKS_THEIR_DISTRIBUTORS =
  /\b(?:top|main|largest|biggest|primary|other|competing)\s+distributors?\b|\bwhich\s+distributors?\b|\bdistributors?\s+(?:do|does)\s+(?:they|it)\s+(?:use|buy)\b|\b(?:other|competing)\s+(?:suppliers?|vendors?)\b|\b(?:who|where)\s+else\s+(?:do|does|did|are|is|might|would|could|can)\s+(?!(?:i|we|you)\b)(?:[\w&'.-]+\s+){1,4}?(?:buy|buying|purchase|purchasing|order|ordering|source|sourcing|get|getting)\b|\bwho\s+else\s+(?:supplies|sells\s+to)\s+(?:them|it)\b|\b(?:buy|buying|purchase|purchasing|order|ordering|source|sourcing)\s+from\s+(?:anyone|anybody|someone|somebody)\s+else\b|\b(?:buy|buying|purchase|purchasing)\s+from\s+(?:besides|apart\s+from|other\s+than)\s+us\b/i;

// a distributor's data holds its own sales and nobody else's, so the account's other distributors are never in it
export function asksTheirDistributors(text: string): boolean {
  return ASKS_THEIR_DISTRIBUTORS.test(String(text ?? ''));
}

// "the previous 12 months" is the year, so it is read as one before looking for a word about months
const TWELVE_MONTHS = /\b(?:12|twelve)\s+months\b/gi;
const YEAR_WORDS = /\b(?:years?|annual|annually|yoy|year-over-year|year on year)\b/i;
const MONTH_WORDS = /\bmonths?\b|\bmonthly\b|\bmom\b|\bmonth-over-month\b/i;

export function asksAboutTheYearOnly(text: string): boolean {
  const t = String(text ?? '').replace(TWELVE_MONTHS, 'year');
  return YEAR_WORDS.test(t) && !MONTH_WORDS.test(t);
}

const WORKS_ON_SHOWN =
  /\b(?:th(?:ose|ese|at)|the)\s+(?:two\s+)?(?:annual\s+|yearly\s+|year\s+)?(?:figures?|numbers?|amounts?|totals?)\b|\b(?:that|it)\s+as\s+a\s+percent/i;
const ASKS_FOR_A_SUM =
  /\bpercent(?:age)?\b|%|\barithmetic\b|\bcalculat|\bwork(?:ed|ing)?\s+(?:it\s+)?out\b|\bhow much (?:is|was) (?:that|the) (?:increase|decrease|rise|fall|drop|change)\b/i;

export function asksToWorkOutShownFigures(text: string): boolean {
  return WORKS_ON_SHOWN.test(text) && ASKS_FOR_A_SUM.test(text);
}

// the category table's spend column sums to both annual rollups together, and their own whisper text calls the same figure 24 months
export const GROUP_SALES_PERIOD = 'sales over the last two years';
export const GROUP_SALES_LABEL = 'Sales over the last two years';
