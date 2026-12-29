import 'reflect-metadata';
import sql from 'mssql';
import { WHISPER_CATEGORIES } from '@nudge/shared';
import { SqlDataProvider } from '../src/data/sql-data.provider';
import type { NudgeDataProvider } from '../src/data/data-provider';
import type { SqlPortfolioView } from '../src/data/sql/portfolio-sql';
import { accountsFor, unansweredFor } from '../src/auth/territory-queries';

// read only: runs every business read once against the real database for one rep's book, and fails on an error, an empty answer or a field blank in every row

interface Call {
  label: string;
  run: () => Promise<unknown>;
}

// a typed record, so a read added to the interface fails the typecheck until it has a call here
type Calls = { [K in keyof NudgeDataProvider]: Call | Call[] };

// every view with a query body of its own, typed so a new view needs a line here
const SQL_VIEWS: { [V in SqlPortfolioView]: true } = {
  declines: true,
  opportunity: true,
  type_mix: true,
  group_leaders: true,
  group_items: true,
  assignments: true,
  largest: true,
  largest_gp: true,
  smallest: true,
  top_items: true,
  stopped: true,
  returns: true,
  margin_down: true,
  group_gap: true,
};

// answers that can be empty for a sound query, with the reason
const MAY_BE_EMPTY: Record<string, string> = {
  getLayerDate: 'null when the answer layer matches no recent month end',
  getOpenQuotes: 'a distributor that sends no quotes feed has none',
  'getPortfolio(returns)': 'a distributor that loads no returns has none',
};

const NOT_SELECTED = 'the query selects it as NULL or not at all';
const NO_RETURNS = 'blank where the distributor loads no returns';

// fields that can be blank in every row of a sound answer, with the reason, so a field that was filled and goes blank fails
const MAY_BE_BLANK: Record<string, Array<[string[], string]>> = {
  getWhispers: [
    [['[].spokenText'], 'set by the voice path, never read'],
    [['[].rank'], 'only the ranked read carries a rank'],
    [['[].shortText'], 'served only for channels whose short text is right, and absent where the distributor writes none'],
  ],
  getRankedWhispers: [
    [['[].spokenText'], 'set by the voice path, never read'],
    [['[].productCategory', '[].opportunityGap', '[].realisticOpportunity'], NOT_SELECTED],
  ],
  getReturns: [[['[].value'], NO_RETURNS]],
  getReturnsDetail: [[['.lastReturn'], NO_RETURNS]],
  'getPeriodLadder(book)': [[['.rows[].itemCode'], 'a ladder that is not split by item names no item']],
  'getPeriodLadderBy(group)': [[['.rows[].itemCode'], 'a ladder split by group names no item']],
  getBookTrend: [[['.groups[].group'], 'a group line is its own group, only an item line names one']],
  'getPlanWhispers(ranking)': [[['.rows[].product'], NOT_SELECTED]],
  'getPortfolio(declines)': [
    [
      [
        '[].opportunity',
        '[].accounts',
        '[].orders',
        '[].items',
        '[].lastBought',
        '[].marginNow',
        '[].marginBefore',
        '[].grossProfit',
        '[].grossProfitBefore',
      ],
      NOT_SELECTED,
    ],
  ],
  'getPortfolio(opportunity)': [
    [
      [
        '[].currentSales',
        '[].previousSales',
        '[].change',
        '[].orders',
        '[].items',
        '[].lastBought',
        '[].marginNow',
        '[].marginBefore',
        '[].grossProfit',
        '[].grossProfitBefore',
      ],
      NOT_SELECTED,
    ],
  ],
  'getPortfolio(type_mix)': [
    [
      [
        '[].custId',
        '[].currentSales',
        '[].previousSales',
        '[].change',
        '[].opportunity',
        '[].orders',
        '[].items',
        '[].lastBought',
        '[].marginNow',
        '[].marginBefore',
        '[].grossProfit',
        '[].grossProfitBefore',
      ],
      NOT_SELECTED,
    ],
  ],
  'getPortfolio(group_leaders)': [
    [
      [
        '[].previousSales',
        '[].change',
        '[].opportunity',
        '[].accounts',
        '[].orders',
        '[].lastBought',
        '[].marginNow',
        '[].marginBefore',
        '[].grossProfit',
        '[].grossProfitBefore',
      ],
      NOT_SELECTED,
    ],
  ],
  'getPortfolio(group_items)': [
    [
      [
        '[].custId',
        '[].previousSales',
        '[].change',
        '[].opportunity',
        '[].items',
        '[].lastBought',
        '[].marginNow',
        '[].marginBefore',
        '[].grossProfit',
        '[].grossProfitBefore',
      ],
      NOT_SELECTED,
    ],
  ],
  'getPortfolio(assignments)': [
    [
      [
        '[].change',
        '[].opportunity',
        '[].accounts',
        '[].items',
        '[].lastBought',
        '[].marginNow',
        '[].marginBefore',
        '[].grossProfit',
        '[].grossProfitBefore',
      ],
      NOT_SELECTED,
    ],
  ],
  'getPortfolio(largest)': [
    [
      [
        '[].change',
        '[].opportunity',
        '[].accounts',
        '[].items',
        '[].lastBought',
        '[].marginNow',
        '[].marginBefore',
        '[].grossProfit',
        '[].grossProfitBefore',
      ],
      NOT_SELECTED,
    ],
  ],
  'getPortfolio(largest_gp)': [
    [['[].change', '[].opportunity', '[].accounts', '[].orders', '[].items', '[].lastBought', '[].marginBefore'], NOT_SELECTED],
  ],
  'getPortfolio(smallest)': [
    [
      [
        '[].change',
        '[].opportunity',
        '[].accounts',
        '[].items',
        '[].lastBought',
        '[].marginNow',
        '[].marginBefore',
        '[].grossProfit',
        '[].grossProfitBefore',
      ],
      NOT_SELECTED,
    ],
  ],
  'getPortfolio(top_items)': [
    [
      [
        '[].custId',
        '[].previousSales',
        '[].change',
        '[].opportunity',
        '[].items',
        '[].lastBought',
        '[].marginNow',
        '[].marginBefore',
        '[].grossProfit',
        '[].grossProfitBefore',
      ],
      NOT_SELECTED,
    ],
  ],
  'getPortfolio(stopped)': [
    [
      [
        '[].previousSales',
        '[].change',
        '[].opportunity',
        '[].accounts',
        '[].orders',
        '[].items',
        '[].marginNow',
        '[].marginBefore',
        '[].grossProfit',
        '[].grossProfitBefore',
      ],
      NOT_SELECTED,
    ],
  ],
  'getPortfolio(margin_down)': [
    [
      ['[].change', '[].opportunity', '[].accounts', '[].orders', '[].items', '[].lastBought', '[].grossProfit', '[].grossProfitBefore'],
      NOT_SELECTED,
    ],
  ],
  'getPortfolio(group_gap)': [
    [
      [
        '[].previousSales',
        '[].change',
        '[].opportunity',
        '[].accounts',
        '[].orders',
        '[].lastBought',
        '[].marginNow',
        '[].marginBefore',
        '[].grossProfit',
        '[].grossProfitBefore',
      ],
      NOT_SELECTED,
    ],
  ],
  getGroupStops: [[['[].change', '[].opportunity', '[].accounts'], 'the row is built with them null']],
  getGroupLeaders: [[['.rows[].change', '.rows[].opportunity', '.rows[].accounts', '.rows[].orders'], 'the row is built with them null']],
  getGroupItems: [[['[].custId', '[].previousSales', '[].change', '[].opportunity', '[].items'], 'the row is built with them null']],
};

// fields a row carries only when the query returned them, so their absence is the fault
const MUST_APPEAR: Record<string, string[]> = {
  'getPortfolio(top_items)': ['[].code'],
  'getPortfolio(group_items)': ['[].code'],
};

function env(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(
      `${name} is not set. Set the NUDGE_SQL_* variables, NUDGE_SQL_ENTITY and NUDGE_EVAL_USER (a rep's user id at that entity).`,
    );
    process.exit(2);
  }
  return v;
}

function shiftDay(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

type Tally = Map<string, { seen: number; blank: number }>;

function isBlank(v: unknown): boolean {
  if (v === null || v === undefined || v === '') return true;
  if (typeof v === 'number') return Number.isNaN(v);
  if (v instanceof Date) return Number.isNaN(v.getTime());
  return false;
}

function tally(v: unknown, path: string, out: Tally): void {
  if (Array.isArray(v)) {
    for (const x of v) tally(x, `${path}[]`, out);
    return;
  }
  if (v instanceof Map) {
    for (const [k, x] of v) {
      tally(k, `${path}{key}`, out);
      tally(x, `${path}{}`, out);
    }
    return;
  }
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    for (const [k, x] of Object.entries(v)) tally(x, `${path}.${k}`, out);
    return;
  }
  const t = out.get(path) ?? { seen: 0, blank: 0 };
  t.seen += 1;
  if (isBlank(v)) t.blank += 1;
  out.set(path, t);
}

function size(v: unknown): number | null {
  if (Array.isArray(v)) return v.length;
  if (v instanceof Map) return v.size;
  if (v && typeof v === 'object' && Array.isArray((v as { rows?: unknown }).rows)) return (v as { rows: unknown[] }).rows.length;
  return null;
}

function faults(label: string, value: unknown): string[] {
  const out: string[] = [];
  const n = size(value);
  if ((value === null || n === 0) && !MAY_BE_EMPTY[label]) out.push('empty');
  const t: Tally = new Map();
  tally(value, '', t);
  const allowed = new Set((MAY_BE_BLANK[label] ?? []).flatMap(([paths]) => paths));
  for (const [path, { seen, blank }] of t) {
    // a field null on some rows and an object on the rest is filled
    const filled = [...t.keys()].some((k) => k.startsWith(`${path}.`) || k.startsWith(`${path}[`));
    if (seen > 0 && blank === seen && !filled && !allowed.has(path) && !(path === '' && MAY_BE_EMPTY[label]))
      out.push(`${path || 'value'} blank in all ${seen}`);
  }
  for (const path of MUST_APPEAR[label] ?? []) if (n && !t.has(path)) out.push(`${path} missing`);
  return out;
}

async function main(): Promise<void> {
  const base = {
    server: env('NUDGE_SQL_SERVER'),
    database: env('NUDGE_SQL_DATABASE'),
    user: env('NUDGE_SQL_USER'),
    password: env('NUDGE_SQL_PASSWORD'),
  };
  const entityId = Number(env('NUDGE_SQL_ENTITY'));
  const userId = Number(env('NUDGE_EVAL_USER'));
  const pool = await new sql.ConnectionPool({ ...base, options: { encrypt: true, trustServerCertificate: true } }).connect();
  const ids = await accountsFor(pool, entityId, userId);
  // the stopped view reads the accounts the answer layer no longer carries, as the tool does
  const unanswered = await unansweredFor(pool, entityId, userId);
  await pool.close();
  if (ids.length === 0) throw new Error(`user ${userId} has no accounts at entity ${entityId}`);
  const data = new SqlDataProvider({ ...base, entityId });

  // the arguments come from the reads themselves, so they hold at any entity: the rep's largest account, its top item, its latest invoice, its first bought group
  const [largest] = await data.getPortfolio(ids, 'largest', 1);
  const custId = largest?.custId ?? ids[0];
  const [customer] = await data.listCustomers([custId]);
  const items = await data.getItems(custId, 5, 'sales');
  const itemCodes = items.map((i) => i.code ?? '').filter(Boolean);
  const [invoice] = await data.getRecentInvoices(custId, 1);
  const groups = await data.getProductGroups(custId);
  const group = groups.find((g) => g.buying)?.name ?? groups[0]?.name ?? '';
  const bookGroups = (await data.listPortfolioGroups(ids)).sort((a, b) => b.accounts - a.accounts || a.name.localeCompare(b.name));
  const other = bookGroups.find((g) => g.name !== group)?.name ?? group;
  const opportunityGroups = (await data.listOpportunityGroups()).sort().slice(0, 3);
  const to = (await data.getCoverageDate()) ?? new Date().toISOString().slice(0, 10);
  const from = shiftDay(to, -90);
  const word = (customer?.name ?? '').split(/\s+/)[0] ?? '';
  const categoryWord = group.split(/\s+/)[0] ?? '';
  console.log(
    `entity ${entityId}, user ${userId}: ${ids.length} accounts, ${unanswered.length} without figures; account ${custId}, item ${itemCodes[0] ?? 'none'}, invoice ${invoice?.invoiceNumber ?? 'none'}, group ${group || 'none'}, ${from} to ${to}`,
  );

  const one = (label: string, run: () => Promise<unknown>): Call => ({ label, run });
  const calls: Calls = {
    ping: one('ping', () => data.ping()),
    getAsOf: one('getAsOf', () => data.getAsOf()),
    getCoverageDate: one('getCoverageDate', () => data.getCoverageDate()),
    getDistributorName: one('getDistributorName', () => data.getDistributorName()),
    getLayerDate: one('getLayerDate', () => data.getLayerDate()),
    listCustomers: one('listCustomers', () => data.listCustomers(ids)),
    searchCustomers: one('searchCustomers', () => data.searchCustomers(ids, word, 0, 10)),
    getWhispers: one('getWhispers', () => data.getWhispers(custId, [...WHISPER_CATEGORIES])),
    getRankedWhispers: one('getRankedWhispers', () => data.getRankedWhispers(custId, 10)),
    getRevenueSummary: one('getRevenueSummary', () => data.getRevenueSummary(custId)),
    getTrend: one('getTrend', () => data.getTrend(custId)),
    getItems: one('getItems', () => data.getItems(custId, 10, 'sales')),
    getItemHistory: one('getItemHistory', () => data.getItemHistory(custId, itemCodes[0] ?? '', 10)),
    getInvoiceLines: one('getInvoiceLines', () => data.getInvoiceLines(custId, invoice?.invoiceNumber ?? '')),
    findItemCategories: one('findItemCategories', () => data.findItemCategories(custId, categoryWord)),
    getCategoryHistory: one('getCategoryHistory', () => data.getCategoryHistory(custId, group, 10)),
    getCategoryItems: one('getCategoryItems', () => data.getCategoryItems(custId, group, 10)),
    getItemTotals: [
      one('getItemTotals code', () => data.getItemTotals(custId, 'code', itemCodes[0] ?? '', 5)),
      one('getItemTotals prefix', () => data.getItemTotals(custId, 'prefix', (itemCodes[0] ?? '').slice(0, 3), 5)),
      one('getItemTotals category', () => data.getItemTotals(custId, 'category', group, 5)),
    ],
    getItemTotalsBetween: [
      // the top item of the twelve months can be one the account stopped buying before the last 90 days, so its code is read over the year
      one('getItemTotalsBetween code', () => data.getItemTotalsBetween(custId, 'code', itemCodes[0] ?? '', shiftDay(to, -365), to, 5)),
      one('getItemTotalsBetween prefix', () => data.getItemTotalsBetween(custId, 'prefix', (itemCodes[0] ?? '').slice(0, 3), from, to, 5)),
      one('getItemTotalsBetween category', () => data.getItemTotalsBetween(custId, 'category', group, from, to, 5)),
    ],
    getItemCategoryNames: one('getItemCategoryNames', () => data.getItemCategoryNames(custId)),
    getRecentInvoices: one('getRecentInvoices', () => data.getRecentInvoices(custId, 5)),
    getReturns: one('getReturns', () => data.getReturns(custId, 365)),
    getReturnsDetail: one('getReturnsDetail', () => data.getReturnsDetail(custId, 365)),
    getProductGroups: one('getProductGroups', () => data.getProductGroups(custId)),
    getItemCategories: one('getItemCategories', () => data.getItemCategories(custId, itemCodes)),
    getGroupPerformance: one('getGroupPerformance', () => data.getGroupPerformance(custId)),
    getPriceMethodMix: one('getPriceMethodMix', () => data.getPriceMethodMix(custId)),
    getItemBreadth: one('getItemBreadth', () => data.getItemBreadth(custId)),
    getFrequentItems: one('getFrequentItems', () => data.getFrequentItems(custId, 10)),
    getProfitability: one('getProfitability', () => data.getProfitability(custId)),
    getPreviousYearOrders: one('getPreviousYearOrders', () => data.getPreviousYearOrders(custId)),
    getOrderCounts: one('getOrderCounts', () => data.getOrderCounts()),
    getSalesBetween: one('getSalesBetween', () => data.getSalesBetween(from, to)),
    getQuietBetween: one('getQuietBetween', () => data.getQuietBetween(from, to)),
    getAccountSalesBetween: one('getAccountSalesBetween', () => data.getAccountSalesBetween(custId, from, to)),
    getMonthlySales: one('getMonthlySales', () => data.getMonthlySales(custId)),
    getPeriodLadder: [
      one('getPeriodLadder(book)', () => data.getPeriodLadder(ids, null)),
      one('getPeriodLadder(items)', () => data.getPeriodLadder(ids, itemCodes)),
    ],
    getPeriodLadderBy: [
      one('getPeriodLadderBy(group)', () => data.getPeriodLadderBy(ids, 'group', 'year', 10)),
      one('getPeriodLadderBy(item)', () => data.getPeriodLadderBy(ids, 'item', 'quarter', 10)),
    ],
    getBookTrend: one('getBookTrend', () => data.getBookTrend(ids)),
    getQuarterlySales: one('getQuarterlySales', () => data.getQuarterlySales(custId)),
    getMonthlyByGroup: one('getMonthlyByGroup', () => data.getMonthlyByGroup(custId)),
    getMarginRisk: one('getMarginRisk', () => data.getMarginRisk(custId)),
    getModelGaps: one('getModelGaps', () => data.getModelGaps(custId, 10)),
    getItemsInPeriod: one('getItemsInPeriod', () => data.getItemsInPeriod(custId, 180, 10, 'sales', 'top')),
    getItemsBetween: one('getItemsBetween', () => data.getItemsBetween(custId, from, to, 10)),
    getOrdersInPeriod: one('getOrdersInPeriod', () => data.getOrdersInPeriod(custId, 90)),
    getPriceMethodInPeriod: one('getPriceMethodInPeriod', () => data.getPriceMethodInPeriod(custId, 180)),
    getGroupPerformanceInPeriod: one('getGroupPerformanceInPeriod', () => data.getGroupPerformanceInPeriod(custId, 180)),
    getGroupPerformanceBetween: one('getGroupPerformanceBetween', () => data.getGroupPerformanceBetween(custId, from, to)),
    getLapsedItems: one('getLapsedItems', () => data.getLapsedItems(custId, 10)),
    getReorderPointItems: one('getReorderPointItems', () => data.getReorderPointItems(custId)),
    getSmallestItems: one('getSmallestItems', () => data.getSmallestItems(custId, 10, 'sales')),
    getGroupItemCodes: one('getGroupItemCodes', () => data.getGroupItemCodes(ids, group)),
    getPeerGroupItems: one('getPeerGroupItems', () => data.getPeerGroupItems(custId, group, 10)),
    getAccountItemCodes: one('getAccountItemCodes', () => data.getAccountItemCodes(custId)),
    listEntityGroups: one('listEntityGroups', () => data.listEntityGroups()),
    getPeerItemGaps: one('getPeerItemGaps', () => data.getPeerItemGaps(custId, 10)),
    getUnagreedItems: one('getUnagreedItems', () => data.getUnagreedItems(custId, 10)),
    getPortfolio: (Object.keys(SQL_VIEWS) as SqlPortfolioView[]).map((view) =>
      one(`getPortfolio(${view})`, () => data.getPortfolio(view === 'stopped' ? unanswered : ids, view, 10, group, 0, other)),
    ),
    getGroupStops: one('getGroupStops', () => data.getGroupStops(ids, 10, 0)),
    listPortfolioGroups: one('listPortfolioGroups', () => data.listPortfolioGroups(ids)),
    getGroupLeaders: one('getGroupLeaders', () => data.getGroupLeaders(ids, [group, other], 10, 0)),
    getGroupItems: one('getGroupItems', () => data.getGroupItems(ids, [group, other], 10, 0)),
    getOpenQuotes: one('getOpenQuotes', () => data.getOpenQuotes(ids)),
    listOpportunityGroups: one('listOpportunityGroups', () => data.listOpportunityGroups()),
    getGroupOpportunities: one('getGroupOpportunities', () => data.getGroupOpportunities(ids, opportunityGroups)),
    getPlanWhispers: [
      one('getPlanWhispers(ranking)', () => data.getPlanWhispers(ids, [...WHISPER_CATEGORIES], true, 10)),
      one('getPlanWhispers(whispers)', () => data.getPlanWhispers(ids, [...WHISPER_CATEGORIES], false, 10)),
    ],
  };

  const started = Date.now();
  let failed = 0;
  let count = 0;
  for (const entry of Object.values(calls)) {
    for (const call of Array.isArray(entry) ? entry : [entry]) {
      count += 1;
      const t = Date.now();
      let problems: string[];
      let rows = '';
      try {
        const value = await call.run();
        problems = call.label === 'ping' && value !== true ? ['ping did not answer'] : faults(call.label, value);
        const n = size(value);
        rows = n === null ? '' : ` ${n} rows`;
        if ((value === null || n === 0) && MAY_BE_EMPTY[call.label]) rows += ` (empty: ${MAY_BE_EMPTY[call.label]})`;
      } catch (e) {
        problems = [`threw ${String((e as Error).message ?? e).slice(0, 300)}`];
      }
      const ms = Date.now() - t;
      if (problems.length) failed += 1;
      console.log(`${problems.length ? 'FAIL' : 'ok  '} ${call.label} ${ms}ms${rows}${problems.length ? `: ${problems.join('; ')}` : ''}`);
    }
  }
  await data.close();
  console.log(`${count} calls over ${Object.keys(calls).length} reads in ${Math.round((Date.now() - started) / 1000)}s, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(String((e as Error).message ?? e));
  process.exit(1);
});
