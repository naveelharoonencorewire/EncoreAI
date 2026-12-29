import { monthBucketLabel, PERIOD_DAYS, SCORECARD_GROUPS, SCORECARD_MAX, windowCovers, yearCovers } from '@nudge/shared';
import type {
  AccountComparison,
  AccountMetrics,
  AccountScorecard,
  CustomerRef,
  MetricFact,
  OrderKind,
  PeriodWindow,
  PermissionScope,
  RevenueFact,
  RevenueSummary,
} from '@nudge/shared';
import { dataCacheKey } from '../cache/cache.service';
import { metricDisplay, metricValue } from '../data/metric-format';
import {
  accountOrderValue,
  ANNUAL_ONLY_BY_FOCUS,
  buildBreadthFacts,
  buildPeriodOrderFacts,
  buildProfitabilityFacts,
  filterRevenueFacts,
} from '../data/revenue-facts';
import { buildScorecardFacts } from '../data/scorecard-facts';
import { BUNDLE_TTL_MS, CACHE_LABEL } from './tool-limits';
import type { MetricRequest, RevenueRequest } from './tool-requests';
import { runsTo, ToolArea, ToolContext } from './tool-context';
import { GroupTools } from './group-tools';
import { withOrigin } from '../data/revenue-origins';

const ORDER_TOTALS = new Set(['total_orders', 'average_order_value', 'previous_total_orders', 'previous_average_order_value']);

function ordersOfKinds(facts: RevenueFact[], kinds: readonly OrderKind[], withAverage: boolean): RevenueFact[] {
  const total = facts.find((f) => f.key === 'total_orders');
  const out: RevenueFact[] = total ? [total] : [];
  if (withAverage) out.push(...facts.filter((f) => f.key === 'average_order_value'));
  for (const kind of kinds) {
    const count = facts.find((f) => f.key === `${kind}_orders`);
    out.push(...facts.filter((f) => f.key === `${kind}_orders` || f.key === `${kind}_order_sales`));
    if (count?.value != null && total?.value) {
      const share = count.value / total.value;
      out.push(
        withOrigin(
          {
            key: `${kind}_order_share` as RevenueFact['key'],
            label: `${count.label} as a share of all orders`,
            value: metricValue('rate', share),
            display: metricDisplay('rate', share),
          },
          {
            table: 'NudgeRevenueTable',
            fields: [count.origin?.fields[0] ?? kind, 'TotalOrders'],
            category: 'Operations',
            calculation: 'Band order count ÷ total orders; displayed as a percentage',
            inputs: { bandOrders: count.value, totalOrders: total.value },
          },
        ),
      );
    }
  }
  return out;
}

export function datedTrend(facts: MetricFact[], on: string | null, layerOn: string | null = on): MetricFact[] {
  const thisYear = yearCovers(layerOn, 0);
  const lastYear = yearCovers(layerOn, 1);
  const lastMonth = monthBucketLabel(on, 0, 1);
  const monthBefore = monthBucketLabel(on, 1, 1);
  const labels: Record<string, string | null> = {
    sales_this_year: thisYear && `Sales in the 12 months ${thisYear}`,
    sales_previous_year: lastYear && `Sales in the 12 months before, ${lastYear}`,
    sales_last_month: lastMonth && `Sales in ${lastMonth}`,
    sales_previous_month: monthBefore && `Sales in ${monthBefore}`,
    mom_sales_change: lastMonth && monthBefore && `Change from ${monthBefore} to ${lastMonth}`,
    mom_sales_change_pct: lastMonth && monthBefore && `Change from ${monthBefore} to ${lastMonth} in percent`,
  };
  return facts.map((f) => (labels[f.key] ? { ...f, label: labels[f.key] as string } : f));
}

export class RevenueTools extends ToolArea {
  constructor(
    ctx: ToolContext,
    private readonly groups: GroupTools,
  ) {
    super(ctx);
  }

  async runRevenue(req: RevenueRequest): Promise<RevenueSummary> {
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetRevenueSummary',
      customerId: req.customer.custId,
      // leaving either out serves one question the other's answer
      period: `revenue:${req.focus}:${req.window ?? 'annual'}:${req.twoYears ? 'two' : 'one'}:${req.onlyOrderTotals ? 'totals' : 'all'}:${(req.orderKinds ?? []).join('+')}:${req.wantsDates ? 'dates' : ''}`,
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.buildRevenue(req));
  }

  private withTwoYearTotal(facts: RevenueFact[]): RevenueFact[] {
    const now = facts.find((f) => f.key === 'annual_sales');
    const before = facts.find((f) => f.key === 'previous_annual_sales');
    if (typeof now?.value !== 'number' || typeof before?.value !== 'number') return facts;
    const total = now.value + before.value;
    return [
      withOrigin(
        { key: 'two_year_sales' as const, label: 'Sales over the two years', value: total, display: metricDisplay('money', total) },
        {
          table: 'NudgeRevenueTable',
          fields: ['CurrentAnnualSales', 'PreviousAnnualSales'],
          category: 'Revenue',
          calculation: 'Sum of the two annual sales figures as rounded in the answer',
          inputs: { currentYear: now.value, previousYear: before.value },
        },
      ),
      ...facts,
    ];
  }

  private async buildRevenue(req: RevenueRequest): Promise<RevenueSummary> {
    if (req.window) return this.buildRevenueInPeriod(req, req.window);
    const asOf = await this.ctx.layerAsOf();
    // net profit is a margin figure, so it follows the Pricing feed
    if (req.focus === 'profitability') {
      const row = req.scope.allowedCategories.includes('Pricing') ? await this.data.getProfitability(req.customer.custId) : null;
      return {
        customer: req.customer,
        focus: req.focus,
        facts: row ? buildProfitabilityFacts(row) : [],
        asOf,
        partial: false,
        window: null,
        said: null,
      };
    }
    const all = await this.data.getRevenueSummary(req.customer.custId);
    if (req.focus === 'product_breadth' || req.focus === 'sale_base') {
      const breadth = await this.data.getItemBreadth(req.customer.custId);
      // the revenue table already counts the items, so this read contributes the peer benchmark and not a second count
      const known = all.some((f) => f.key === 'num_items_purchased');
      if (breadth) all.push(...buildBreadthFacts(breadth).filter((f) => !known || f.key !== 'distinct_items_bought'));
    }
    const filtered = filterRevenueFacts(all, req.focus, req.scope.allowedCategories);
    // their order columns hold one year
    if (req.focus === 'orders' && req.scope.allowedCategories.includes('Operations')) {
      const before = await this.data.getPreviousYearOrders(req.customer.custId, await this.data.getLayerDate());
      if (before?.orders) {
        const at = Math.max(filtered.findIndex((f) => f.key === 'average_order_value') + 1, 0);
        const added: RevenueFact[] = [
          {
            key: 'previous_total_orders',
            label: 'Orders the previous year',
            value: metricValue('count', before.orders),
            display: metricDisplay('count', before.orders),
          },
        ];
        const value = accountOrderValue(before.sales, before.orders);
        if (value !== null)
          added.push(
            withOrigin(
              {
                key: 'previous_average_order_value',
                label: 'Average order value the previous year',
                value: metricValue('money', value),
                display: metricDisplay('money', value),
              },
              {
                table: 'MainSlsHist',
                fields: ['invoice_nbr', 'invoice_dt', 'sales_amt'],
                category: 'Operations',
                requiredCategories: ['Revenue', 'Operations'],
                calculation: 'Previous-year sales ÷ distinct orders (invoice number + date)',
                inputs: { previousSales: before.sales, previousOrders: before.orders },
              },
            ),
          );
        if (added[0])
          withOrigin(added[0], {
            table: 'MainSlsHist',
            fields: ['invoice_nbr', 'invoice_dt'],
            category: 'Operations',
            calculation: 'Count distinct invoice number + invoice date in the previous-year window',
            inputs: { previousOrders: before.orders },
          });
        filtered.splice(at, 0, ...added);
      }
    }
    const kinds = req.focus === 'orders' ? (req.orderKinds ?? []) : [];
    const asked =
      kinds.length > 0
        ? ordersOfKinds(filtered, kinds, Boolean(req.onlyOrderTotals))
        : req.onlyOrderTotals && req.focus === 'orders'
          ? filtered.filter((f) => ORDER_TOTALS.has(f.key))
          : filtered;
    const facts = req.twoYears ? this.withTwoYearTotal(asked) : asked;
    // their item and group counts and the peer figures beside them all cover two years, whatever the columns are called
    const twoYears = req.twoYears || req.focus === 'product_breadth';
    return {
      customer: req.customer,
      focus: req.focus,
      facts,
      asOf,
      covers: req.wantsDates ? windowCovers(await this.ctx.layerOn(), null, twoYears ? 730 : null) : null,
      partial: false,
      window: null,
      said: twoYears ? 'the last two years' : null,
    };
  }

  // every rollup they publish covers a year, so a narrower question is answered off the ledger
  private async buildRevenueInPeriod(req: RevenueRequest, window: PeriodWindow): Promise<RevenueSummary> {
    const { asOf, covers } = await this.ctx.coverage(window);
    const row = await this.data.getOrdersInPeriod(req.customer.custId, PERIOD_DAYS[window]);
    const facts = row ? buildPeriodOrderFacts(row, req.focus, req.scope.allowedCategories) : [];
    return {
      customer: req.customer,
      focus: req.focus,
      facts,
      asOf,
      covers,
      partial: false,
      window,
      annualOnly: facts.length > 0 ? (ANNUAL_ONLY_BY_FOCUS[req.focus] ?? []) : [],
    };
  }

  async runTrend(req: MetricRequest): Promise<AccountMetrics> {
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetCustomerTrend',
      customerId: req.customer.custId,
      period: 'trend',
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.buildTrend(req));
  }

  private async buildTrend(req: MetricRequest): Promise<AccountMetrics> {
    const [asOf, on, layerOn] = await Promise.all([this.data.getAsOf(), this.data.getCoverageDate(), this.ctx.layerOn()]);
    const allowed = req.scope.allowedCategories.includes('Trending');
    const facts = allowed ? await this.data.getTrend(req.customer.custId) : [];
    return { customer: req.customer, source: 'NudgeTrend', facts: datedTrend(facts, on, layerOn), asOf, partial: false };
  }

  async runScorecard(req: { customers: CustomerRef[]; scope: PermissionScope }): Promise<AccountComparison> {
    const [asOf, on, ledgerOn] = await Promise.all([this.ctx.layerAsOf(), this.ctx.layerOn(), this.data.getCoverageDate()]);
    const layerOn = on;
    const accounts = await Promise.all(
      req.customers.slice(0, SCORECARD_MAX).map((customer) =>
        this.cache.getOrSet(
          dataCacheKey({
            scope: req.scope,
            tool: 'GetAccountScorecard',
            customerId: customer.custId,
            period: 'scorecard',
            dataVersion: CACHE_LABEL,
          }),
          BUNDLE_TTL_MS,
          () => this.buildScorecard(customer, req.scope),
        ),
      ),
    );
    const thisYear = yearCovers(on, 0);
    const lastYear = yearCovers(on, 1);
    const covers =
      thisYear && lastYear
        ? `the last 12 months are ${thisYear} and the 12 months before ${lastYear}, and ${runsTo(layerOn, ledgerOn)}`
        : null;
    return { accounts, covers, asOf, partial: false };
  }

  private async buildScorecard(customer: CustomerRef, scope: PermissionScope): Promise<AccountScorecard> {
    const allowed = scope.allowedCategories;
    const [all, before, topGroups] = await Promise.all([
      this.data.getRevenueSummary(customer.custId),
      allowed.includes('Operations')
        ? this.data.getPreviousYearOrders(customer.custId, await this.data.getLayerDate())
        : Promise.resolve(null),
      this.groups.topGroupsOf(customer, scope, SCORECARD_GROUPS),
    ]);
    return { customer, facts: buildScorecardFacts(all, before, allowed), topGroup: topGroups[0] ?? null, topGroups };
  }
}
