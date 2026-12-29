import { Injectable } from '@nestjs/common';
import { searchCustomerRecords } from './customer-search';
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
import type {
  ManufacturerItemRow,
  CustomerRecord,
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
import { QUOTES_CHANNEL, quoteDay } from './quotes';
import { WALLET_SHARE_CHANNEL, walletShareFigures } from './wallet-share';
import { mergePlan, planSentence } from './week-plan-rows';
import { metricDisplay, metricValue } from './metric-format';
import { GROUP_SALES_LABEL } from '@nudge/shared';
import { buildAllRevenueFacts } from './revenue-facts';
import { buildTrendFacts } from './trend-facts';
import { buildItem, itemSortValue } from './item-facts';
import type { ItemRaw } from './item-facts';
import { buildHistoryRow, buildInvoiceLine, formatDate } from './history-facts';
import type { HistoryRow } from './history-facts';
import { buildReturnsFacts } from './returns-facts';
import type { ReturnsDetail } from './returns-facts';
import {
  AS_OF,
  AS_OF_DATE,
  MOCK_AS_OF_DATE,
  CUSTOMERS,
  GROUP_STOPS,
  QUOTES,
  Seed,
  SEEDS,
  REVENUE,
  TREND,
  LINE_ITEMS,
  ITEMS,
  TOTALLED_ITEMS,
  HISTORY,
  INVOICES,
  RETURNS,
  RETURN_LINES,
  PERIOD_ITEMS,
  LAPSED_ITEMS,
  REORDER_POINTS,
  PEER_ITEM_GAPS,
  UNAGREED_ITEMS,
  MONTHLY,
  MONTHLY_BY_GROUP,
  MARGIN_RISK,
  MODEL_GAPS,
  GROUP_PERFORMANCE,
  PRICE_METHOD,
  ITEM_BREADTH,
  FREQUENT_ITEMS,
  ITEM_CATEGORIES,
  PRODUCT_GROUPS,
} from './mock/mock-fixtures';
import { rankPortfolio } from './mock/mock-portfolio';

function toWhisper(custId: number, customerName: string, s: Seed): Whisper {
  return {
    id: `${custId}-${s.channelId}`,
    custId,
    customerName,
    category: s.category,
    channelId: s.channelId,
    channelDescription: s.channelDescription,
    text: s.text,
    shortText: s.shortText,
    spokenText: null,
    opportunityGap: s.opportunityGap ?? null,
    productCategory: s.productCategory ?? null,
    realisticOpportunity: s.realisticOpportunity ?? null,
    revenueImpact: s.revenueImpact ?? null,
    grossProfitImpact: s.grossProfitImpact ?? null,
    rank: s.rank ?? null,
    evidence: { asOf: AS_OF, source: 'NudgeWhispers' },
  };
}

function whispersFor(custId: number): Whisper[] {
  const customer = CUSTOMERS.find((c) => c.custId === custId);
  if (!customer) return [];
  return (SEEDS[custId] ?? []).map((s) => toWhisper(custId, customer.name, s));
}

// the largest gross profit first, as the live reads order every whisper list
function byGrossProfit(a: Whisper, b: Whisper): number {
  return (b.grossProfitImpact ?? -1) - (a.grossProfitImpact ?? -1);
}

function quoteWhispers(custId: number): Whisper[] {
  const customer = CUSTOMERS.find((c) => c.custId === custId);
  if (!customer) return [];
  return QUOTES.filter((q) => q.custId === custId)
    .sort((a, b) => b.value - a.value)
    .map((q) => ({
      ...toWhisper(custId, customer.name, {
        channelId: QUOTES_CHANNEL,
        channelDescription: 'Open Quotations',
        category: 'Quotes',
        text: q.text,
        shortText: q.text,
        revenueImpact: q.value,
      }),
      id: `${custId}-${QUOTES_CHANNEL}-q${q.id}`,
    }));
}

@Injectable()
export class MockDataProvider implements NudgeDataProvider {
  async listCustomers(custIds: number[]): Promise<CustomerRecord[]> {
    return CUSTOMERS.filter((c) => custIds.includes(c.custId));
  }

  async searchCustomers(custIds: number[], query: string, offset: number, limit: number) {
    return searchCustomerRecords(await this.listCustomers(custIds), query, offset, limit);
  }

  async getWhispers(custId: number, categories: WhisperCategory[]): Promise<Whisper[]> {
    const quotes = categories.includes('Quotes') ? quoteWhispers(custId) : [];
    return [
      ...whispersFor(custId)
        .filter((w) => categories.includes(w.category))
        .sort(byGrossProfit),
      ...quotes,
    ];
  }

  async getOpenQuotes(custIds: number[]): Promise<QuoteRow[]> {
    const held = new Set(custIds);
    return QUOTES.filter((q) => held.has(q.custId)).map((q) => ({
      id: q.id,
      custId: q.custId,
      name: CUSTOMERS.find((c) => c.custId === q.custId)?.name ?? 'Not stated',
      value: q.value,
      quotedOn: quoteDay(q.text),
      text: q.text,
    }));
  }

  async getPlanWhispers(custIds: number[], categories: WhisperCategory[], fromRanking: boolean, limit: number): Promise<PlanWhispers> {
    const rows = custIds.flatMap((custId) =>
      (SEEDS[custId] ?? [])
        .filter((s) => categories.includes(s.category) && (!fromRanking || s.rank !== undefined))
        .filter((s) => (s.grossProfitImpact ?? 0) > 0 || (s.revenueImpact ?? 0) > 0)
        .map((s) => ({
          custId,
          name: CUSTOMERS.find((c) => c.custId === custId)?.name ?? 'Not stated',
          category: s.category,
          channelId: s.channelId,
          channel: s.channelDescription,
          product: s.productCategory ?? null,
          said: planSentence(s.channelId, s.text),
          grossProfit: s.grossProfitImpact ?? null,
          revenue: s.revenueImpact ?? null,
        })),
    );
    return mergePlan([{ rows, total: rows.length }], limit);
  }

  async listOpportunityGroups(): Promise<string[]> {
    const all = Object.values(SEEDS).flatMap((seeds) => seeds.filter((s) => s.channelId === WALLET_SHARE_CHANNEL && s.productCategory));
    return [...new Set(all.map((s) => s.productCategory as string))];
  }

  async getGroupOpportunities(custIds: number[], categories: string[]): Promise<GroupOpportunityRow[]> {
    return custIds.flatMap((custId) =>
      (SEEDS[custId] ?? [])
        .filter((s) => s.channelId === WALLET_SHARE_CHANNEL && s.productCategory && categories.includes(s.productCategory))
        .map((s) => ({
          custId,
          name: CUSTOMERS.find((c) => c.custId === custId)?.name ?? 'Not stated',
          category: s.productCategory as string,
          grossProfit: s.grossProfitImpact ?? s.revenueImpact ?? null,
          realistic: s.realisticOpportunity ?? null,
          ...walletShareFigures(s.text),
        })),
    );
  }

  async getRankedWhispers(custId: number, limit: number): Promise<Whisper[]> {
    return whispersFor(custId)
      .filter((w) => w.rank !== null)
      .sort((a, b) => byGrossProfit(a, b) || (a.rank ?? 0) - (b.rank ?? 0))
      .slice(0, limit);
  }

  async getRevenueSummary(custId: number): Promise<RevenueFact[]> {
    const raw = REVENUE[custId];
    return raw ? buildAllRevenueFacts(raw) : [];
  }

  async getTrend(custId: number): Promise<MetricFact[]> {
    const raw = TREND[custId];
    return raw ? buildTrendFacts(raw) : [];
  }

  async getItems(custId: number, limit: number, sort: ItemSort, groups: readonly string[] | null = null): Promise<AccountItem[]> {
    const rows = (ITEMS[custId] ?? []).filter((r) => groups === null || groups.includes(r.productCategory ?? ''));
    return [...rows]
      .sort((a, b) => itemSortValue(b, sort) - itemSortValue(a, sort))
      .slice(0, limit)
      .map(buildItem);
  }

  async getSmallestItems(custId: number, limit: number, sort: ItemSort): Promise<AccountItem[]> {
    const rows = ITEMS[custId] ?? [];
    return [...rows]
      .filter((r) => itemSortValue(r, sort) > 0)
      .sort((a, b) => itemSortValue(a, sort) - itemSortValue(b, sort))
      .slice(0, limit)
      .map(buildItem);
  }

  async getPeerGroupItems(custId: number, group: string, limit: number): Promise<PeerGroupItemRow[]> {
    const others = Object.keys(LINE_ITEMS)
      .map(Number)
      .filter((id) => id !== custId);
    // as the SQL read: an item they bought nothing of isn't theirs, and a tie on accounts goes to the larger sales, then the code
    const mine = new Set(
      [...(LINE_ITEMS[custId] ?? []), ...(ITEMS[custId] ?? [])]
        .filter((it) => it.productCategory === group && (it.annualSales ?? 0) > 0)
        .map((it) => it.itemCode),
    );
    const byCode = new Map<string, { description: string | null; accounts: number; sales: number }>();
    for (const id of others) {
      for (const it of [...(LINE_ITEMS[id] ?? []), ...(ITEMS[id] ?? [])]) {
        if (it.productCategory !== group || !it.itemCode || (it.annualSales ?? 0) <= 0) continue;
        const seen = byCode.get(it.itemCode) ?? { description: it.itemDescription ?? null, accounts: 0, sales: 0 };
        seen.accounts += 1;
        seen.sales += it.annualSales ?? 0;
        byCode.set(it.itemCode, seen);
      }
    }
    return [...byCode.entries()]
      .sort(([ca, a], [cb, b]) => b.accounts - a.accounts || b.sales - a.sales || (ca < cb ? -1 : ca > cb ? 1 : 0))
      .slice(0, limit)
      .map(([code, v]) => ({ code, description: v.description, accounts: v.accounts, theyBuy: mine.has(code) }));
  }

  async getGroupItemCodes(custIds: number[] | null, group: string): Promise<ManufacturerItemRow[]> {
    const ids = custIds ?? Object.keys(LINE_ITEMS).map(Number);
    const byCode = new Map<string, { sales: number; accounts: number }>();
    for (const id of ids) {
      for (const it of [...(LINE_ITEMS[id] ?? []), ...(ITEMS[id] ?? [])]) {
        if (it.productCategory !== group || !it.itemCode || (it.annualSales ?? 0) <= 0) continue;
        const seen = byCode.get(it.itemCode) ?? { sales: 0, accounts: 0 };
        seen.sales += it.annualSales ?? 0;
        seen.accounts += 1;
        byCode.set(it.itemCode, seen);
      }
    }
    return [...byCode.entries()]
      .map(([code, v]) => ({ code, sales: v.sales, accounts: v.accounts }))
      .sort((a, b) => (b.sales ?? 0) - (a.sales ?? 0));
  }

  async getAccountItemCodes(custId: number): Promise<ManufacturerItemRow[]> {
    const byCode = new Map<string, { sales: number; accounts: number }>();
    for (const it of [...(LINE_ITEMS[custId] ?? []), ...this.totalledItems(custId)]) {
      if (!it.itemCode || (it.annualSales ?? 0) <= 0) continue;
      const seen = byCode.get(it.itemCode) ?? { sales: 0, accounts: 1 };
      seen.sales += it.annualSales ?? 0;
      byCode.set(it.itemCode, seen);
    }
    return [...byCode.entries()]
      .map(([code, v]) => ({ code, sales: v.sales, accounts: v.accounts }))
      .sort((a, b) => (b.sales ?? 0) - (a.sales ?? 0));
  }

  async listEntityGroups(): Promise<PortfolioGroup[]> {
    const counts = new Map<string, Set<number>>();
    const add = (name: string | null | undefined, id: number): void => {
      if (!name) return;
      if (!counts.has(name)) counts.set(name, new Set());
      counts.get(name)!.add(id);
    };
    for (const [id, rows] of Object.entries(LINE_ITEMS)) for (const it of rows) add(it.productCategory, Number(id));
    for (const [id, rows] of Object.entries(ITEMS)) for (const it of rows) add(it.productCategory, Number(id));
    for (const [id, rows] of Object.entries(GROUP_PERFORMANCE)) for (const g of rows) add(g.name, Number(id));
    return [...counts.entries()].map(([name, ids]) => ({ name, accounts: ids.size }));
  }

  async getItemHistory(custId: number, itemCode: string, limit: number): Promise<AccountItem[]> {
    const rows = HISTORY[custId]?.[itemCode] ?? [];
    return rows.slice(0, limit).map(buildHistoryRow);
  }

  async getInvoiceLines(custId: number, invoiceNumber: string): Promise<AccountItem[]> {
    const lines = INVOICES[custId]?.[invoiceNumber] ?? [];
    return lines.map(buildInvoiceLine);
  }

  async findItemCategories(custId: number, query: string): Promise<string[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const cats = new Set<string>();
    for (const it of ITEMS[custId] ?? []) {
      const cat = it.productCategory;
      if (!cat) continue;
      const c = cat.toLowerCase();
      if (c === q || c.includes(q) || q.includes(c)) cats.add(cat);
    }
    return [...cats].sort();
  }

  async getCategoryHistory(custId: number, category: string, limit: number): Promise<AccountItem[]> {
    const codes = new Set(
      (ITEMS[custId] ?? [])
        .filter((it) => (it.productCategory ?? '').toLowerCase() === category.toLowerCase())
        .map((it) => it.itemCode ?? ''),
    );
    const rows: HistoryRow[] = [];
    for (const [code, history] of Object.entries(HISTORY[custId] ?? {})) {
      if (codes.has(code)) rows.push(...history);
    }
    return rows
      .sort((a, b) => new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime())
      .slice(0, limit)
      .map(buildHistoryRow);
  }

  async getCategoryItems(custId: number, category: string, limit: number): Promise<ItemRef[]> {
    return (ITEMS[custId] ?? [])
      .filter((it) => (it.productCategory ?? '').toLowerCase() === category.toLowerCase())
      .sort((a, b) => (b.annualSales ?? 0) - (a.annualSales ?? 0))
      .slice(0, limit)
      .map((it) => ({
        code: it.itemCode ?? '',
        name: it.productCategory ?? '',
        label: `${it.productCategory} (${it.itemCode})`,
      }));
  }

  async getItemTotals(custId: number, match: ItemTotalMatch, value: string, limit: number): Promise<ItemTotalRow> {
    const v = value.trim().toLowerCase();
    const hit = (r: ItemRaw): boolean => {
      if (match === 'category') return (r.productCategory ?? '').toLowerCase() === v;
      const code = (r.itemCode ?? '').toLowerCase();
      return match === 'code' ? code === v : code.startsWith(v);
    };
    const rows = this.totalledItems(custId)
      .filter(hit)
      .sort((a, b) => (b.annualSales ?? 0) - (a.annualSales ?? 0) || (a.itemCode ?? '').localeCompare(b.itemCode ?? ''));
    const sum = (pick: (r: ItemRaw) => number | null): number | null =>
      rows.length > 0 ? rows.reduce((n, r) => n + (pick(r) ?? 0), 0) : null;
    return { codes: rows.length, sales: sum((r) => r.annualSales), units: sum((r) => r.annualQty), items: rows.slice(0, limit) };
  }

  // the fixtures hold no dated item lines, so the days named take their share of the year, as the other dated reads here do
  async getItemTotalsBetween(
    custId: number,
    match: ItemTotalMatch,
    value: string,
    from: string,
    to: string,
    limit: number,
  ): Promise<ItemTotalRow> {
    const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
    const share = (n: number | null): number | null => (n === null ? null : Math.round((n * days) / 365));
    const year = await this.getItemTotals(custId, match, value, limit);
    const items = year.items.map((it) => ({
      ...it,
      annualSales: share(it.annualSales),
      annualQty: share(it.annualQty),
      annualInvoices: share(it.annualInvoices),
    }));
    return { ...year, sales: share(year.sales), units: share(year.units), items };
  }

  async getItemCategoryNames(custId: number): Promise<string[]> {
    const sales = new Map<string, number>();
    for (const r of this.totalledItems(custId)) {
      if (r.productCategory) sales.set(r.productCategory, (sales.get(r.productCategory) ?? 0) + (r.annualSales ?? 0));
    }
    return [...sales.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);
  }

  private totalledItems(custId: number): ItemRaw[] {
    return [...(ITEMS[custId] ?? []), ...(TOTALLED_ITEMS[custId] ?? [])];
  }

  async getRecentInvoices(custId: number, limit: number): Promise<InvoiceRef[]> {
    const seen = new Map<string, { date: string }>();
    for (const history of Object.values(HISTORY[custId] ?? {})) {
      for (const row of history) {
        if (!row.invoiceNumber) continue;
        seen.set(row.invoiceNumber, { date: String(row.date ?? '') });
      }
    }
    return [...seen.entries()]
      .sort((a, b) => new Date(b[1].date).getTime() - new Date(a[1].date).getTime())
      .slice(0, limit)
      .map(([invoiceNumber, v]) => ({ invoiceNumber, date: formatDate(v.date) }));
  }

  async getReturns(custId: number, days?: number | null): Promise<MetricFact[]> {
    if (days) {
      const lines = (RETURN_LINES[custId] ?? []).filter((l) => l.daysAgo <= days);
      return buildReturnsFacts({
        numReturns: lines.reduce((n, l) => n + l.count, 0),
        valueReturns: lines.reduce((n, l) => n + l.value, 0),
        recordedOverall: RETURNS[custId]?.numReturns ?? null,
      });
    }
    const raw = RETURNS[custId];
    return raw ? buildReturnsFacts(raw) : [];
  }

  async getReturnsDetail(custId: number, days?: number | null): Promise<ReturnsDetail> {
    const lines = (RETURN_LINES[custId] ?? []).filter((l) => !days || l.daysAgo <= days);
    if (lines.length === 0) return { lastReturn: null, products: [] };
    const newest = lines.reduce((best, l) => (l.daysAgo < best.daysAgo ? l : best));
    const at = new Date(MOCK_AS_OF_DATE);
    at.setDate(at.getDate() - newest.daysAgo);
    return {
      lastReturn: formatDate(at),
      products: [...lines]
        .sort((a, b) => b.count - a.count)
        .map((l, i) => ({ productId: 9000 + i, name: l.name, group: null, count: l.count, value: l.value })),
    };
  }

  async getProductGroups(custId: number): Promise<ProductGroup[]> {
    const rows = PRODUCT_GROUPS[custId];
    if (!rows) return [];
    return rows.map(([name, buying, target, sales]) => ({
      name,
      buying,
      sales:
        sales > 0
          ? { key: 'group_sales', label: GROUP_SALES_LABEL, value: metricValue('money', sales), display: metricDisplay('money', sales) }
          : null,
      target:
        target > 0
          ? {
              key: 'group_target',
              label: 'Annual target',
              value: metricValue('money', target),
              display: metricDisplay('money', target),
            }
          : null,
      // the live wallet share row carries both for every line, and the target is that model truncated, so the fixture keeps the two apart the same way
      peers: target > 0 ? { buyers: Math.max(1, Math.round(target / 1000)), of: 273, customerType: 'government' } : null,
      model:
        target > 0
          ? {
              key: 'group_model_sales',
              label: 'At their type share, over two years',
              value: metricValue('money', target * 1.004),
              display: metricDisplay('money', target * 1.004),
            }
          : null,
    }));
  }

  async getItemCategories(_custId: number, codes: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (const code of codes) {
      const category = ITEM_CATEGORIES[code];
      if (category) out.set(code, category);
    }
    return out;
  }

  async getAsOf(): Promise<string> {
    return AS_OF;
  }

  async getCoverageDate(): Promise<string | null> {
    return AS_OF_DATE;
  }

  async getDistributorName(): Promise<string | null> {
    return 'Demo Electric Supply';
  }

  async ping(): Promise<boolean> {
    return true;
  }

  async getGroupPerformance(custId: number): Promise<GroupPerformanceRow[]> {
    return GROUP_PERFORMANCE[custId] ?? [];
  }

  async getPriceMethodMix(custId: number): Promise<PriceMethodRow | null> {
    return PRICE_METHOD[custId] ?? null;
  }

  async getItemBreadth(custId: number): Promise<ItemBreadthRow | null> {
    return ITEM_BREADTH[custId] ?? null;
  }

  async getFrequentItems(custId: number, limit: number): Promise<FrequentItemRow[]> {
    return (FREQUENT_ITEMS[custId] ?? []).slice(0, limit);
  }

  async getMonthlySales(custId: number): Promise<MonthlyRow | null> {
    return MONTHLY[custId] ?? null;
  }

  async getPeriodLadder(custIds: number[], itemCodes: string[] | null): Promise<PeriodLadder> {
    const scale = { month: 1, quarter: 3, six_months: 6, ytd: 6, year: 12, two_years: 24 };
    const figures = (base: number): PeriodLadder['rows'][number]['figures'] =>
      Object.fromEntries(
        Object.entries(scale).map(([w, n]) => [w, { sales: base * n * 1000, units: base * n * 10, orders: base * n }]),
      ) as PeriodLadder['rows'][number]['figures'];
    const rows =
      itemCodes && itemCodes.length > 0
        ? itemCodes.map((code, i) => ({ itemCode: code, figures: figures(i + 1) }))
        : [{ itemCode: null, figures: figures(custIds.length) }];
    return { on: '2025-06-30', rows };
  }

  async getPeriodLadderBy(custIds: number[], by: LadderSplit, _rankBy: LadderWindow, limit: number): Promise<PeriodLadder> {
    const whole = await this.getPeriodLadder(custIds, ['A', 'B']);
    const names = by === 'group' ? ['Plumbing Supplies', 'Lighting'] : ['Plumbing Supplies (PLM-1042)', 'Lighting (LGT-2201)'];
    const rows = [...whole.rows]
      .reverse()
      .map((row, i) => ({ ...row, itemCode: by === 'item' ? names[i].replace(/^.*\(|\)$/g, '') : null, name: names[i] }));
    return { on: whole.on, rows: rows.slice(0, limit) };
  }

  layerDate: string | null | undefined = undefined;

  async getQuarterlySales(_custId: number): Promise<QuarterSales[]> {
    const ends = ['2023-09-30', '2023-12-31', '2024-03-31', '2024-06-30', '2024-09-30', '2024-12-31', '2025-03-31', '2025-06-30'];
    const sales = [80_000, 90_000, 100_000, 110_000, 70_000, 85_000, 95_000, 120_000];
    return ends.map((end, i) => ({ end, sales: sales[i] }));
  }

  async getLayerDate(): Promise<string | null> {
    return this.layerDate === undefined ? this.getCoverageDate() : this.layerDate;
  }

  async getBookTrend(custIds: number[]): Promise<BookTrend> {
    const n = Math.max(custIds.length, 1);
    return {
      on: '2025-06-30',
      current: 900_000 * n,
      previous: 1_000_000 * n,
      groups: [
        { name: 'Plumbing Supplies', group: null, current: 300_000 * n, previous: 420_000 * n },
        { name: 'Lighting', group: null, current: 260_000 * n, previous: 240_000 * n },
      ],
      items: [
        { name: '4325394', group: 'Plumbing Supplies', current: 10_000 * n, previous: 40_000 * n },
        { name: 'LT-5521', group: 'Lighting', current: 18_000 * n, previous: 9_000 * n },
      ],
      month: {
        end: '2025-06-30',
        now: { sales: 80_000 * n, orders: 40 * n },
        before: { sales: 70_000 * n, orders: 35 * n },
        lastYear: { sales: 90_000 * n, orders: 50 * n },
      },
    };
  }

  async getMonthlyByGroup(custId: number): Promise<MonthlyGroupRow[]> {
    return MONTHLY_BY_GROUP[custId] ?? [];
  }

  async getMarginRisk(custId: number): Promise<MarginRiskRow | null> {
    return MARGIN_RISK[custId] ?? null;
  }

  async getModelGaps(custId: number, limit: number): Promise<ModelGapRow[]> {
    return (MODEL_GAPS[custId] ?? []).slice(0, limit);
  }

  async getItemsInPeriod(
    custId: number,
    days: number,
    limit: number,
    sort: ItemSort,
    direction: ItemRankDirection,
  ): Promise<PeriodItemRow[]> {
    // the fixture is scaled by the window so a longer period cannot return less than a shorter one
    const rows = PERIOD_ITEMS[custId] ?? [];
    const factor = days / 91;
    const by = (r: PeriodItemRow): number => (sort === 'units' ? r.units : sort === 'orders' ? r.orders : r.sales) ?? 0;
    return rows
      .map((r) => ({ ...r, sales: r.sales === null ? null : Math.round(r.sales * factor) }))
      .filter((r) => direction === 'top' || by(r) > 0)
      .sort((a, b) => (direction === 'top' ? by(b) - by(a) : by(a) - by(b)))
      .slice(0, limit);
  }

  async getItemsBetween(custId: number, from: string, to: string, limit: number): Promise<PeriodItemRow[]> {
    const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
    return this.getItemsInPeriod(custId, days, limit, 'sales', 'top');
  }

  async getOrdersInPeriod(custId: number, days: number): Promise<PeriodOrdersRow | null> {
    const annual = REVENUE[custId];
    if (!annual) return null;
    const factor = days / 365;
    const orders = Math.max(1, Math.round((annual.totalOrders ?? 0) * factor));
    const sales = (annual.currentAnnualSales ?? 0) * factor;
    const cost = sales - (annual.grossProfit ?? 0) * factor;
    return {
      orders,
      sales: Math.round(sales),
      cost: Math.round(cost),
      grossProfit: Math.round(sales - cost),
      averageOrderValue: Math.round(sales / orders),
      singleItemOrders: Math.round((annual.singleItemOrders ?? 0) * factor),
      lossMakingOrders: Math.round((annual.negativeMarginOrders ?? 0) * factor),
    };
  }

  async getProfitability(custId: number): Promise<ProfitabilityRow | null> {
    if (custId !== 1) return null;
    return {
      totalSales: 323_081,
      grossProfit: 37_154,
      orderCosts: 11_525,
      salesCost: 32_308,
      adminCost: 19_385,
      netProfit: -26_064,
      netProfitRate: -0.0807,
    };
  }

  async getOrderCounts(): Promise<OrderCountRow[]> {
    return CUSTOMERS.map((c) => {
      const t = TREND[c.custId];
      const now = t?.lastYearSales ?? 0;
      const before = t?.previousYearSales ?? 0;
      const once = c.custId === 184;
      return {
        custId: c.custId,
        name: c.name,
        ordersNow: once ? 0 : c.custId === 1 ? 60 : 40,
        ordersBefore: once ? 1 : c.custId === 1 ? 45 : 50,
        orders24: once ? 1 : c.custId === 1 ? 105 : 90,
        salesNow: c.custId === 1 ? Math.min(now, before) : now,
        salesBefore: c.custId === 1 ? Math.max(now, before) + 1 : before,
        lastDay: once ? '2024-12-02' : '2025-06-27',
        largestOrder: once ? 4_210 : 18_000,
      };
    });
  }

  // each account's year cut to the span, with account 1 buying three times its share so a short ranking can lead with someone other than the year's largest
  async getSalesBetween(from: string, to: string): Promise<WindowSalesRow[]> {
    const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
    return CUSTOMERS.flatMap((c) => {
      const year = TREND[c.custId]?.lastYearSales ?? 0;
      if (year <= 0 || c.custId === 184) return [];
      const sales = Math.round((year * days * (c.custId === 1 ? 3 : 1)) / 365);
      return [{ custId: c.custId, name: c.name, sales, orders: Math.max(1, Math.ceil(days / 7)), lastDay: to }];
    });
  }

  async getQuietBetween(from: string, to: string): Promise<QuietRow[]> {
    const once = CUSTOMERS.find((c) => c.custId === 184);
    if (!once || (from <= '2024-12-02' && to >= '2024-12-02')) return [];
    return [{ custId: once.custId, name: once.name, onRecord: 4_210, inSpan: 0, before: 4_210, lastDay: '2024-12-02' }];
  }

  async getAccountSalesBetween(custId: number, from: string, to: string): Promise<AccountDaysRow> {
    const row = (await this.getSalesBetween(from, to)).find((r) => r.custId === custId);
    return { sales: row?.sales ?? 0, orders: row?.orders ?? 0, heldFrom: '2023-07-01', heldTo: '2025-06-30' };
  }

  async getPreviousYearOrders(custId: number, _end?: string | null): Promise<{ orders: number | null; sales: number | null } | null> {
    const annual = REVENUE[custId];
    if (!annual?.previousAnnualSales || !annual.totalOrders) return null;
    return { orders: Math.round(annual.totalOrders * 0.8), sales: annual.previousAnnualSales };
  }

  async getPriceMethodInPeriod(custId: number, days: number): Promise<PriceMethodRow | null> {
    const annual = PRICE_METHOD[custId];
    if (!annual) return null;
    const factor = days / 365;
    const scale = (n: number | null): number | null => (n === null ? null : Math.round(n * factor));
    return {
      totalSales: scale(annual.totalSales),
      normalSales: scale(annual.normalSales),
      agreementSales: scale(annual.agreementSales),
      overrideSales: scale(annual.overrideSales),
      normalCost: scale(annual.normalCost),
      agreementCost: scale(annual.agreementCost),
      overrideCost: scale(annual.overrideCost),
      agreementItems: annual.agreementItems,
      overrideItems: annual.overrideItems,
    };
  }

  async getGroupPerformanceInPeriod(custId: number, days: number): Promise<GroupPerformanceRow[]> {
    const factor = days / 365;
    return (GROUP_PERFORMANCE[custId] ?? []).map((g) => {
      const sales = g.sales === null ? null : Math.round(g.sales * factor);
      const costs = g.costs === null ? null : Math.round(g.costs * factor);
      return {
        ...g,
        sales,
        costs,
        grossProfit: sales !== null && costs !== null ? sales - costs : null,
        currentYear: sales,
        previousYear: g.previousYear === null ? null : Math.round(g.previousYear * factor),
        previousCosts:
          g.previousYear === null || g.costs === null || !g.sales ? null : Math.round(g.previousYear * factor * (g.costs / g.sales) * 0.95),
      };
    });
  }

  async getGroupPerformanceBetween(custId: number, from: string, to: string): Promise<GroupPerformanceRow[]> {
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
    return this.getGroupPerformanceInPeriod(custId, days);
  }

  async getLapsedItems(custId: number, limit: number, groups?: string[] | null): Promise<LapsedItemRow[]> {
    const rows = LAPSED_ITEMS[custId] ?? [];
    return (groups && groups.length > 0 ? rows.filter((r) => r.group !== null && groups.includes(r.group)) : rows).slice(0, limit);
  }

  async getReorderPointItems(custId: number): Promise<ReorderPointRow[]> {
    return REORDER_POINTS[custId] ?? [];
  }

  async getPeerItemGaps(custId: number, limit: number): Promise<PeerItemRow[]> {
    return (PEER_ITEM_GAPS[custId] ?? []).slice(0, limit);
  }

  async getUnagreedItems(custId: number, limit: number): Promise<UnagreedItemRow[]> {
    return (UNAGREED_ITEMS[custId] ?? []).slice(0, limit);
  }

  async getGroupStops(custIds: number[], limit: number, skip: number): Promise<PortfolioRow[]> {
    const held = new Set(custIds);
    return GROUP_STOPS.filter((s) => held.has(s.custId))
      .slice(skip, skip + limit)
      .map((s) => ({
        name: CUSTOMERS.find((c) => c.custId === s.custId)?.name ?? 'Not stated',
        rank: s.before,
        currentSales: 0,
        previousSales: s.before,
        change: null,
        opportunity: null,
        accounts: null,
        lastBought: s.lastBought,
        group: s.group,
      }));
  }

  async getPortfolio(
    custIds: number[],
    view: PortfolioView,
    limit: number,
    group?: string,
    skip = 0,
    other?: string,
  ): Promise<PortfolioRow[]> {
    return (await rankPortfolio(custIds, view, limit + skip, group, other)).slice(skip);
  }

  // summed off each group's own ranking, so a double serving one group's rows serves their sum too
  async getGroupLeaders(custIds: number[], groups: string[], limit: number, skip: number): Promise<GroupLeaders> {
    const byAccount = new Map<string, PortfolioRow>();
    for (const group of groups) {
      for (const row of await this.getPortfolio(custIds, 'group_leaders', Math.max(custIds.length, 1), group)) {
        const key = row.custId != null ? `#${row.custId}` : row.name;
        const seen = byAccount.get(key);
        if (!seen) byAccount.set(key, { ...row });
        else {
          seen.rank += row.rank;
          seen.currentSales = (seen.currentSales ?? 0) + (row.currentSales ?? 0);
          if (row.items != null) seen.items = (seen.items ?? 0) + row.items;
        }
      }
    }
    const rows = [...byAccount.values()].sort((x, y) => y.rank - x.rank);
    return { rows: rows.slice(skip, skip + limit), accounts: rows.length };
  }

  // read off each group's own list, so a double serving one group's items serves the merge too
  async getGroupItems(custIds: number[], groups: string[], limit: number, skip: number): Promise<PortfolioRow[]> {
    const byItem = new Map<string, PortfolioRow>();
    for (const group of groups) {
      for (const row of await this.getPortfolio(custIds, 'group_items', Number.MAX_SAFE_INTEGER, group)) {
        const seen = byItem.get(row.name);
        if (!seen) byItem.set(row.name, { ...row });
        else {
          seen.rank += row.rank;
          seen.accounts = (seen.accounts ?? 0) + (row.accounts ?? 0);
          seen.currentSales = (seen.currentSales ?? 0) + (row.currentSales ?? 0);
          if (row.orders != null) seen.orders = (seen.orders ?? 0) + row.orders;
        }
      }
    }
    const rows = [...byItem.values()].sort((x, y) => y.rank - x.rank || (y.currentSales ?? 0) - (x.currentSales ?? 0));
    return rows.slice(skip, skip + limit);
  }

  async listPortfolioGroups(custIds: number[]): Promise<PortfolioGroup[]> {
    const counts = new Map<string, number>();
    for (const custId of custIds) {
      const names = new Set<string>();
      for (const g of GROUP_PERFORMANCE[custId] ?? []) names.add(g.name);
      for (const it of LINE_ITEMS[custId] ?? []) if (it.productCategory) names.add(it.productCategory);
      for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return [...counts.entries()].map(([name, accounts]) => ({ name, accounts }));
  }
}
