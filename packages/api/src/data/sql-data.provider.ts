import sql from 'mssql';
import { Logger } from '@nestjs/common';
import type { BookTrend, LadderSplit, LadderWindow, PeriodLadder, QuarterSales } from '@nudge/shared';
import type {
  AccountItem,
  InvoiceRef,
  ItemRef,
  ItemSort,
  MetricFact,
  PortfolioGroup,
  PortfolioView,
  ProductGroup,
  RevenueFact,
  Whisper,
  WhisperCategory,
} from '@nudge/shared';
import type {
  ManufacturerItemRow,
  CustomerRecord,
  CustomerSearchPage,
  FrequentItemRow,
  GroupPerformanceRow,
  ItemBreadthRow,
  LapsedItemRow,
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
  ItemTotalMatch,
  ItemTotalRow,
} from './data-provider';
import type { ReturnsDetail } from './returns-facts';
import type { Scoped } from './sql/sql-values';
import * as bookReads from './sql/book-reads';
import * as bookWhisperReads from './sql/book-whisper-reads';
import * as customerReads from './sql/customer-reads';
import * as groupReads from './sql/group-reads';
import * as historyReads from './sql/history-reads';
import * as itemReads from './sql/item-reads';
import * as periodReads from './sql/period-reads';
import * as pricingReads from './sql/pricing-reads';
import * as recommendationReads from './sql/recommendation-reads';
import * as returnsReads from './sql/returns-reads';
import * as revenueReads from './sql/revenue-reads';
import * as whisperReads from './sql/whisper-reads';

export { aliasesFor } from './sql/customer-reads';
export { ID_BATCH } from './sql/sql-values';

export interface SqlConfig {
  server: string;
  database: string;
  user: string;
  password: string;
  entityId: number;
  trustServerCertificate?: boolean;
  poolMax?: number;
}

// at 5 throughput flattens at about 5 questions a second however many ask at once, at 20 it reaches about 21 and at 40 about 50
export const DEFAULT_POOL_MAX = 20;

// a request past its time limit, and a connection dropped or closed under it
export const RETRIED_CODES: ReadonlySet<string> = new Set(['ETIMEOUT', 'ECONNRESET', 'ESOCKET', 'ECONNCLOSED']);

const sqlLogger = new Logger('sql');

// read-only: plain parameterised SELECTs, no writes, no DDL and no model-generated SQL
export class SqlDataProvider implements NudgeDataProvider {
  private pool: sql.ConnectionPool | null = null;
  private connecting: Promise<sql.ConnectionPool> | null = null;
  private layerDateCache: { at: number; date: string | null } | null = null;
  private layerDateReading: Promise<string | null> | null = null;
  private maxDateCache: { at: number; date: Date | null } | null = null;
  private distributorNameCache: string | null | undefined = undefined;

  constructor(private readonly cfg: SqlConfig) {}

  // everything goes through here so no new query can leave out the entity filter
  private scoped(pool: sql.ConnectionPool, retry = true): sql.Request {
    const req = pool.request().input('entityId', sql.Int, this.cfg.entityId);
    if (!retry) return req;
    const first = req.query.bind(req) as (command: string) => Promise<sql.IResult<unknown>>;
    // a read that stalls past the limit or loses its connection runs once more, which is safe because every read is a SELECT
    req.query = (async (command: string) => {
      try {
        return await first(command);
      } catch (e) {
        const code = (e as { code?: string }).code ?? '';
        if (!RETRIED_CODES.has(code)) throw e;
        sqlLogger.warn(`a read failed with ${code}, running it once more`);
        const again = this.scoped(await this.connect(), false);
        Object.assign(again.parameters, req.parameters);
        return again.query(command);
      }
    }) as typeof req.query;
    return req;
  }

  // what every query module is handed in place of a pool, so scoped() stays the one place a request is made
  private readonly reads: Scoped = async () => this.scoped(await this.connect());

  private async connect(): Promise<sql.ConnectionPool> {
    if (this.pool?.connected) return this.pool;
    if (this.connecting) return this.connecting;
    // share one in-flight connect between concurrent callers, otherwise two queries on a cold pool each open their own and orphan all but the last
    this.connecting = this.open().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async open(): Promise<sql.ConnectionPool> {
    this.pool = await new sql.ConnectionPool({
      server: this.cfg.server,
      database: this.cfg.database,
      user: this.cfg.user,
      password: this.cfg.password,
      options: {
        encrypt: true,
        trustServerCertificate: this.cfg.trustServerCertificate ?? true,
      },
      pool: { max: this.cfg.poolMax ?? DEFAULT_POOL_MAX, min: 1, idleTimeoutMillis: 30_000 },
      requestTimeout: 20_000,
      // this is what an outage waits on, and at the 15s default a dropped connection is 17s of silence
      connectionTimeout: 5_000,
    }).connect();
    return this.pool;
  }

  async close(): Promise<void> {
    await this.pool?.close();
    this.pool = null;
  }

  listCustomers(custIds: number[]): Promise<CustomerRecord[]> {
    return customerReads.listCustomers(this.reads, custIds);
  }

  searchCustomers(custIds: number[], query: string, offset: number, limit: number): Promise<CustomerSearchPage> {
    return customerReads.searchCustomers(this.reads, custIds, query, offset, limit);
  }

  getPortfolio(
    custIds: number[],
    view: PortfolioView,
    limit: number,
    group?: string,
    skip?: number,
    other?: string,
  ): Promise<PortfolioRow[]> {
    return bookReads.getPortfolio(this.reads, custIds, view, limit, group, skip, other);
  }

  getGroupLeaders(custIds: number[], groups: string[], limit: number, skip: number): Promise<GroupLeaders> {
    return bookReads.getGroupLeaders(this.reads, custIds, groups, limit, skip);
  }

  getGroupItems(custIds: number[], groups: string[], limit: number, skip: number): Promise<PortfolioRow[]> {
    return bookReads.getGroupItems(this.reads, custIds, groups, limit, skip);
  }

  getGroupStops(custIds: number[], limit: number, skip: number): Promise<PortfolioRow[]> {
    return bookReads.getGroupStops(this.reads, custIds, limit, skip);
  }

  getOpenQuotes(custIds: number[]): Promise<QuoteRow[]> {
    return bookWhisperReads.getOpenQuotes(this.reads, custIds);
  }

  listOpportunityGroups(): Promise<string[]> {
    return bookWhisperReads.listOpportunityGroups(this.reads);
  }

  getGroupOpportunities(custIds: number[], categories: string[]): Promise<GroupOpportunityRow[]> {
    return bookWhisperReads.getGroupOpportunities(this.reads, custIds, categories);
  }

  getPlanWhispers(custIds: number[], categories: WhisperCategory[], fromRanking: boolean, limit: number): Promise<PlanWhispers> {
    return bookWhisperReads.getPlanWhispers(this.reads, custIds, categories, fromRanking, limit);
  }

  listPortfolioGroups(custIds: number[]): Promise<PortfolioGroup[]> {
    return bookReads.listPortfolioGroups(this.reads, custIds);
  }

  getWhispers(custId: number, categories: WhisperCategory[]): Promise<Whisper[]> {
    return whisperReads.getWhispers(this.reads, () => this.getAsOf(), custId, categories);
  }

  getReorderPointItems(custId: number): Promise<ReorderPointRow[]> {
    return whisperReads.getReorderPointItems(this.reads, custId);
  }

  getRankedWhispers(custId: number, limit: number): Promise<Whisper[]> {
    return whisperReads.getRankedWhispers(this.reads, () => this.getAsOf(), custId, limit);
  }

  getRevenueSummary(custId: number): Promise<RevenueFact[]> {
    return revenueReads.getRevenueSummary(this.reads, custId);
  }

  getTrend(custId: number): Promise<MetricFact[]> {
    return revenueReads.getTrend(this.reads, custId);
  }

  getItems(custId: number, limit: number, sort: ItemSort, groups?: readonly string[] | null): Promise<AccountItem[]> {
    return itemReads.getItems(this.reads, custId, limit, sort, groups);
  }

  getSmallestItems(custId: number, limit: number, sort: ItemSort): Promise<AccountItem[]> {
    return itemReads.getSmallestItems(this.reads, custId, limit, sort);
  }

  getPeerGroupItems(custId: number, group: string, limit: number): Promise<PeerGroupItemRow[]> {
    return recommendationReads.getPeerGroupItems(this.reads, custId, group, limit);
  }

  getGroupItemCodes(custIds: number[] | null, group: string): Promise<ManufacturerItemRow[]> {
    return recommendationReads.getGroupItemCodes(this.reads, custIds, group);
  }

  getAccountItemCodes(custId: number): Promise<ManufacturerItemRow[]> {
    return recommendationReads.getAccountItemCodes(this.reads, custId);
  }

  listEntityGroups(): Promise<PortfolioGroup[]> {
    return bookReads.listEntityGroups(this.reads);
  }

  getItemHistory(custId: number, itemCode: string, limit: number): Promise<AccountItem[]> {
    return historyReads.getItemHistory(this.reads, custId, itemCode, limit);
  }

  getInvoiceLines(custId: number, invoiceNumber: string): Promise<AccountItem[]> {
    return historyReads.getInvoiceLines(this.reads, custId, invoiceNumber);
  }

  findItemCategories(custId: number, query: string): Promise<string[]> {
    return historyReads.findItemCategories(this.reads, custId, query);
  }

  getCategoryHistory(custId: number, category: string, limit: number): Promise<AccountItem[]> {
    return historyReads.getCategoryHistory(this.reads, custId, category, limit);
  }

  getCategoryItems(custId: number, category: string, limit: number): Promise<ItemRef[]> {
    return historyReads.getCategoryItems(this.reads, custId, category, limit);
  }

  getItemTotals(custId: number, match: ItemTotalMatch, value: string, limit: number): Promise<ItemTotalRow> {
    return historyReads.getItemTotals(this.reads, custId, match, value, limit);
  }

  getItemTotalsBetween(
    custId: number,
    match: ItemTotalMatch,
    value: string,
    from: string,
    to: string,
    limit: number,
  ): Promise<ItemTotalRow> {
    return historyReads.getItemTotalsBetween(this.reads, custId, match, value, from, to, limit);
  }

  getItemCategoryNames(custId: number): Promise<string[]> {
    return historyReads.getItemCategoryNames(this.reads, custId);
  }

  getRecentInvoices(custId: number, limit: number): Promise<InvoiceRef[]> {
    return historyReads.getRecentInvoices(this.reads, custId, limit);
  }

  getReturns(custId: number, days?: number | null): Promise<MetricFact[]> {
    return returnsReads.getReturns(this.reads, custId, days);
  }

  getReturnsDetail(custId: number, days?: number | null): Promise<ReturnsDetail> {
    return returnsReads.getReturnsDetail(this.reads, custId, days);
  }

  getProductGroups(custId: number): Promise<ProductGroup[]> {
    return groupReads.getProductGroups(this.reads, custId);
  }

  getItemCategories(custId: number, codes: string[]): Promise<Map<string, string>> {
    return whisperReads.getItemCategories(this.reads, custId, codes);
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  async ping(): Promise<boolean> {
    const pool = await this.connect();
    await this.scoped(pool).query('SELECT 1 AS ok');
    return true;
  }

  async getAsOf(): Promise<string> {
    const d = await this.maxDate();
    return d ? d.toLocaleString('en-GB', { month: 'long', year: 'numeric' }) : 'the latest load';
  }

  // the month end their annual columns were cut at, which carry no date of their own: the one where the ledger's 365 days match five accounts to the dollar
  async getLayerDate(): Promise<string | null> {
    const held = this.layerDateCache;
    if (held && Date.now() - held.at < LAYER_DATE_TTL_MS) return held.date;
    this.layerDateReading ??= this.readLayerDate().finally(() => {
      this.layerDateReading = null;
    });
    return this.layerDateReading;
  }

  private async readLayerDate(): Promise<string | null> {
    const date = (await this.layerMonthAmong(0, 3)) ?? (await this.layerMonthAmong(4, 12));
    this.layerDateCache = { at: Date.now(), date };
    return date;
  }

  private async layerMonthAmong(from: number, to: number): Promise<string | null> {
    const pool = await this.connect();
    const r = await this.scoped(pool)
      .input('from', sql.Int, from)
      .input('to', sql.Int, to)
      .query<{ n: number; d: string; layer: number; ledger: number | null }>(
        `WITH a AS (SELECT TOP 1 MaxDate AS m FROM dbo.SrcMaxDate WHERE entity_id = @entityId),
              s AS (SELECT TOP 5 r.SystemCustID AS cust_id, CAST(r.CurrentAnnualSales AS float) AS layer
                      FROM dbo.NudgeRevenueTable r
                     WHERE r.Entity = @entityId AND r.CurrentAnnualSales > 0
                     ORDER BY CAST(r.CurrentAnnualSales AS float) DESC, r.SystemCustID),
              k AS (SELECT v.n, EOMONTH(a.m, -v.n) AS d
                      FROM a CROSS JOIN (VALUES (0), (1), (2), (3), (4), (5), (6), (7), (8), (9), (10), (11), (12)) v(n)
                     WHERE v.n BETWEEN @from AND @to)
         SELECT k.n, CONVERT(char(10), k.d, 120) AS d, s.layer,
                (SELECT SUM(h.sales_amt) FROM dbo.MainSlsHist h
                  WHERE h.entity_id = @entityId AND h.cust_id = s.cust_id
                    AND h.invoice_dt > DATEADD(day, -365, k.d) AND h.invoice_dt <= k.d) AS ledger
           FROM k CROSS JOIN s`,
      );
    const ends = [...new Set(r.recordset.map((row) => Number(row.n)))].sort((x, y) => x - y);
    // every one of the five has to agree, since one account matching by chance would put a month on figures it does not describe
    return (
      ends
        .map((n) => r.recordset.filter((row) => Number(row.n) === n))
        .find((rows) => rows.length > 0 && rows.every((row) => Math.abs(Number(row.layer) - Number(row.ledger ?? 0)) < 1))?.[0]
        ?.d.trim() ?? null
    );
  }

  async getCoverageDate(): Promise<string | null> {
    const d = await this.maxDate();
    return d ? d.toISOString().slice(0, 10) : null;
  }

  async getDistributorName(): Promise<string | null> {
    if (this.distributorNameCache !== undefined) return this.distributorNameCache;
    const pool = await this.connect();
    const r = await this.scoped(pool).query<{ name: string | null }>(
      'SELECT TOP 1 entity_nm AS name FROM dbo.MainEntLst WHERE entity_id = @entityId',
    );
    this.distributorNameCache = String(r.recordset[0]?.name ?? '').trim() || null;
    return this.distributorNameCache;
  }

  // every window is measured back from where their data ends, never from today, and held only briefly because their load moves it while the process runs
  private async maxDate(): Promise<Date | null> {
    const held = this.maxDateCache;
    if (held && Date.now() - held.at < (held.date ? MAX_DATE_TTL_MS : MISSING_MAX_DATE_TTL_MS)) return held.date;
    const pool = await this.connect();
    const r = await this.scoped(pool).query<{ MaxDate: Date | null }>(
      'SELECT TOP 1 MaxDate FROM dbo.SrcMaxDate WHERE entity_id = @entityId',
    );
    const d = r.recordset[0]?.MaxDate;
    this.maxDateCache = { at: Date.now(), date: d ? new Date(d) : null };
    return this.maxDateCache.date;
  }

  getGroupPerformance(custId: number): Promise<GroupPerformanceRow[]> {
    return groupReads.getGroupPerformance(this.reads, custId);
  }

  getPriceMethodMix(custId: number): Promise<PriceMethodRow | null> {
    return pricingReads.getPriceMethodMix(this.reads, custId);
  }

  getItemBreadth(custId: number): Promise<ItemBreadthRow | null> {
    return revenueReads.getItemBreadth(this.reads, custId);
  }

  getFrequentItems(custId: number, limit: number): Promise<FrequentItemRow[]> {
    return itemReads.getFrequentItems(this.reads, custId, limit);
  }

  getQuarterlySales(custId: number): Promise<QuarterSales[]> {
    return periodReads.getQuarterlySales(this.reads, custId);
  }

  getBookTrend(custIds: number[]): Promise<BookTrend> {
    return periodReads.getBookTrend(this.reads, custIds);
  }

  getPeriodLadder(custIds: number[], itemCodes: string[] | null): Promise<PeriodLadder> {
    return periodReads.getPeriodLadder(this.reads, custIds, itemCodes);
  }

  getPeriodLadderBy(custIds: number[], by: LadderSplit, rankBy: LadderWindow, limit: number): Promise<PeriodLadder> {
    return periodReads.getPeriodLadderBy(this.reads, custIds, by, rankBy, limit);
  }

  getMonthlySales(custId: number): Promise<MonthlyRow | null> {
    return periodReads.getMonthlySales(this.reads, custId);
  }

  getMonthlyByGroup(custId: number): Promise<MonthlyGroupRow[]> {
    return periodReads.getMonthlyByGroup(this.reads, custId);
  }

  getMarginRisk(custId: number): Promise<MarginRiskRow | null> {
    return pricingReads.getMarginRisk(this.reads, custId);
  }

  getItemsInPeriod(custId: number, days: number, limit: number, sort: ItemSort, direction: ItemRankDirection): Promise<PeriodItemRow[]> {
    return itemReads.getItemsInPeriod(this.reads, custId, days, limit, sort, direction);
  }

  getItemsBetween(custId: number, from: string, to: string, limit: number): Promise<PeriodItemRow[]> {
    return itemReads.getItemsBetween(this.reads, custId, from, to, limit);
  }

  getOrdersInPeriod(custId: number, days: number): Promise<PeriodOrdersRow | null> {
    return periodReads.getOrdersInPeriod(this.reads, custId, days);
  }

  getProfitability(custId: number): Promise<ProfitabilityRow | null> {
    return revenueReads.getProfitability(this.reads, custId);
  }

  getPreviousYearOrders(custId: number, end?: string | null): Promise<{ orders: number | null; sales: number | null } | null> {
    return revenueReads.getPreviousYearOrders(this.reads, custId, end);
  }

  getOrderCounts(): Promise<OrderCountRow[]> {
    return bookReads.getOrderCounts(this.reads);
  }

  getSalesBetween(from: string, to: string): Promise<WindowSalesRow[]> {
    return bookReads.getSalesBetween(this.reads, from, to);
  }

  getQuietBetween(from: string, to: string): Promise<QuietRow[]> {
    return bookReads.getQuietBetween(this.reads, from, to);
  }

  getAccountSalesBetween(custId: number, from: string, to: string): Promise<AccountDaysRow> {
    return periodReads.getAccountSalesBetween(this.reads, custId, from, to);
  }

  getPriceMethodInPeriod(custId: number, days: number): Promise<PriceMethodRow | null> {
    return pricingReads.getPriceMethodInPeriod(this.reads, custId, days);
  }

  getGroupPerformanceInPeriod(custId: number, days: number): Promise<GroupPerformanceRow[]> {
    return groupReads.getGroupPerformanceInPeriod(this.reads, custId, days);
  }

  getGroupPerformanceBetween(custId: number, from: string, to: string): Promise<GroupPerformanceRow[]> {
    return groupReads.getGroupPerformanceBetween(this.reads, custId, from, to);
  }

  getLapsedItems(custId: number, limit: number, groups?: string[] | null): Promise<LapsedItemRow[]> {
    return itemReads.getLapsedItems(this.reads, custId, limit, groups ?? null);
  }

  getPeerItemGaps(custId: number, limit: number): Promise<PeerItemRow[]> {
    return pricingReads.getPeerItemGaps(this.reads, custId, limit);
  }

  getUnagreedItems(custId: number, limit: number): Promise<UnagreedItemRow[]> {
    return pricingReads.getUnagreedItems(this.reads, custId, limit);
  }

  getModelGaps(custId: number, limit: number): Promise<ModelGapRow[]> {
    return pricingReads.getModelGaps(this.reads, custId, limit);
  }
}

const LAYER_DATE_TTL_MS = 6 * 60 * 60 * 1000;
// a one-row read, so ten minutes costs nothing and keeps a label no more than ten minutes behind the figures SQL anchors for itself
const MAX_DATE_TTL_MS = 10 * 60 * 1000;
const MISSING_MAX_DATE_TTL_MS = 60 * 1000;
