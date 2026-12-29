import type {
  AccountItem,
  InvoiceRef,
  ItemRef,
  ItemSort,
  BookTrend,
  QuarterSales,
  MetricFact,
  LadderSplit,
  LadderWindow,
  PeriodLadder,
  PortfolioGroup,
  PortfolioView,
  ProductGroup,
  RevenueFact,
  Whisper,
  WhisperCategory,
} from '@nudge/shared';
import type { ReturnsDetail } from './returns-facts';
import type { ItemRaw } from './item-facts';

export const DATA_PROVIDER = Symbol('DATA_PROVIDER');

export interface GroupPerformanceRow {
  name: string;
  sales: number | null;
  costs: number | null;
  grossProfit: number | null;
  items: number | null;
  currentYear: number | null;
  previousYear: number | null;
  // read off the ledger only, since their annual table holds no cost for the year before
  previousCosts?: number | null;
}

export interface PriceMethodRow {
  totalSales: number | null;
  normalSales: number | null;
  agreementSales: number | null;
  overrideSales: number | null;
  normalCost: number | null;
  agreementCost: number | null;
  overrideCost: number | null;
  overrideItems: number | null;
  agreementItems: number | null;
}

export interface PeriodOrdersRow {
  orders: number | null;
  sales: number | null;
  cost: number | null;
  grossProfit: number | null;
  averageOrderValue: number | null;
  // one distinct product on the invoice
  singleItemOrders: number | null;
  lossMakingOrders: number | null;
}

export interface ItemBreadthRow {
  items: number | null;
  peerAverage: number | null;
  peerGood: number | null;
  aboveAverage: boolean | null;
  aboveGood: boolean | null;
  // most accounts sit in a cohort with no type, where the peer figures mean nothing
  cohort: string | null;
}

// NudgeProfitability, where the rates are fractions and net profit can be negative
export interface ProfitabilityRow {
  totalSales: number | null;
  grossProfit: number | null;
  orderCosts: number | null;
  salesCost: number | null;
  adminCost: number | null;
  netProfit: number | null;
  netProfitRate: number | null;
}

// twelve calendar months, newest first, bucket zero the last month their data covers in full
export interface MonthlyRow {
  sales: (number | null)[];
  costs: (number | null)[];
}

export interface MonthlyGroupRow {
  name: string;
  sales: (number | null)[];
  costs: (number | null)[];
}

export interface MarginRiskRow {
  belowTriggerSales: number | null;
  belowTriggerProfit: number | null;
  profitRate: number | null;
}

export interface PeriodItemRow {
  code: string;
  group: string | null;
  sales: number | null;
  units: number | null;
  orders: number | null;
}

export type ItemRankDirection = 'top' | 'smallest';

export interface LapsedItemRow {
  code: string;
  group: string | null;
  wasWorth: number | null;
  lastBought: string | null;
  // the ledger's last invoice day the windows were cut back from
  anchor?: string | null;
}

// figures counted off the ledger since their own count is invoice lines and their text calls two years one
export interface ReorderPointRow {
  productId: number;
  code: string;
  group: string | null;
  orders: number;
  sales: number | null;
  lastBought: string;
  anchor: string;
}

export interface PeerItemRow {
  code: string;
  group: string | null;
  sales: number | null;
  ownMargin: number | null;
  peerMargin: number | null;
  // never exposed to a rep, it gates the row so no peer can be identified from a small cohort
  peerAccounts: number;
}

export interface ManufacturerItemRow {
  code: string;
  sales: number | null;
  accounts: number | null;
}

export interface UnagreedItemRow {
  code: string;
  group: string | null;
  sales: number | null;
  orders: number | null;
}

export interface ModelGapRow {
  name: string;
  currentProfit: number | null;
  modelProfit: number | null;
  sales: number | null;
}

export interface FrequentItemRow {
  code: string;
  group: string | null;
  orders: number | null;
  sales: number | null;
}

// how an item asked about is found in their annual item table, from a fixed list so nothing typed picks the column
export type ItemTotalMatch = 'code' | 'prefix' | 'category';

export interface ItemTotalRow {
  // every code the match covers, which can be more than the items returned
  codes: number;
  sales: number | null;
  units: number | null;
  // the largest by sales, as many as were asked for
  items: ItemRaw[];
}

export interface CustomerRecord {
  // cust_id, the join spine, same as NudgeWhispers.SystemCustID
  custId: number;
  name: string;
  // cust_grp_1, customer type and peer cohort
  customerType: string | null;
  // entity_cust_id, held as text because theirs carry codes like 209245-03 and casting one to a number kills the query
  accountNumber?: string | null;
  aliases: string[];
}

export interface CustomerSearchPage {
  customers: CustomerRecord[];
  hasMore: boolean;
}

export interface NudgeDataProvider {
  listCustomers(custIds: number[]): Promise<CustomerRecord[]>;
  searchCustomers(custIds: number[], query: string, offset: number, limit: number): Promise<CustomerSearchPage>;

  getWhispers(custId: number, categories: WhisperCategory[]): Promise<Whisper[]>;

  getRankedWhispers(custId: number, limit: number): Promise<Whisper[]>;

  getRevenueSummary(custId: number): Promise<RevenueFact[]>;

  getTrend(custId: number): Promise<MetricFact[]>;

  // the router strips margin for callers without the Pricing feed, and groups keeps the list to the product groups asked about
  getItems(custId: number, limit: number, sort: ItemSort, groups?: readonly string[] | null): Promise<AccountItem[]>;

  getItemHistory(custId: number, itemCode: string, limit: number): Promise<AccountItem[]>;

  // empty if the invoice is not this account's or does not exist
  getInvoiceLines(custId: number, invoiceNumber: string): Promise<AccountItem[]>;

  // product_nm holds the item code so the category is the only speakable handle
  findItemCategories(custId: number, query: string): Promise<string[]>;

  getCategoryHistory(custId: number, category: string, limit: number): Promise<AccountItem[]>;

  getCategoryItems(custId: number, category: string, limit: number): Promise<ItemRef[]>;

  // a code is matched whole, a prefix by its start and a category by its exact name, over the last 12 months
  getItemTotals(custId: number, match: ItemTotalMatch, value: string, limit: number): Promise<ItemTotalRow>;

  // the same match over the days named, read off the dated sales ledger, since the item table holds annual columns only
  getItemTotalsBetween(
    custId: number,
    match: ItemTotalMatch,
    value: string,
    from: string,
    to: string,
    limit: number,
  ): Promise<ItemTotalRow>;

  // the categories their item table files them under, largest first
  getItemCategoryNames(custId: number): Promise<string[]>;

  getRecentInvoices(custId: number, limit: number): Promise<InvoiceRef[]>;

  getReturns(custId: number, days?: number | null): Promise<MetricFact[]>;

  getReturnsDetail(custId: number, days?: number | null): Promise<ReturnsDetail>;

  getProductGroups(custId: number): Promise<ProductGroup[]>;

  getItemCategories(custId: number, codes: string[]): Promise<Map<string, string>>;

  // data coverage date, e.g "February 2026"
  getAsOf(): Promise<string>;

  getCoverageDate(): Promise<string | null>;

  getDistributorName(): Promise<string | null>;

  // getAsOf caches and stops proving anything after the first call
  ping(): Promise<boolean>;

  getGroupPerformance(custId: number): Promise<GroupPerformanceRow[]>;

  getPriceMethodMix(custId: number): Promise<PriceMethodRow | null>;

  getItemBreadth(custId: number): Promise<ItemBreadthRow | null>;

  getFrequentItems(custId: number, limit: number): Promise<FrequentItemRow[]>;

  getProfitability(custId: number): Promise<ProfitabilityRow | null>;

  // the year before the annual rollup's off the ledger, since their order columns hold one year, ending a year before end where their layer lags
  getPreviousYearOrders(custId: number, end?: string | null): Promise<{ orders: number | null; sales: number | null } | null>;
  // read once and sliced per rep, since a read per rep is slower than the whole
  getOrderCounts(): Promise<OrderCountRow[]>;
  getSalesBetween(from: string, to: string): Promise<WindowSalesRow[]>;
  getQuietBetween(from: string, to: string): Promise<QuietRow[]>;
  getAccountSalesBetween(custId: number, from: string, to: string): Promise<AccountDaysRow>;

  getMonthlySales(custId: number): Promise<MonthlyRow | null>;

  getPeriodLadder(custIds: number[], itemCodes: string[] | null): Promise<PeriodLadder>;

  getPeriodLadderBy(custIds: number[], by: LadderSplit, rankBy: LadderWindow, limit: number): Promise<PeriodLadder>;

  getBookTrend(custIds: number[]): Promise<BookTrend>;

  // the month end their answer layer's annual columns were cut at, null when it matches none of the last four, so a layer answer is dated by its own month
  getLayerDate(): Promise<string | null>;

  getQuarterlySales(custId: number): Promise<QuarterSales[]>;

  getMonthlyByGroup(custId: number): Promise<MonthlyGroupRow[]>;

  getMarginRisk(custId: number): Promise<MarginRiskRow | null>;
  getModelGaps(custId: number, limit: number): Promise<ModelGapRow[]>;

  // from the ledger, since WebCustbySku carries no monthly columns
  getItemsInPeriod(custId: number, days: number, limit: number, sort: ItemSort, direction: ItemRankDirection): Promise<PeriodItemRow[]>;

  getItemsBetween(custId: number, from: string, to: string, limit: number): Promise<PeriodItemRow[]>;

  getOrdersInPeriod(custId: number, days: number): Promise<PeriodOrdersRow | null>;

  getPriceMethodInPeriod(custId: number, days: number): Promise<PriceMethodRow | null>;

  getGroupPerformanceInPeriod(custId: number, days: number): Promise<GroupPerformanceRow[]>;

  getGroupPerformanceBetween(custId: number, from: string, to: string): Promise<GroupPerformanceRow[]>;

  // bought in the year before last half year and not since
  getLapsedItems(custId: number, limit: number, groups?: string[] | null): Promise<LapsedItemRow[]>;

  getReorderPointItems(custId: number): Promise<ReorderPointRow[]>;

  // bounded to lines they actually buy, so the tail is small orders and no empty rows
  getSmallestItems(custId: number, limit: number, sort: ItemSort): Promise<AccountItem[]>;

  // uncapped since a cap before the makers are summed understates a maker spread thin
  getGroupItemCodes(custIds: number[] | null, group: string): Promise<ManufacturerItemRow[]>;
  getPeerGroupItems(custId: number, group: string, limit: number): Promise<PeerGroupItemRow[]>;
  getAccountItemCodes(custId: number): Promise<ManufacturerItemRow[]>;

  listEntityGroups(): Promise<PortfolioGroup[]>;

  getPeerItemGaps(custId: number, limit: number): Promise<PeerItemRow[]>;

  getUnagreedItems(custId: number, limit: number): Promise<UnagreedItemRow[]>;

  // skip steps over ranked rows, and other is the group a gap list excludes
  getPortfolio(
    custIds: number[],
    view: PortfolioView,
    limit: number,
    group?: string,
    skip?: number,
    other?: string,
  ): Promise<PortfolioRow[]>;

  getGroupStops(custIds: number[], limit: number, skip: number): Promise<PortfolioRow[]>;

  listPortfolioGroups(custIds: number[]): Promise<PortfolioGroup[]>;

  // each account's last year summed across the groups, and how many accounts buy any of them
  getGroupLeaders(custIds: number[], groups: string[], limit: number, skip: number): Promise<GroupLeaders>;

  // the items most of the accounts buy across the groups, an item counted once however many groups are read
  getGroupItems(custIds: number[], groups: string[], limit: number, skip: number): Promise<PortfolioRow[]>;

  // empty where the distributor sends no feed
  getOpenQuotes(custIds: number[]): Promise<QuoteRow[]>;

  // the product categories the distributor's wallet share whispers are filed under
  listOpportunityGroups(): Promise<string[]>;

  // the wallet share whispers in those categories across the accounts, one per account and category
  getGroupOpportunities(custIds: number[], categories: string[]): Promise<GroupOpportunityRow[]>;

  // the largest whispers of those kinds across the accounts by gross profit, from their own ranking table where fromRanking is set
  getPlanWhispers(custIds: number[], categories: WhisperCategory[], fromRanking: boolean, limit: number): Promise<PlanWhispers>;
}

export interface PlanWhisperRow {
  custId: number;
  name: string;
  category: string;
  channelId: number;
  channel: string | null;
  product: string | null;
  said: string | null;
  grossProfit: number | null;
  revenue: number | null;
}

export interface PlanWhispers {
  rows: PlanWhisperRow[];
  total: number;
}

// what accounts like this one buy in a product group and this one does not, from the wallet share channel
export interface GroupOpportunityRow {
  custId: number;
  name: string;
  category: string;
  grossProfit: number | null;
  realistic: number | null;
  // read from the sentence, the only place the whisper states them
  bought: number | null;
  couldBuy: number | null;
}

export interface QuoteRow {
  // the feed's own row id, since one account can hold several quotes on the same channel
  id: number;
  custId: number;
  name: string;
  value: number | null;
  // read from the sentence, which is the only place the feed dates a quote
  quotedOn: string | null;
  text: string;
}

// one account's orders counted as invoice and day, the same definition TotalOrders uses, each year cut back from where their data ends
export interface OrderCountRow {
  custId: number;
  name: string;
  ordersNow: number;
  ordersBefore: number;
  orders24: number;
  salesNow: number;
  salesBefore: number;
  lastDay: string | null;
  largestOrder: number | null;
}

export interface PeerGroupItemRow {
  code: string;
  // null where their item data holds only the code
  description: string | null;
  accounts: number;
  theyBuy: boolean;
}

// invoice and day, between two days inclusive
export interface AccountDaysRow {
  sales: number;
  orders: number;
  heldFrom: string | null;
  heldTo: string | null;
}

export interface WindowSalesRow {
  custId: number;
  name: string;
  sales: number;
  orders: number;
  lastDay?: string | null;
}

export interface QuietRow {
  custId: number;
  name: string;
  onRecord: number;
  // net sales inside the span, which is nothing or less, since credits and $0 lines are on the ledger and are not buying
  inSpan: number;
  before: number;
  lastDay: string | null;
}

export interface GroupLeaders {
  rows: PortfolioRow[];
  accounts: number;
}

// a null is dropped, since showing it as zero would claim a figure
export interface PortfolioRow {
  name: string;
  // names repeat across a book and only the id joins two lists or finds the account number
  custId?: number | null;
  // an item's code, since two items can share a description
  code?: string | null;
  rank: number;
  currentSales: number | null;
  previousSales: number | null;
  change: number | null;
  opportunity: number | null;
  accounts: number | null;
  orders?: number | null;
  items?: number | null;
  orderValue?: number | null;
  lastBought?: string | null;
  // gross margin as a fraction
  marginNow?: number | null;
  grossProfit?: number | null;
  grossProfitBefore?: number | null;
  marginBefore?: number | null;
  ordersBefore?: number | null;
  group?: string | null;
  groupBefore?: number | null;
  signals?: number | null;
  quoteValue?: number | null;
  quotedOn?: string | null;
  quotesOpen?: number | null;
  signalsOf?: number | null;
  realistic?: number | null;
  bought?: number | null;
  couldBuy?: number | null;
  // a whisper on a plan for the week: what it is, and its own sentence where that can be served as it stands
  whisperKind?: string | null;
  whisperSaid?: string | null;
  revenueImpact?: number | null;
}
