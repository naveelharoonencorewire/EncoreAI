import { bookWindowCovers, bookWindowSpan, withinBounds, yearEarlier } from '@nudge/shared';
import type { BookRange, BookWindow, PermissionScope, PortfolioEntry, PortfolioResult } from '@nudge/shared';
import type { PortfolioRow, QuietRow, WindowSalesRow } from '../data/data-provider';
import { toPortfolioEntry, toRangedDeclineEntry, toWindowEntry } from '../data/portfolio-facts';
import { longDay } from '../data/reorder-point';
import { ORDER_COUNTS_TTL_MS } from './tool-limits';
import type { PortfolioRequest } from './tool-requests';
import { entityKey, pageSize, ToolArea } from './tool-context';

export class PortfolioRanges extends ToolArea {
  async rangedPortfolio(req: PortfolioRequest, asked: BookRange | null, startAt: number, asOf: string): Promise<PortfolioResult> {
    const on = await this.data.getCoverageDate();
    const range = asked ?? twelveMonths(on);
    // checked here as well as by the caller, since every list read off this path is sales
    const held = new Set(
      req.scope.allowedCategories.includes('Revenue') ? [...req.scope.custIds, ...(req.scope.unansweredCustIds ?? [])] : [],
    );
    const sales = (): Promise<WindowSalesRow[]> =>
      range
        ? this.cache.getOrSet(entityKey(req.scope, 'WindowSales', `${range.from}|${range.to}`), ORDER_COUNTS_TTL_MS, () =>
            this.data.getSalesBetween(range.from, range.to),
          )
        : Promise.resolve([]);
    const mine = (rows: WindowSalesRow[]): WindowSalesRow[] => rows.filter((r) => held.has(r.custId)).sort((a, b) => b.sales - a.sales);
    let entries: PortfolioEntry[];
    if (req.view === 'stopped') {
      const quiet = range
        ? await this.cache.getOrSet(entityKey(req.scope, 'QuietSales', `${range.from}|${range.to}`), ORDER_COUNTS_TTL_MS, () =>
            this.data.getQuietBetween(range.from, range.to),
          )
        : [];
      entries = quiet
        .filter((q) => held.has(q.custId) && q.before > 0)
        .sort((a, b) => b.before - a.before)
        .map((q) => toPortfolioEntry(quietRow(q), 'stopped'));
    } else if (req.view === 'one_order') {
      entries = mine(await sales())
        .filter((r) => r.orders === 1)
        .map((r) => toPortfolioEntry(oneOrderRow(r), 'one_order'));
    } else if (req.view === 'declines' && range) {
      // the same days a year before, so a quarter is set against the same quarter and never against the rolling year
      const prior = yearEarlier(range);
      const before = await this.cache.getOrSet(entityKey(req.scope, 'WindowSales', `${prior.from}|${prior.to}`), ORDER_COUNTS_TTL_MS, () =>
        this.data.getSalesBetween(prior.from, prior.to),
      );
      const now = new Map((await sales()).map((r) => [r.custId, r]));
      const noun = /quarter/.test(range.said) ? 'the quarter' : 'those days';
      entries = before
        .filter((b) => held.has(b.custId))
        .map((b) => ({ custId: b.custId, name: b.name, now: now.get(b.custId)?.sales ?? 0, before: b.sales }))
        .filter((r) => r.now < r.before)
        .sort((a, b) => a.now - a.before - (b.now - b.before))
        .map((r) => toRangedDeclineEntry(r, noun));
    } else {
      const bounds = req.view === 'sales_between' ? (req.amounts ?? null) : null;
      entries = mine(await sales())
        .filter((r) => (bounds ? withinBounds(r.sales, bounds) : r.sales > 0))
        .map((r) => toWindowEntry(r, range?.said ?? 'the last 12 months'))
        .map((e) => (bounds ? withCents(e) : e));
    }
    const page = entries.slice(startAt - 1, startAt - 1 + pageSize(req));
    const nextStartAt = startAt - 1 + page.length < entries.length ? startAt + page.length : null;
    const dataEnds = on ? `, and their data runs to ${longDay(on)}` : '';
    return {
      view: req.view,
      span: asked || req.view !== 'stopped' ? (range?.said ?? null) : null,
      amounts: req.amounts?.said ?? null,
      matched: entries.length,
      covers: range
        ? `${asked ? 'the days asked are' : 'the last 12 months are'} ${range.said}${req.view === 'declines' ? `, against ${yearEarlier(range).said}` : ''}${dataEnds}`
        : null,
      group: null,
      without: null,
      assigned: req.scope.assignedCount ?? null,
      entries: page,
      startAt,
      nextStartAt,
      accountsConsidered: held.size,
      accountsWithoutData: 0,
      asOf,
      partial: nextStartAt !== null || startAt > 1,
    };
  }

  async windowRanking(scope: PermissionScope, w: BookWindow): Promise<WindowRanking | null> {
    const on = await this.data.getCoverageDate();
    const span = bookWindowSpan(w, on);
    if (!on || !span) return null;
    const all = await this.cache.getOrSet(entityKey(scope, 'WindowSales', `${span.from}|${span.to}`), ORDER_COUNTS_TTL_MS, () =>
      this.data.getSalesBetween(span.from, span.to),
    );
    const held = new Set([...scope.custIds, ...(scope.unansweredCustIds ?? [])]);
    const rows = all.filter((r) => held.has(r.custId) && r.sales > 0).sort((a, b) => b.sales - a.sales);
    return { rows, held: held.size, covers: bookWindowCovers(w, span, on) };
  }
}

export interface WindowRanking {
  rows: WindowSalesRow[];
  held: number;
  covers: string;
}

export function windowedPortfolio(
  req: PortfolioRequest,
  w: BookWindow,
  ranked: WindowRanking,
  startAt: number,
  asOf: string,
): PortfolioResult {
  const page = ranked.rows.slice(startAt - 1, startAt - 1 + pageSize(req));
  const nextStartAt = startAt - 1 + page.length < ranked.rows.length ? startAt + page.length : null;
  return {
    view: 'largest',
    window: w.label,
    matched: ranked.rows.length,
    covers: ranked.covers,
    group: null,
    without: null,
    assigned: req.scope.assignedCount ?? null,
    entries: page.map((r) => toWindowEntry(r, w.label)),
    startAt,
    nextStartAt,
    accountsConsidered: ranked.held,
    accountsWithoutData: 0,
    asOf,
    partial: nextStartAt !== null || startAt > 1,
  };
}

// the 365 days to where their data ends, as Data Whispers counts a year, since a calendar year back runs a day long across a 29 February
export function twelveMonths(on: string | null): BookRange | null {
  if (!on) return null;
  const end = new Date(`${on}T00:00:00Z`);
  if (Number.isNaN(end.getTime())) return null;
  const from = new Date(end.getTime() - 364 * 86_400_000).toISOString().slice(0, 10);
  return { from, to: on, said: `${longDay(from)} to ${longDay(on)}` };
}

// a whole-dollar figure can sit on the wrong side of the band it was picked by, so the cents are kept
function withCents(e: PortfolioEntry): PortfolioEntry {
  return {
    ...e,
    facts: e.facts.map((f) => {
      if (f.key !== 'window_sales' || f.value === null) return f;
      const exact = e.rank;
      const shown = Math.abs(exact).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return { ...f, value: Number(exact.toFixed(2)), display: exact < 0 ? `-$${shown}` : `$${shown}` };
    }),
  };
}

function quietRow(q: QuietRow): PortfolioRow {
  return {
    name: q.name,
    custId: q.custId,
    rank: q.before,
    currentSales: q.inSpan,
    previousSales: q.before,
    change: null,
    opportunity: null,
    accounts: null,
    lastBought: q.lastDay,
  };
}

function oneOrderRow(r: WindowSalesRow): PortfolioRow {
  return {
    name: r.name,
    custId: r.custId,
    rank: r.sales,
    currentSales: r.sales,
    previousSales: null,
    change: null,
    opportunity: null,
    accounts: null,
    lastBought: r.lastDay ?? null,
  };
}
