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
import type {
  CustomerRecord,
  CustomerSearchPage,
  FrequentItemRow,
  ItemTotalMatch,
  ItemTotalRow,
  GroupPerformanceRow,
  ItemBreadthRow,
  LapsedItemRow,
  ManufacturerItemRow,
  MarginRiskRow,
  ModelGapRow,
  MonthlyGroupRow,
  MonthlyRow,
  ProfitabilityRow,
  NudgeDataProvider,
  PeerItemRow,
  PeriodItemRow,
  ItemRankDirection,
  PeriodOrdersRow,
  OrderCountRow,
  WindowSalesRow,
  QuietRow,
  AccountDaysRow,
  PeerGroupItemRow,
  GroupLeaders,
  PortfolioRow,
  PriceMethodRow,
  QuoteRow,
  GroupOpportunityRow,
  PlanWhispers,
  ReorderPointRow,
  UnagreedItemRow,
} from './data-provider';
import type { EntityContext } from './entity-context.service';

// written out by hand so a new interface method fails to compile here, which a proxy would hide
export class RoutingDataProvider implements NudgeDataProvider {
  private readonly byEntity = new Map<number, NudgeDataProvider>();

  constructor(
    private readonly entities: EntityContext,
    private readonly build: (entityId: number) => NudgeDataProvider,
  ) {}

  private get to(): NudgeDataProvider {
    const id = this.entities.current;
    const existing = this.byEntity.get(id);
    if (existing) return existing;
    const made = this.build(id);
    this.byEntity.set(id, made);
    return made;
  }

  listCustomers(custIds: number[]): Promise<CustomerRecord[]> {
    return this.to.listCustomers(custIds);
  }
  searchCustomers(custIds: number[], query: string, offset: number, limit: number): Promise<CustomerSearchPage> {
    return this.to.searchCustomers(custIds, query, offset, limit);
  }
  getWhispers(custId: number, categories: WhisperCategory[]): Promise<Whisper[]> {
    return this.to.getWhispers(custId, categories);
  }
  getRankedWhispers(custId: number, limit: number): Promise<Whisper[]> {
    return this.to.getRankedWhispers(custId, limit);
  }
  getRevenueSummary(custId: number): Promise<RevenueFact[]> {
    return this.to.getRevenueSummary(custId);
  }
  getTrend(custId: number): Promise<MetricFact[]> {
    return this.to.getTrend(custId);
  }
  getItems(custId: number, limit: number, sort: ItemSort, groups: readonly string[] | null = null): Promise<AccountItem[]> {
    return this.to.getItems(custId, limit, sort, groups);
  }
  getItemHistory(custId: number, itemCode: string, limit: number): Promise<AccountItem[]> {
    return this.to.getItemHistory(custId, itemCode, limit);
  }
  getInvoiceLines(custId: number, invoiceNumber: string): Promise<AccountItem[]> {
    return this.to.getInvoiceLines(custId, invoiceNumber);
  }
  findItemCategories(custId: number, query: string): Promise<string[]> {
    return this.to.findItemCategories(custId, query);
  }
  getCategoryHistory(custId: number, category: string, limit: number): Promise<AccountItem[]> {
    return this.to.getCategoryHistory(custId, category, limit);
  }
  getCategoryItems(custId: number, category: string, limit: number): Promise<ItemRef[]> {
    return this.to.getCategoryItems(custId, category, limit);
  }
  getItemTotals(custId: number, match: ItemTotalMatch, value: string, limit: number): Promise<ItemTotalRow> {
    return this.to.getItemTotals(custId, match, value, limit);
  }
  getItemTotalsBetween(
    custId: number,
    match: ItemTotalMatch,
    value: string,
    from: string,
    to: string,
    limit: number,
  ): Promise<ItemTotalRow> {
    return this.to.getItemTotalsBetween(custId, match, value, from, to, limit);
  }
  getItemCategoryNames(custId: number): Promise<string[]> {
    return this.to.getItemCategoryNames(custId);
  }
  getRecentInvoices(custId: number, limit: number): Promise<InvoiceRef[]> {
    return this.to.getRecentInvoices(custId, limit);
  }
  getReturns(custId: number, days?: number | null): Promise<MetricFact[]> {
    return this.to.getReturns(custId, days);
  }
  getReturnsDetail(custId: number, days?: number | null): Promise<ReturnsDetail> {
    return this.to.getReturnsDetail(custId, days);
  }
  getProductGroups(custId: number): Promise<ProductGroup[]> {
    return this.to.getProductGroups(custId);
  }
  getItemCategories(custId: number, codes: string[]): Promise<Map<string, string>> {
    return this.to.getItemCategories(custId, codes);
  }
  getAsOf(): Promise<string> {
    return this.to.getAsOf();
  }
  getCoverageDate(): Promise<string | null> {
    return this.to.getCoverageDate();
  }
  getDistributorName(): Promise<string | null> {
    return this.to.getDistributorName();
  }
  ping(): Promise<boolean> {
    return this.to.ping();
  }
  getGroupPerformance(custId: number): Promise<GroupPerformanceRow[]> {
    return this.to.getGroupPerformance(custId);
  }
  getPriceMethodMix(custId: number): Promise<PriceMethodRow | null> {
    return this.to.getPriceMethodMix(custId);
  }
  getItemBreadth(custId: number): Promise<ItemBreadthRow | null> {
    return this.to.getItemBreadth(custId);
  }
  getFrequentItems(custId: number, limit: number): Promise<FrequentItemRow[]> {
    return this.to.getFrequentItems(custId, limit);
  }
  getProfitability(custId: number): Promise<ProfitabilityRow | null> {
    return this.to.getProfitability(custId);
  }
  getPreviousYearOrders(custId: number, end?: string | null): Promise<{ orders: number | null; sales: number | null } | null> {
    return this.to.getPreviousYearOrders(custId, end);
  }
  getOrderCounts(): Promise<OrderCountRow[]> {
    return this.to.getOrderCounts();
  }
  getSalesBetween(from: string, to: string): Promise<WindowSalesRow[]> {
    return this.to.getSalesBetween(from, to);
  }

  getQuietBetween(from: string, to: string): Promise<QuietRow[]> {
    return this.to.getQuietBetween(from, to);
  }
  getAccountSalesBetween(custId: number, from: string, to: string): Promise<AccountDaysRow> {
    return this.to.getAccountSalesBetween(custId, from, to);
  }
  getPeerGroupItems(custId: number, group: string, limit: number): Promise<PeerGroupItemRow[]> {
    return this.to.getPeerGroupItems(custId, group, limit);
  }
  getMonthlySales(custId: number): Promise<MonthlyRow | null> {
    return this.to.getMonthlySales(custId);
  }
  getPeriodLadder(custIds: number[], itemCodes: string[] | null): Promise<PeriodLadder> {
    return this.to.getPeriodLadder(custIds, itemCodes);
  }
  getPeriodLadderBy(custIds: number[], by: LadderSplit, rankBy: LadderWindow, limit: number): Promise<PeriodLadder> {
    return this.to.getPeriodLadderBy(custIds, by, rankBy, limit);
  }
  getBookTrend(custIds: number[]): Promise<BookTrend> {
    return this.to.getBookTrend(custIds);
  }
  getLayerDate(): Promise<string | null> {
    return this.to.getLayerDate();
  }
  getQuarterlySales(custId: number): Promise<QuarterSales[]> {
    return this.to.getQuarterlySales(custId);
  }
  getMonthlyByGroup(custId: number): Promise<MonthlyGroupRow[]> {
    return this.to.getMonthlyByGroup(custId);
  }
  getMarginRisk(custId: number): Promise<MarginRiskRow | null> {
    return this.to.getMarginRisk(custId);
  }
  getModelGaps(custId: number, limit: number): Promise<ModelGapRow[]> {
    return this.to.getModelGaps(custId, limit);
  }
  getItemsInPeriod(custId: number, days: number, limit: number, sort: ItemSort, direction: ItemRankDirection): Promise<PeriodItemRow[]> {
    return this.to.getItemsInPeriod(custId, days, limit, sort, direction);
  }
  getItemsBetween(custId: number, from: string, to: string, limit: number): Promise<PeriodItemRow[]> {
    return this.to.getItemsBetween(custId, from, to, limit);
  }
  getOrdersInPeriod(custId: number, days: number): Promise<PeriodOrdersRow | null> {
    return this.to.getOrdersInPeriod(custId, days);
  }
  getPriceMethodInPeriod(custId: number, days: number): Promise<PriceMethodRow | null> {
    return this.to.getPriceMethodInPeriod(custId, days);
  }
  getGroupPerformanceInPeriod(custId: number, days: number): Promise<GroupPerformanceRow[]> {
    return this.to.getGroupPerformanceInPeriod(custId, days);
  }
  getGroupPerformanceBetween(custId: number, from: string, to: string): Promise<GroupPerformanceRow[]> {
    return this.to.getGroupPerformanceBetween(custId, from, to);
  }
  getLapsedItems(custId: number, limit: number, groups?: string[] | null): Promise<LapsedItemRow[]> {
    return this.to.getLapsedItems(custId, limit, groups);
  }
  getReorderPointItems(custId: number): Promise<ReorderPointRow[]> {
    return this.to.getReorderPointItems(custId);
  }
  getSmallestItems(custId: number, limit: number, sort: ItemSort): Promise<AccountItem[]> {
    return this.to.getSmallestItems(custId, limit, sort);
  }
  getGroupItemCodes(custIds: number[] | null, group: string): Promise<ManufacturerItemRow[]> {
    return this.to.getGroupItemCodes(custIds, group);
  }
  getAccountItemCodes(custId: number): Promise<ManufacturerItemRow[]> {
    return this.to.getAccountItemCodes(custId);
  }
  listEntityGroups(): Promise<PortfolioGroup[]> {
    return this.to.listEntityGroups();
  }
  getPeerItemGaps(custId: number, limit: number): Promise<PeerItemRow[]> {
    return this.to.getPeerItemGaps(custId, limit);
  }
  getUnagreedItems(custId: number, limit: number): Promise<UnagreedItemRow[]> {
    return this.to.getUnagreedItems(custId, limit);
  }
  getPortfolio(
    custIds: number[],
    view: PortfolioView,
    limit: number,
    group?: string,
    skip?: number,
    other?: string,
  ): Promise<PortfolioRow[]> {
    return this.to.getPortfolio(custIds, view, limit, group, skip, other);
  }
  getGroupLeaders(custIds: number[], groups: string[], limit: number, skip: number): Promise<GroupLeaders> {
    return this.to.getGroupLeaders(custIds, groups, limit, skip);
  }
  getGroupItems(custIds: number[], groups: string[], limit: number, skip: number): Promise<PortfolioRow[]> {
    return this.to.getGroupItems(custIds, groups, limit, skip);
  }
  getGroupStops(custIds: number[], limit: number, skip: number): Promise<PortfolioRow[]> {
    return this.to.getGroupStops(custIds, limit, skip);
  }
  listPortfolioGroups(custIds: number[]): Promise<PortfolioGroup[]> {
    return this.to.listPortfolioGroups(custIds);
  }
  getOpenQuotes(custIds: number[]): Promise<QuoteRow[]> {
    return this.to.getOpenQuotes(custIds);
  }
  getPlanWhispers(custIds: number[], categories: WhisperCategory[], fromRanking: boolean, limit: number): Promise<PlanWhispers> {
    return this.to.getPlanWhispers(custIds, categories, fromRanking, limit);
  }
  listOpportunityGroups(): Promise<string[]> {
    return this.to.listOpportunityGroups();
  }
  getGroupOpportunities(custIds: number[], categories: string[]): Promise<GroupOpportunityRow[]> {
    return this.to.getGroupOpportunities(custIds, categories);
  }

  async close(): Promise<void> {
    await Promise.all(
      [...this.byEntity.values()].map((p) => ('close' in p ? (p as { close(): Promise<void> }).close() : Promise.resolve())),
    );
    this.byEntity.clear();
  }
}
