import { Inject, Injectable } from '@nestjs/common';
import type {
  AccountComparison,
  AccountItemList,
  AccountMetrics,
  BookTrend,
  CustomerRef,
  GroupPerformanceList,
  LadderSplit,
  LadderWindow,
  ManufacturerPool,
  MetricFact,
  QuartersAsked,
  PeriodSummary,
  PermissionScope,
  PortfolioResult,
  PriceMethodMix,
  PricingRisk,
  ProductGroupList,
  QuoteOrder,
  RecommendationBundle,
  RevenueSummary,
  WhisperBundle,
} from '@nudge/shared';
import { CacheService } from '../cache/cache.service';
import { DATA_PROVIDER } from '../data/data-provider';
import type { NudgeDataProvider } from '../data/data-provider';
import type { AnalysisAsk } from '../data/book-analysis';
import type {
  GroupPerformanceRequest,
  HistoryRequest,
  HistoryResult,
  ItemRequest,
  MetricRequest,
  PeriodRequest,
  PortfolioRequest,
  ProductGroupRequest,
  ReturnsRequest,
  RevenueRequest,
  ToolRequest,
} from './tool-requests';
import { ToolContext } from './tool-context';
import { GroupTools } from './group-tools';
import { RevenueTools } from './revenue-tools';
import { PeriodTools } from './period-tools';
import { ItemTools } from './item-tools';
import { HistoryTools } from './history-tools';
import { ReturnsTools } from './returns-tools';
import { PricingTools } from './pricing-tools';
import { RecommendationTools } from './recommendation-tools';
import { PortfolioFeeds } from './portfolio-feeds';
import { PortfolioRanges } from './portfolio-ranges';
import { PortfolioTools } from './portfolio-tools';
import { BriefingTools } from './briefing-tools';

export {
  BRIEFING_MAX,
  BRIEFING_TOP_N,
  FEED_TOP_N,
  HISTORY_LIMIT,
  IDENTITY_GROUPS,
  ITEM_TOP_N,
  PORTFOLIO_MAX,
  PORTFOLIO_TOP_N,
} from './tool-limits';
export type {
  GroupPerformanceRequest,
  HistoryRequest,
  HistoryResult,
  ItemRequest,
  MetricRequest,
  PeriodRequest,
  PortfolioRequest,
  ProductGroupRequest,
  ReturnsRequest,
  RevenueRequest,
  ToolRequest,
} from './tool-requests';
export { datedTrend } from './revenue-tools';
export { lapsedSpan, recentlyQuiet } from './item-tools';
export { twelveMonths } from './portfolio-ranges';
export { runsTo } from './tool-context';

@Injectable()
export class SalesToolRouter {
  private readonly groupTools: GroupTools;
  private readonly revenueTools: RevenueTools;
  private readonly periodTools: PeriodTools;
  private readonly itemTools: ItemTools;
  private readonly historyTools: HistoryTools;
  private readonly returnsTools: ReturnsTools;
  private readonly pricingTools: PricingTools;
  private readonly recommendationTools: RecommendationTools;
  private readonly feedTools: PortfolioFeeds;
  private readonly portfolioTools: PortfolioTools;
  private readonly briefingTools: BriefingTools;

  constructor(
    @Inject(DATA_PROVIDER) private readonly data: NudgeDataProvider,
    cache: CacheService,
  ) {
    const ctx = new ToolContext(data, cache);
    this.groupTools = new GroupTools(ctx);
    this.revenueTools = new RevenueTools(ctx, this.groupTools);
    this.periodTools = new PeriodTools(ctx, this.revenueTools);
    this.itemTools = new ItemTools(ctx);
    this.historyTools = new HistoryTools(ctx);
    this.returnsTools = new ReturnsTools(ctx);
    this.pricingTools = new PricingTools(ctx);
    this.recommendationTools = new RecommendationTools(ctx);
    this.feedTools = new PortfolioFeeds(ctx);
    const rangeTools = new PortfolioRanges(ctx);
    this.portfolioTools = new PortfolioTools(ctx, this.feedTools, rangeTools);
    this.briefingTools = new BriefingTools(ctx);
  }

  run(req: ToolRequest): Promise<WhisperBundle> {
    return this.briefingTools.run(req);
  }

  runRevenue(req: RevenueRequest): Promise<RevenueSummary> {
    return this.revenueTools.runRevenue(req);
  }

  runQuarterly(req: { customer: CustomerRef; scope: PermissionScope; only?: QuartersAsked | null }): Promise<AccountMetrics> {
    return this.periodTools.runQuarterly(req);
  }

  runBookTrend(scope: PermissionScope): Promise<{ trend: BookTrend; asOf: string; allowed: boolean }> {
    return this.portfolioTools.runBookTrend(scope);
  }

  runPeriodLadder(req: {
    scope: PermissionScope;
    customer: CustomerRef | null;
    windows: readonly LadderWindow[];
    measures: ReadonlyArray<'sales' | 'units' | 'orders'>;
    itemCodes?: string[] | null;
    by?: LadderSplit;
  }): Promise<AccountMetrics> {
    return this.periodTools.runPeriodLadder(req);
  }

  runMarginByMonth(req: { customer: CustomerRef; scope: PermissionScope }): Promise<AccountMetrics> {
    return this.periodTools.runMarginByMonth(req);
  }

  runMonthByMonth(req: { customer: CustomerRef; scope: PermissionScope; months: number }): Promise<AccountMetrics> {
    return this.periodTools.runMonthByMonth(req);
  }

  runTrend(req: MetricRequest): Promise<AccountMetrics> {
    return this.revenueTools.runTrend(req);
  }

  runItems(req: ItemRequest): Promise<AccountItemList> {
    return this.itemTools.runItems(req);
  }

  async coverageDate(): Promise<string | null> {
    return this.data.getCoverageDate();
  }

  runAccountDays(req: {
    customer: CustomerRef;
    scope: PermissionScope;
    from: string;
    to: string;
    said: string;
  }): Promise<{ facts: MetricFact[]; asOf: string; heldFrom: string | null; heldTo: string | null } | null> {
    return this.periodTools.runAccountDays(req);
  }

  async distributorName(): Promise<string | null> {
    try {
      return await this.data.getDistributorName();
    } catch {
      return null;
    }
  }

  async asOf(): Promise<string> {
    return this.data.getAsOf();
  }

  entityGroupNames(): Promise<string[]> {
    return this.groupTools.entityGroupNames();
  }

  gapGroupNames(customer: CustomerRef, scope: PermissionScope): Promise<string[]> {
    return this.groupTools.gapGroupNames(customer, scope);
  }

  runRecommendation(req: {
    customer: CustomerRef;
    scope: PermissionScope;
    groupQuery: string | null;
    application?: string | null;
    productAsked?: string | null;
  }): Promise<RecommendationBundle> {
    return this.recommendationTools.runRecommendation(req);
  }

  runManufacturerPool(req: { scope: PermissionScope; groupQuery: string }): Promise<ManufacturerPool> {
    return this.recommendationTools.runManufacturerPool(req);
  }

  runHistory(req: HistoryRequest): Promise<HistoryResult> {
    return this.historyTools.runHistory(req);
  }

  runReturns(req: ReturnsRequest): Promise<AccountMetrics> {
    return this.returnsTools.runReturns(req);
  }

  runProductGroups(req: ProductGroupRequest): Promise<ProductGroupList> {
    return this.groupTools.runProductGroups(req);
  }

  runPortfolio(req: PortfolioRequest): Promise<PortfolioResult> {
    return this.portfolioTools.runPortfolio(req);
  }

  runBookAnalysis(scope: PermissionScope, ask: AnalysisAsk): Promise<PortfolioResult[]> {
    return this.portfolioTools.runBookAnalysis(scope, ask);
  }

  customerTypes(scope: PermissionScope): Promise<string[]> {
    return this.portfolioTools.customerTypes(scope);
  }

  runAccountQuotes(customer: CustomerRef, scope: PermissionScope, order: QuoteOrder): Promise<PortfolioResult> {
    return this.feedTools.runAccountQuotes(customer, scope, order);
  }

  opportunityGroupNames(scope: PermissionScope): Promise<string[]> {
    return this.feedTools.opportunityGroupNames(scope);
  }

  runScorecard(req: { customers: CustomerRef[]; scope: PermissionScope }): Promise<AccountComparison> {
    return this.revenueTools.runScorecard(req);
  }

  topGroupOf(customer: CustomerRef, scope: PermissionScope): Promise<{ name: string; sales: MetricFact | null } | null> {
    return this.groupTools.topGroupOf(customer, scope);
  }

  topGroupsOf(customer: CustomerRef, scope: PermissionScope, n: number): Promise<{ name: string; sales: MetricFact | null }[]> {
    return this.groupTools.topGroupsOf(customer, scope, n);
  }

  runGroupPerformance(req: GroupPerformanceRequest): Promise<GroupPerformanceList> {
    return this.groupTools.runGroupPerformance(req);
  }

  runPriceMethod(req: MetricRequest): Promise<PriceMethodMix> {
    return this.pricingTools.runPriceMethod(req);
  }

  runPeriod(req: PeriodRequest): Promise<PeriodSummary> {
    return this.periodTools.runPeriod(req);
  }

  runPricingRisk(req: MetricRequest): Promise<PricingRisk> {
    return this.pricingTools.runPricingRisk(req);
  }

  runFrequentItems(req: MetricRequest): Promise<AccountItemList> {
    return this.itemTools.runFrequentItems(req);
  }

  runOpportunityTotal(req: MetricRequest): Promise<AccountMetrics> {
    return this.briefingTools.runOpportunityTotal(req);
  }
}
