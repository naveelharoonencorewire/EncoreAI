import { needsGroup, viewAllowed, ORDER_COUNT_VIEWS, portfolioRowsAreAccounts, RANGE_VIEWS, windowCovers, yearCovers } from '@nudge/shared';
import type { BookTrend, PermissionScope, PortfolioGroup, PortfolioResult, PortfolioView } from '@nudge/shared';
import { dataCacheKey } from '../cache/cache.service';
import type { CustomerRecord, OrderCountRow, PortfolioRow } from '../data/data-provider';
import { toPortfolioEntry } from '../data/portfolio-facts';
import { leaderGroups, matchPortfolioGroup } from '../data/portfolio-group';
import { accountOrderValue } from '../data/revenue-facts';
import { analyseBook } from '../data/book-analysis';
import type { AnalysisAsk } from '../data/book-analysis';
import { BUNDLE_TTL_MS, CACHE_LABEL, ORDER_COUNTS_TTL_MS, PORTFOLIO_MAX } from './tool-limits';
import type { PortfolioRequest } from './tool-requests';
import { entityKey, pageSize, pageStart, runsTo, ToolArea, ToolContext } from './tool-context';
import { PortfolioFeeds } from './portfolio-feeds';
import { PortfolioRanges, windowedPortfolio } from './portfolio-ranges';

const NOT_ACCOUNTS = new Set<PortfolioView>(['type_mix', 'group_items', 'top_items']);

export class PortfolioTools extends ToolArea {
  constructor(
    ctx: ToolContext,
    private readonly feeds: PortfolioFeeds,
    private readonly ranges: PortfolioRanges,
  ) {
    super(ctx);
  }

  async runBookTrend(scope: PermissionScope): Promise<{ trend: BookTrend; asOf: string; allowed: boolean }> {
    const asOf = (await this.ctx.coverage(null)).asOf;
    const allowed = scope.allowedCategories.includes('Revenue');
    const empty: BookTrend = { on: null, current: 0, previous: 0, groups: [], items: [] };
    if (!allowed) return { trend: empty, asOf, allowed };
    const key = dataCacheKey({ scope, tool: 'GetPortfolio', customerId: 0, period: 'book-trend', dataVersion: CACHE_LABEL });
    const trend = await this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.data.getBookTrend(scope.custIds));
    return { trend, asOf, allowed };
  }

  async runPortfolio(req: PortfolioRequest): Promise<PortfolioResult> {
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetPortfolio',
      customerId: 0,
      // the group, the days and the amounts are all in the key, or every one asked about would be served the first one's ranking
      period: `portfolio:${req.view}:${(req.groupQuery ?? '').toLowerCase()}:${(req.otherGroupQuery ?? '').toLowerCase()}:from${pageStart(req)}:n${pageSize(req)}:t${(req.customerType ?? '').toLowerCase()}:${req.window ? `${req.window.unit}${req.window.count}` : 'year'}:${rangeKey(req)}`,
      dataVersion: CACHE_LABEL,
    });
    const result = await this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.buildPortfolio(req));
    return this.withAccountNumbers(result, req.scope);
  }

  private bookOf(scope: PermissionScope): Promise<CustomerRecord[]> {
    const key = dataCacheKey({ scope, tool: 'AccountNumbers', customerId: 0, period: 'book', dataVersion: CACHE_LABEL });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.data.listCustomers([...scope.custIds, ...(scope.unansweredCustIds ?? [])]));
  }

  async customerTypes(scope: PermissionScope): Promise<string[]> {
    const book = await this.bookOf(scope).catch(() => [] as CustomerRecord[]);
    return [...new Set(book.map((c) => (c.customerType ?? '').trim()).filter(Boolean))];
  }

  // every account's sales this year and the year before, the one read the growth view, the type mix and a worked-out list all share
  private bookSales(scope: PermissionScope): Promise<PortfolioRow[]> {
    const ids = scope.custIds;
    const salesKey = dataCacheKey({ scope, tool: 'GetPortfolio', customerId: 0, period: 'booksales', dataVersion: CACHE_LABEL });
    return this.cache.getOrSet(salesKey, BUNDLE_TTL_MS, () => this.data.getPortfolio(ids, 'largest', Math.max(ids.length, 1)));
  }

  private async yearsCovered(): Promise<string | null> {
    const [ledgerOn, layerOn] = await Promise.all([this.data.getCoverageDate(), this.ctx.layerOn()]);
    const thisYear = yearCovers(layerOn, 0);
    const lastYear = yearCovers(layerOn, 1);
    return thisYear && lastYear
      ? `the last 12 months are ${thisYear} and the year before ${lastYear}, and ${runsTo(layerOn, ledgerOn)}`
      : null;
  }

  async runBookAnalysis(scope: PermissionScope, ask: AnalysisAsk): Promise<PortfolioResult[]> {
    const [asOf, rows, covers] = await Promise.all([this.data.getAsOf(), this.bookSales(scope), this.yearsCovered()]);
    const read = analyseBook(rows, ask);
    const results = read.parts.map((part, i): PortfolioResult => ({
      view: part.view,
      title: analysisTitle(ask, part.amounts),
      bookFacts: i === 0 ? read.bookFacts : null,
      amounts: part.amounts,
      matched: part.matched,
      covers,
      assigned: scope.assignedCount ?? null,
      entries: part.rows.map((r) => {
        const e = toPortfolioEntry(r, part.view);
        return { ...e, facts: [...e.facts, ...((r.custId != null ? part.extra.get(r.custId) : undefined) ?? [])] };
      }),
      startAt: 1,
      nextStartAt: null,
      accountsConsidered: scope.custIds.length,
      accountsWithoutData: 0,
      asOf,
      partial: part.matched > part.rows.length,
    }));
    return Promise.all(results.map((r) => this.withAccountNumbers(r, scope)));
  }

  private async byType(req: PortfolioRequest, asOf: string, startAt: number): Promise<PortfolioResult> {
    const ids = req.scope.custIds;
    const [rows, counts, book] = await Promise.all([
      this.bookSales(req.scope),
      req.view === 'type_mix' ? this.orderCounts(req.scope) : Promise.resolve([] as OrderCountRow[]),
      this.bookOf(req.scope),
    ]);
    const typeOf = new Map(book.map((c) => [c.custId, (c.customerType ?? '').trim()]));
    const wanted = (id: number | null | undefined): boolean =>
      !req.customerType || (id != null && (typeOf.get(id) ?? '').toLowerCase() === req.customerType.toLowerCase());
    let all: PortfolioRow[];
    if (req.view === 'growth') {
      all = rows
        .filter((r) => wanted(r.custId) && (r.previousSales ?? 0) > 0 && (r.currentSales ?? 0) > (r.previousSales ?? 0))
        .map((r) => ({
          ...r,
          change: (r.currentSales ?? 0) - (r.previousSales ?? 0),
          rank: (r.currentSales ?? 0) - (r.previousSales ?? 0),
        }))
        .sort((a, b) => b.rank - a.rank);
    } else {
      const orders = new Map(counts.map((c) => [c.custId, c.ordersNow]));
      const byType = new Map<string, PortfolioRow>();
      for (const id of ids) {
        if (!wanted(id)) continue;
        const type = typeOf.get(id) || 'Not stated';
        const seen = byType.get(type) ?? {
          name: type,
          rank: 0,
          currentSales: 0,
          previousSales: 0,
          change: null,
          opportunity: null,
          accounts: 0,
          orders: 0,
        };
        seen.accounts = (seen.accounts ?? 0) + 1;
        seen.orders = (seen.orders ?? 0) + (orders.get(id) ?? 0);
        byType.set(type, seen);
      }
      for (const r of rows) {
        const seen = r.custId != null && wanted(r.custId) ? byType.get(typeOf.get(r.custId) || 'Not stated') : undefined;
        if (!seen) continue;
        seen.currentSales = (seen.currentSales ?? 0) + (r.currentSales ?? 0);
        seen.previousSales = (seen.previousSales ?? 0) + (r.previousSales ?? 0);
      }
      all = [...byType.values()]
        .map((t) => ({ ...t, rank: t.currentSales ?? 0, orderValue: accountOrderValue(t.currentSales, t.orders ?? null) }))
        .sort((a, b) => b.rank - a.rank || (b.accounts ?? 0) - (a.accounts ?? 0));
    }
    const size = req.view === 'type_mix' && !req.topN ? PORTFOLIO_MAX : pageSize(req);
    const page = all.slice(startAt - 1, startAt - 1 + size);
    const nextStartAt = startAt - 1 + page.length < all.length ? startAt + page.length : null;
    return {
      view: req.view,
      customerType: req.customerType ?? null,
      matched: all.length,
      covers: await this.yearsCovered(),
      assigned: req.scope.assignedCount ?? null,
      entries: page.map((r) => toPortfolioEntry(r, req.view)),
      startAt,
      nextStartAt,
      accountsConsidered: ids.length,
      accountsWithoutData: 0,
      asOf,
      partial: nextStartAt !== null || startAt > 1,
    };
  }

  private async withAccountNumbers(result: PortfolioResult, scope: PermissionScope): Promise<PortfolioResult> {
    if (result.entries.length === 0 || NOT_ACCOUNTS.has(result.view)) return result;
    const book = await this.bookOf(scope).catch(() => []);
    const numbers = new Map(book.filter((c) => c.accountNumber).map((c) => [c.name.trim().toUpperCase(), c.accountNumber as string]));
    // by id where the row has one, since a name shared by several accounts would give whichever number the book listed last
    const byId = new Map(book.filter((c) => c.accountNumber).map((c) => [c.custId, c.accountNumber as string]));
    return {
      ...result,
      entries: result.entries.map((e) => ({
        ...e,
        accountNumber: (e.custId != null ? byId.get(e.custId) : undefined) ?? numbers.get(e.name.trim().toUpperCase()) ?? null,
      })),
    };
  }

  private async buildPortfolio(req: PortfolioRequest): Promise<PortfolioResult> {
    // a customer type asked of the largest ranks only that type's accounts, as growth and the type mix already do
    if ((req.view === 'largest' || req.view === 'largest_gp' || req.view === 'smallest') && req.customerType) {
      const type = req.customerType.trim().toLowerCase();
      const ofType = new Set(
        (await this.bookOf(req.scope)).filter((c) => (c.customerType ?? '').trim().toLowerCase() === type).map((c) => c.custId),
      );
      const scope = { ...req.scope, custIds: req.scope.custIds.filter((id) => ofType.has(id)) };
      return { ...(await this.buildPortfolio({ ...req, scope, customerType: null })), customerType: req.customerType };
    }
    const asOf = await this.data.getAsOf();
    const allowed = viewAllowed(req.view, req.scope.allowedCategories);
    const bookGroups = allowed && needsGroup(req.view) && req.groupQuery ? await this.data.listPortfolioGroups(req.scope.custIds) : [];
    const group = req.groupQuery ? matchPortfolioGroup(bookGroups, req.groupQuery) : null;
    const without = req.view === 'group_gap' && req.otherGroupQuery ? matchPortfolioGroup(bookGroups, req.otherGroupQuery) : null;
    const bothKnown = req.view !== 'group_gap' || (group !== null && without !== null);
    const startAt = pageStart(req);
    if (allowed && req.range && RANGE_VIEWS.includes(req.view)) return this.ranges.rangedPortfolio(req, req.range, startAt, asOf);
    // stopped is read off the dated ledger, since the answer layer drops an account once it stops and credits are not buying
    if (allowed && req.view === 'stopped') return this.ranges.rangedPortfolio(req, null, startAt, asOf);
    if (allowed && req.view === 'sales_between') return this.ranges.rangedPortfolio(req, null, startAt, asOf);
    const windowed = allowed && req.view === 'largest' && req.window ? await this.ranges.windowRanking(req.scope, req.window) : null;
    if (windowed && req.window) return windowedPortfolio(req, req.window, windowed, startAt, asOf);
    if (req.view === 'call_first') return this.feeds.callFirst(req, asOf, allowed);
    if (allowed && (req.view === 'growth' || req.view === 'type_mix')) return this.byType(req, asOf, startAt);
    if (req.view === 'open_quotes') return this.feeds.openQuotes(req, asOf, startAt);
    if (req.view === 'group_opportunity') return this.feeds.groupOpportunity(req, asOf, startAt, allowed);
    if (req.view === 'week_plan') return this.feeds.weekPlan(req, asOf, startAt);
    if (allowed && req.view === 'group_leaders' && req.groupQuery) return this.groupLeaders(req, bookGroups, group, startAt, asOf);
    if (allowed && req.view === 'group_items' && req.groupQuery) return this.groupItems(req, bookGroups, group, startAt, asOf);
    // an account that stopped buying has no answer layer row, so that view reads the accounts held without one
    const ids = req.view === 'stopped' ? (req.scope.unansweredCustIds ?? []) : req.scope.custIds;
    const counted = ORDER_COUNT_VIEWS.includes(req.view);
    const orderIds = req.view === 'one_order' ? [...req.scope.custIds, ...(req.scope.unansweredCustIds ?? [])] : req.scope.custIds;
    const matches = allowed && counted ? byOrderCounts(await this.orderCounts(req.scope), new Set(orderIds), req.view) : null;
    // the whole gap list is read once, so its count is of the accounts lacking the second group and not of every buyer of the first
    const gap =
      allowed && req.view === 'group_gap' && group && without
        ? await this.data.getPortfolio(ids, req.view, ids.length, group.name, 0, without.name)
        : null;
    const rows = !allowed
      ? []
      : gap
        ? gap.slice(startAt - 1, startAt - 1 + pageSize(req))
        : matches
          ? matches.slice(startAt - 1, startAt - 1 + pageSize(req))
          : req.view === 'group_stopped'
            ? await this.data.getGroupStops(ids, pageSize(req), startAt - 1)
            : (!needsGroup(req.view) || group) && bothKnown
              ? await this.data.getPortfolio(ids, req.view, pageSize(req), group?.name, startAt - 1, without?.name)
              : [];
    const considered = req.view === 'one_order' ? orderIds.length : ids.length;
    const named = req.view === 'type_mix' ? rows.reduce((n, r) => n + (r.accounts ?? 0), 0) : rows.length;
    const past = portfolioRowsAreAccounts(req.view) && startAt + rows.length > (gap?.length ?? matches?.length ?? considered);
    const nextStartAt = rows.length < pageSize(req) || past ? null : startAt + rows.length;
    // read for an empty list too, or its own wording names a span the grounding check has nothing to trace to
    const yearly = req.view === 'largest' || req.view === 'largest_gp' || req.view === 'smallest' || req.view === 'declines';
    const ledgerOn = yearly || req.view === 'group_stopped' || counted ? await this.data.getCoverageDate() : null;
    const layerOn = yearly ? await this.ctx.layerOn() : ledgerOn;
    const on = layerOn;
    const thisYear = yearCovers(on, 0);
    const lastYear = yearCovers(on, 1);
    const twoYears = windowCovers(on, null, 730);
    const years =
      thisYear && lastYear ? `the last 12 months are ${thisYear} and the year before ${lastYear}, and ${runsTo(layerOn, ledgerOn)}` : null;
    return {
      matched: gap?.length ?? matches?.length ?? (req.view === 'group_leaders' && group && bothKnown ? group.accounts : null),
      covers:
        req.view === 'one_order'
          ? twoYears
            ? `the last 24 months are ${twoYears}, and their data runs to ${twoYears.split(' to ')[1]}`
            : null
          : years,
      view: req.view,
      group: bothKnown ? group : null,
      without,
      assigned: req.scope.assignedCount ?? null,
      entries: rows.map((r) => toPortfolioEntry(r, req.view)),
      startAt,
      nextStartAt,
      accountsConsidered: considered,
      accountsWithoutData: req.view === 'type_mix' ? Math.max(0, considered - named) : 0,
      asOf,
      partial: nextStartAt !== null || startAt > 1,
    };
  }

  // lighting is one group at one distributor and dozens at another, so the leaders are summed across every group the word reaches
  private async groupLeaders(
    req: PortfolioRequest,
    bookGroups: PortfolioGroup[],
    named: PortfolioGroup | null,
    startAt: number,
    asOf: string,
  ): Promise<PortfolioResult> {
    const said = (req.groupQuery ?? '').trim();
    const reached = leaderGroups(
      bookGroups.map((g) => g.name),
      said,
    );
    // power supplies reaches no group by its whole name but is still a group called Power
    const read = reached.read.length > 0 ? reached.read : named ? [named.name] : [];
    const found = read.length > 0 ? await this.data.getGroupLeaders(req.scope.custIds, read, pageSize(req), startAt - 1) : null;
    const rows = found?.rows ?? [];
    const nextStartAt = found && startAt - 1 + rows.length < found.accounts ? startAt + rows.length : null;
    return {
      view: req.view,
      matched: found?.accounts ?? null,
      covers: null,
      group: found ? { name: read.length === 1 ? read[0] : said, accounts: found.accounts } : null,
      groupsRead: read,
      groupsLeftOut: reached.read.length > 0 ? reached.leftOut : [],
      without: null,
      assigned: req.scope.assignedCount ?? null,
      entries: rows.map((r) => toPortfolioEntry(r, req.view)),
      startAt,
      nextStartAt,
      accountsConsidered: req.scope.custIds.length,
      accountsWithoutData: 0,
      asOf,
      partial: nextStartAt !== null || startAt > 1,
    };
  }

  // the items of a word are read across every group it reaches, as its largest buyers are
  private async groupItems(
    req: PortfolioRequest,
    bookGroups: PortfolioGroup[],
    named: PortfolioGroup | null,
    startAt: number,
    asOf: string,
  ): Promise<PortfolioResult> {
    const said = (req.groupQuery ?? '').trim();
    const reached = leaderGroups(
      bookGroups.map((g) => g.name),
      said,
    );
    const read = reached.read.length > 0 ? reached.read : named ? [named.name] : [];
    const rows = read.length > 0 ? await this.data.getGroupItems(req.scope.custIds, read, pageSize(req), startAt - 1) : [];
    // the buyers of any of the groups, counted once, as the largest buyers answer counts them
    const one = read.length === 1 ? bookGroups.find((g) => g.name === read[0]) : undefined;
    const accounts = read.length === 0 ? 0 : one ? one.accounts : (await this.data.getGroupLeaders(req.scope.custIds, read, 1, 0)).accounts;
    return {
      view: req.view,
      matched: null,
      covers: null,
      group: read.length > 0 ? { name: read.length === 1 ? read[0] : said, accounts } : null,
      groupsRead: read,
      groupsLeftOut: reached.read.length > 0 ? reached.leftOut : [],
      without: null,
      assigned: req.scope.assignedCount ?? null,
      entries: rows.map((r) => toPortfolioEntry(r, req.view)),
      startAt,
      nextStartAt: rows.length < pageSize(req) ? null : startAt + rows.length,
      accountsConsidered: req.scope.custIds.length,
      accountsWithoutData: 0,
      asOf,
      partial: rows.length >= pageSize(req) || startAt > 1,
    };
  }

  // kept an hour, since the two years of ledger behind it take seconds
  private orderCounts(scope: PermissionScope): Promise<OrderCountRow[]> {
    return this.cache.getOrSet(entityKey(scope, 'OrderCounts', 'entity'), ORDER_COUNTS_TTL_MS, () => this.data.getOrderCounts());
  }
}

function analysisTitle(ask: AnalysisAsk, amounts: string | null): string | null {
  switch (ask.kind) {
    case 'share_of_book':
    case 'concentration':
      return "your largest accounts by sales, with each one's share of your book";
    case 'contribution_up':
      return "accounts adding the most to your sales year on year, with each one's part in the change";
    case 'contribution_down':
      return "accounts taking the most off your sales year on year, with each one's part in the change";
    case 'level_fall':
      return amounts ? `accounts with sales ${amounts}` : null;
    default:
      return null;
  }
}

function rangeKey(req: PortfolioRequest): string {
  const r = req.range ? `${req.range.from}_${req.range.to}` : '';
  const a = req.amounts
    ? `${req.amounts.min}${req.amounts.minIncluded ? 'i' : ''}_${req.amounts.max}${req.amounts.maxIncluded ? 'i' : ''}`
    : '';
  return `${r}:${a}`;
}

function byOrderCounts(counts: readonly OrderCountRow[], held: ReadonlySet<number>, view: PortfolioView): PortfolioRow[] {
  const mine = counts.filter((c) => held.has(c.custId));
  if (view === 'one_order') {
    return mine
      .filter((c) => c.orders24 === 1)
      .sort((a, b) => (b.largestOrder ?? 0) - (a.largestOrder ?? 0))
      .map((c) => ({
        name: c.name,
        custId: c.custId,
        rank: c.largestOrder ?? 0,
        currentSales: c.largestOrder,
        previousSales: null,
        change: null,
        opportunity: null,
        accounts: null,
        lastBought: c.lastDay,
      }));
  }
  return mine
    .filter((c) => c.salesBefore > 0 && c.salesNow < c.salesBefore && c.ordersNow > c.ordersBefore)
    .sort((a, b) => b.salesBefore - b.salesNow - (a.salesBefore - a.salesNow))
    .map((c) => ({
      name: c.name,
      custId: c.custId,
      rank: c.salesBefore - c.salesNow,
      currentSales: c.salesNow,
      previousSales: c.salesBefore,
      change: null,
      opportunity: null,
      accounts: null,
      orders: c.ordersNow,
      ordersBefore: c.ordersBefore,
    }));
}
