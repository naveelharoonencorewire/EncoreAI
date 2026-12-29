import {
  LADDER_NAMES,
  LADDER_WINDOWS,
  ladderSpan,
  longDay,
  monthBucketLabel,
  monthlyGrainNote,
  monthNameAt,
  PERIOD_BUCKETS,
  periodDates,
  quarterName,
} from '@nudge/shared';
import type {
  AccountMetrics,
  CustomerRef,
  LadderSplit,
  LadderWindow,
  MetricFact,
  PeriodSummary,
  PermissionScope,
  QuartersAsked,
} from '@nudge/shared';
import { dataCacheKey } from '../cache/cache.service';
import { metricDisplay, metricValue } from '../data/metric-format';
import { buildPeriodFacts, buildPeriodGroups } from '../data/period-facts';
import { matchNamedGroup, matchPortfolioGroup } from '../data/portfolio-group';
import { BUNDLE_TTL_MS, CACHE_LABEL } from './tool-limits';
import type { PeriodRequest } from './tool-requests';
import { fact, ToolArea, ToolContext } from './tool-context';
import { RevenueTools } from './revenue-tools';

const YEAR_TO_DATE_LABEL = 'the year to date';

const LADDER_SPLIT_N = 10;

export class PeriodTools extends ToolArea {
  constructor(
    ctx: ToolContext,
    private readonly revenue: RevenueTools,
  ) {
    super(ctx);
  }

  async runQuarterly(req: { customer: CustomerRef; scope: PermissionScope; only?: QuartersAsked | null }): Promise<AccountMetrics> {
    const asOf = await this.data.getAsOf();
    if (!req.scope.allowedCategories.includes('Revenue'))
      return { customer: req.customer, source: 'their ledger', facts: [], covers: null, asOf, partial: true };
    const held = await this.data.getQuarterlySales(req.customer.custId);
    const only = req.only ?? null;
    const quarters = only
      ? held.filter(
          (q) =>
            Number(q.end.slice(0, 4)) === only.year &&
            (only.quarters.length === 0 || only.quarters.includes(Number(q.end.slice(5, 7)) / 3)),
        )
      : held;
    // the quarters held are said when none asked for is among them
    const first = held[0]?.end ?? null;
    const opens = first ? `${first.slice(0, 5)}${String(Number(first.slice(5, 7)) - 2).padStart(2, '0')}-01` : null;
    const covers = opens ? `${longDay(opens)} to ${longDay(held[held.length - 1].end)}` : null;
    if (quarters.length === 0) return { customer: req.customer, source: 'their ledger', facts: [], covers, asOf, partial: false };
    const money = (key: string, label: string, n: number): MetricFact => ({
      key,
      label,
      value: metricValue('money', n),
      display: metricDisplay('money', n),
    });
    const facts: MetricFact[] = quarters.map((q, i) => money(`quarter_${i}`, `Sales in ${quarterName(q.end)}`, q.sales));
    if (only && quarters.length === 1)
      return { customer: req.customer, source: 'their ledger, by calendar quarter', facts, covers: null, asOf, partial: false };
    const top = quarters.reduce((a, b) => (b.sales > a.sales ? b : a));
    const low = quarters.reduce((a, b) => (b.sales < a.sales ? b : a));
    const mean = quarters.reduce((n, q) => n + q.sales, 0) / quarters.length;
    const furthest = Math.max(...quarters.map((q) => Math.abs(q.sales - mean)));
    facts.push(
      money('quarter_largest', `Largest quarter, ${quarterName(top.end)}`, top.sales),
      money('quarter_smallest', `Smallest quarter, ${quarterName(low.end)}`, low.sales),
      money('quarter_average', 'Average quarter', mean),
    );
    if (mean > 0) {
      const share = furthest / mean;
      facts.push({
        key: 'quarter_spread',
        label: 'The furthest any quarter sits from the average',
        value: metricValue('rate', share),
        display: metricDisplay('rate', share),
      });
    }
    return { customer: req.customer, source: 'their ledger, by calendar quarter', facts, covers: null, asOf, partial: false };
  }

  async runPeriodLadder(req: {
    scope: PermissionScope;
    customer: CustomerRef | null;
    windows: readonly LadderWindow[];
    measures: ReadonlyArray<'sales' | 'units' | 'orders'>;
    itemCodes?: string[] | null;
    by?: LadderSplit;
  }): Promise<AccountMetrics> {
    const ids = req.customer ? [req.customer.custId] : req.scope.custIds;
    const customer: CustomerRef = req.customer ?? { custId: 0, name: 'Across your accounts', customerType: null };
    const asOf = (await this.ctx.coverage(null)).asOf;
    if (!req.scope.allowedCategories.includes('Revenue'))
      return { customer, source: 'their ledger', facts: [], covers: null, asOf, partial: true };
    const widest = [...LADDER_WINDOWS].reverse().find((w) => req.windows.includes(w)) ?? 'two_years';
    const ladder = req.by
      ? await this.data.getPeriodLadderBy(ids, req.by, widest, LADDER_SPLIT_N)
      : await this.data.getPeriodLadder(ids, req.itemCodes ?? null);
    const facts: MetricFact[] = [];
    const NOUN = { sales: 'Sales', units: 'Units', orders: 'Orders' } as const;
    const KIND = { sales: 'money', units: 'count', orders: 'count' } as const;
    // the read groups by code, and the rep was handed the items best first
    const order = req.itemCodes ?? [];
    const rows = [...ladder.rows].sort((a, b) => order.indexOf(a.itemCode ?? '') - order.indexOf(b.itemCode ?? ''));
    for (const row of rows) {
      const lead = row.name ? `${row.name}, ` : row.itemCode ? `Item ${row.itemCode}, ` : '';
      const one = row.name ?? row.itemCode;
      for (const w of req.windows) {
        const span = ladder.on ? ladderSpan(w, ladder.on) : null;
        for (const m of req.measures) {
          const n = row.figures[w][m];
          facts.push({
            key: `ladder_${one ?? 'all'}_${w}_${m}`,
            label: `${lead}${one ? NOUN[m].toLowerCase() : NOUN[m]} over ${LADDER_NAMES[w]}${span ? `, ${span}` : ''}`,
            value: metricValue(KIND[m], n),
            display: metricDisplay(KIND[m], n),
          });
        }
      }
    }
    return { customer, source: 'their ledger', facts, covers: null, asOf, partial: false };
  }

  async runMarginByMonth(req: { customer: CustomerRef; scope: PermissionScope }): Promise<AccountMetrics> {
    const { asOf, on } = await this.ctx.coverage(null);
    const allowed = req.scope.allowedCategories.includes('Revenue') && req.scope.allowedCategories.includes('Pricing');
    const row = allowed ? await this.data.getMonthlySales(req.customer.custId) : null;
    // off the same annual figures a margin question is answered with, so the two agree
    const annual = allowed ? await this.revenue.runRevenue({ customer: req.customer, scope: req.scope, focus: 'margin' }) : null;
    const yearly = (key: string, label: string): MetricFact[] => {
      const f = annual?.facts.find((x) => x.key === key && x.value !== null);
      return f ? [{ key: f.key, label, value: f.value, display: f.display }] : [];
    };
    const facts: MetricFact[] = [
      ...yearly('gross_margin_pct', `Gross margin over the year${annual?.covers ? `, ${annual.covers}` : ''}`),
      ...yearly('previous_gross_margin_pct', 'Gross margin the year before'),
    ];
    for (let back = 11; back >= 0; back--) {
      const name = monthNameAt(on, back);
      const sales = row?.sales[back];
      const costs = row?.costs[back];
      // a month with no sales has no margin, and a zero would read as one
      if (!name || !sales || sales <= 0 || costs === null || costs === undefined) continue;
      const margin = (sales - costs) / sales;
      facts.push({
        key: `month_margin_${back}`,
        label: `Gross margin in ${name}`,
        value: metricValue('rate', margin),
        display: metricDisplay('rate', margin),
      });
    }
    return {
      customer: req.customer,
      source: 'their ledger, by calendar month',
      facts,
      covers: monthBucketLabel(on, 0, 12),
      asOf,
      partial: !row,
    };
  }

  // off the same ledger series the period answer sums, so the two never disagree about a month
  async runMonthByMonth(req: { customer: CustomerRef; scope: PermissionScope; months: number }): Promise<AccountMetrics> {
    const months = Math.min(Math.max(req.months, 1), 12);
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetPeriodSales',
      customerId: req.customer.custId,
      period: `monthbymonth:${months}`,
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, async () => {
      const { asOf, on } = await this.ctx.coverage(null);
      const allowed = req.scope.allowedCategories.includes('Revenue');
      const row = allowed ? await this.data.getMonthlySales(req.customer.custId) : null;
      const facts: MetricFact[] = [];
      for (let back = months - 1; back >= 0; back--) {
        const name = monthNameAt(on, back);
        const sales = row?.sales[back];
        if (!name || sales === null || sales === undefined) continue;
        facts.push({
          key: `month_sales_${back}`,
          label: `Sales in ${name}`,
          value: metricValue('money', sales),
          display: metricDisplay('money', sales),
        });
      }
      return {
        customer: req.customer,
        source: 'their ledger, by calendar month',
        facts,
        covers: monthBucketLabel(on, 0, months),
        asOf,
        partial: !row,
      };
    });
  }

  async runAccountDays(req: {
    customer: CustomerRef;
    scope: PermissionScope;
    from: string;
    to: string;
    said: string;
  }): Promise<{ facts: MetricFact[]; asOf: string; heldFrom: string | null; heldTo: string | null } | null> {
    if (!req.scope.allowedCategories.includes('Revenue')) return null;
    const [row, asOf] = await Promise.all([this.data.getAccountSalesBetween(req.customer.custId, req.from, req.to), this.data.getAsOf()]);
    const on = req.from === req.to ? 'on' : 'from';
    return {
      facts: [
        fact('days_sales', `Sales ${on} ${req.said}`, 'money', row.sales),
        fact('days_orders', `Orders ${on} ${req.said}`, 'count', row.orders),
      ],
      asOf,
      heldFrom: row.heldFrom,
      heldTo: row.heldTo,
    };
  }

  // sales and margin over a window shorter than a year, since the twelve buckets cover 361 days
  async runPeriod(req: PeriodRequest): Promise<PeriodSummary> {
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetPeriodSales',
      customerId: req.customer.custId,
      // every input that changes a word of the answer belongs here, or one question is served another's answer
      period: `period:${req.window}:${req.byGroup ? 'groups' : 'account'}:from${req.span?.from ?? 0}:for${req.span?.count ?? 0}:${req.wantsMargin ? 'margin' : 'sales'}:${req.spanKind ?? 'window'}:g${req.groupQuery ?? ''}:f${req.finerThanAMonth ?? ''}:v${req.grainVariant ?? 0}:d${req.wantsDates ? 1 : 0}`,
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.buildPeriod(req));
  }

  private async buildPeriod(req: PeriodRequest): Promise<PeriodSummary> {
    const span = req.span ?? null;
    const from = Math.max(span?.from ?? 0, 0);
    const buckets = span ? span.count : undefined;
    const { asOf, on, covers } = await this.ctx.coverage(req.window, true, from, buckets);
    const allowed = req.scope.allowedCategories.includes('Revenue');
    const row = allowed ? await this.data.getMonthlySales(req.customer.custId) : null;
    const ytd = req.spanKind === 'year_to_date';
    // year to date carries its months with it or the spoken form covers one month and says the year
    const said = ytd ? [YEAR_TO_DATE_LABEL, covers].filter(Boolean).join(', ') : span ? covers : null;
    const earlierSaid = span ? monthBucketLabel(on, from + span.count, span.count) : null;
    const facts = row
      ? buildPeriodFacts(row, req.window, req.scope.allowedCategories, req.wantsMargin ?? false, from, said, buckets, earlierSaid)
      : [];
    const wantsGroups = req.byGroup || Boolean(req.groupQuery);
    const groupRows = allowed && wantsGroups ? await this.data.getMonthlyByGroup(req.customer.custId) : [];
    // narrowing after the list is cut would lose a group outside the top few
    const ranked = buildPeriodGroups(
      groupRows,
      req.window,
      req.scope.allowedCategories,
      buckets,
      from,
      said,
      req.groupQuery ? null : undefined,
    );
    const named = req.groupQuery ? matchNamedGroup(ranked, req.groupQuery, (x, y) => y.sales - x.sales) : null;
    const elsewhere = req.groupQuery && !named && allowed ? matchPortfolioGroup(await this.data.listEntityGroups(), req.groupQuery) : null;
    const groups = named ? [named] : req.groupQuery ? [] : ranked;
    return {
      customer: req.customer,
      window: req.window,
      said: ytd ? said : null,
      named: Boolean(span) && !ytd,
      group: named?.name ?? elsewhere?.name ?? null,
      note: req.finerThanAMonth ? monthlyGrainNote(req.finerThanAMonth, covers, Boolean(span), req.grainVariant ?? 0) : null,
      dates: req.wantsDates ? periodDates(on, from, buckets ?? PERIOD_BUCKETS[req.window]) : null,
      facts,
      groups,
      asOf,
      covers,
      partial: false,
    };
  }
}
