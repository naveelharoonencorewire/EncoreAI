import type { CustomerRef } from './whisper';
import type { PeriodWindow } from './group-performance';
import type { FactOrigin } from './table-sources';

export interface RevenueFact {
  origin?: FactOrigin;
  key: RevenueFactKey;
  label: string;
  value: number | null;
  display: string;
}

// each focus carries a feed sensitivity: orders needs Operations, margin needs Pricing, the rest Revenue
export const REVENUE_FOCUSES = [
  'headline',
  'sales_history',
  'orders',
  'margin',
  'product_breadth',
  'fulfilment',
  'sale_base',
  'profitability',
] as const;

export type RevenueFocus = (typeof REVENUE_FOCUSES)[number];

// net profit and cost to serve sit in their profitability table
const ABOUT_PROFITABILITY =
  /\bnet profit\b|\bbottom line\b|\bprofitability\b|\bcost[s]?(?: (?:us|you|me|them))? to serve\b|\bcost of serving\b|\bcost[s]? (?:to|of) (?:process|processing|handle|handling)\b[^.?]*\border/i;

export function asksForProfitability(text: string): boolean {
  return ABOUT_PROFITABILITY.test(String(text ?? ''));
}

const ABOUT_ORDERS =
  /\border counts?\b|\bnumber of orders\b|\bhow many orders\b|\baverage order (?:value|size)s?\b|\bordering (?:more|less) often\b|\b(?:larger|bigger|smaller) orders\b/i;

export function asksForOrderFigures(text: string): boolean {
  return ABOUT_ORDERS.test(String(text ?? ''));
}

const HOW_MANY_ITEMS =
  /\bhow\s+many\s+(?:different\s+|distinct\s+|unique\s+|individual\s+)?(?:skus?|items|products|part\s+numbers)\b|\b(?:number|count)\s+of\s+(?:different\s+|distinct\s+|unique\s+)?(?:skus?|items|products)\b|\bsku\s+count\b/i;

export function asksHowManyItems(text: string): boolean {
  return HOW_MANY_ITEMS.test(String(text ?? ''));
}

const A_TARGET = /\b(?:should|ought\s+to|supposed\s+to|targets?|aim\s+for)\b/i;
const LINES = /\bproduct\s+(?:lines?|groups?|categor(?:y|ies)|families)\b|\bcategor(?:y|ies)\b/i;
const ITEMS = /\b(?:skus?|items?|part\s+numbers?|products)\b/i;

// how many product lines they should buy is answered by the potential groups, so only items or no noun at all asks for a target nothing holds
export function asksForAnItemTarget(text: string): boolean {
  const said = String(text ?? '');
  return A_TARGET.test(said) && !(LINES.test(said) && !ITEMS.test(said));
}

// their size bands are named for their own thresholds, which the data does not carry
const ABOUT_BANDS =
  /\b(?:single[- ]item|small|smaller|large|larger|bigger|low[- ](?:margin|profit|dollar)|loss|losing|normal|sizes?|bands?|types? of orders?|kinds? of orders?|ordering (?:more|less) often)\b/i;

export function asksOnlyOrderTotals(text: string): boolean {
  return asksForOrderFigures(text) && !ABOUT_BANDS.test(String(text ?? ''));
}

export function isRevenueFocus(value: string): value is RevenueFocus {
  return (REVENUE_FOCUSES as readonly string[]).includes(value);
}

export const REVENUE_FACT_KEYS = [
  'annual_sales',
  'previous_annual_sales',
  'two_year_sales',
  'active_quarters',
  'total_orders',
  'average_order_value',
  'previous_total_orders',
  'previous_average_order_value',
  'normal_orders',
  'large_orders',
  'large_order_sales',
  'small_orders',
  'small_order_sales',
  'single_item_orders',
  'single_item_order_sales',
  'negative_margin_orders',
  'negative_margin_order_sales',
  'low_margin_orders',
  'low_margin_order_sales',
  'low_profit_orders',
  'low_profit_order_sales',
  'gross_margin_pct',
  'gross_profit',
  'previous_gross_margin_pct',
  'previous_gross_profit',
  // their profitability table: gross profit less the cost of handling orders, of selling and of admin
  'order_costs',
  'sales_costs',
  'admin_costs',
  'net_profit',
  'net_profit_pct',
  'product_groups_purchased',
  'potential_product_groups',
  'num_items_purchased',
  'distinct_items_bought',
  'peer_average_items',
  'peer_good_items',
  'sales_from_stock',
  'sales_dropshipped',
  'items_bought_consistently',
  'items_bought_occasionally',
  'consistent_share_of_sales',
  // kept as their own keys so a month figure can never be traced to an annual one
  'period_sales',
  'period_orders',
  'period_average_order_value',
  'period_single_item_orders',
  'period_loss_making_orders',
  'period_gross_profit',
  'period_gross_margin_pct',
  'large_order_share',
  'small_order_share',
  'single_item_order_share',
  'negative_margin_order_share',
  'low_margin_order_share',
  'low_profit_order_share',
] as const;

export const ORDER_KINDS = ['large', 'small', 'single_item', 'negative_margin', 'low_margin', 'low_profit'] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];

const ORDER_KIND_WORDS: ReadonlyArray<[OrderKind, RegExp]> = [
  ['large', /\blarge\s+orders?\b/i],
  ['small', /\bsmall(?:\s+\w+){0,2}\s+orders?\b|\bsmall\s+ones\b/i],
  ['single_item', /\bsingle[\s-]+(?:line|item)\b/i],
  ['negative_margin', /\b(?:sold\s+(?:for|at)\s+a\s+loss|at\s+a\s+loss|loss[\s-]+making|negative\s+margin|below\s+cost)\b/i],
  ['low_margin', /\blow[\s-]+margin\b/i],
  ['low_profit', /\blow[\s-]+(?:gross[\s-]+)?profit\b/i],
];

export function orderKindsAsked(text: string): OrderKind[] {
  return ORDER_KIND_WORDS.filter(([, re]) => re.test(text)).map(([kind]) => kind);
}

export type RevenueFactKey = (typeof REVENUE_FACT_KEYS)[number];

export interface RevenueSummary {
  customer: CustomerRef;
  focus: RevenueFocus;
  facts: RevenueFact[];
  // null meaning the annual rollup
  window?: PeriodWindow | null;
  covers?: string | null;
  annualOnly?: string[];
  said?: string | null;
  // data coverage date, from SrcMaxDate
  asOf: string;
  partial: boolean;
}
