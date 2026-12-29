import { isMarginView, PERIOD_DAYS, yearCovers } from '@nudge/shared';
import type {
  BookRange,
  CustomerRef,
  GroupMovement,
  GroupPerformance,
  GroupPerformanceList,
  MetricFact,
  PermissionScope,
  ProductGroup,
  ProductGroupList,
} from '@nudge/shared';
import { dataCacheKey } from '../cache/cache.service';
import {
  accountMargins,
  GROUP_TOP_N,
  isUnassignedGroup,
  sortForView,
  toGroupPerformance,
  totalsFor,
  untypedFacts,
  withAccountShares,
  accountSalesFact,
  SHARE_FACTS_VIEW,
} from '../data/group-facts';
import { matchNamedGroup, matchPortfolioGroup } from '../data/portfolio-group';
import { BUNDLE_TTL_MS, CACHE_LABEL } from './tool-limits';
import type { GroupPerformanceRequest, ProductGroupRequest } from './tool-requests';
import { ToolArea } from './tool-context';
import type { GroupPerformanceRow } from '../data/data-provider';

// over a year the days a year before overlap the days asked, so no change against them is given, since any figure would be wrong
function withinAYear(between: BookRange, rows: GroupPerformanceRow[]): GroupPerformanceRow[] {
  if (Date.parse(between.to) - Date.parse(between.from) < 366 * 86400000) return rows;
  return rows.map((r) => ({ ...r, previousYear: null, previousCosts: null }));
}

export class GroupTools extends ToolArea {
  async entityGroupNames(): Promise<string[]> {
    return (await this.data.listEntityGroups()).map((g) => g.name);
  }

  async gapGroupNames(customer: CustomerRef, scope: PermissionScope): Promise<string[]> {
    if (!scope.allowedCategories.includes('Revenue')) return [];
    const groups = await this.data.getProductGroups(customer.custId);
    return groups
      .filter((g) => !g.buying && !isUnassignedGroup(g.name))
      .sort((a, b) => (b.target?.value ?? 0) - (a.target?.value ?? 0))
      .map((g) => g.name);
  }

  async runProductGroups(req: ProductGroupRequest): Promise<ProductGroupList> {
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetCustomerProductGroups',
      customerId: req.customer.custId,
      period: `groups:${req.filter}`,
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.buildProductGroups(req));
  }

  private async buildProductGroups(req: ProductGroupRequest): Promise<ProductGroupList> {
    const asOf = await this.data.getAsOf();
    const allowed = req.scope.allowedCategories.includes('Revenue');
    const every = allowed ? await this.data.getProductGroups(req.customer.custId) : [];
    const raw = every.filter((g) => !isUnassignedGroup(g.name));
    const untyped = every.find((g) => isUnassignedGroup(g.name) && g.buying)?.sales ?? null;
    // the counts are what the rep hears as "10 of 18", so they are taken before the filter narrows the list
    const buyingCount = raw.filter((g) => g.buying).length;

    const byTarget = (a: ProductGroup, b: ProductGroup): number =>
      (b.model?.value ?? -1) - (a.model?.value ?? -1) || (b.target?.value ?? 0) - (a.target?.value ?? 0);
    const buying = raw.filter((g) => g.buying);
    const gap = raw.filter((g) => !g.buying).sort(byTarget);
    const groups = req.filter === 'buying' ? buying : req.filter === 'gap' ? gap : [...buying, ...gap];
    const all = raw;
    return {
      customer: req.customer,
      source: 'NudgeRevenueProductCategoryTable',
      filter: req.filter,
      groups,
      buyingCount,
      potentialCount: all.length,
      untyped,
      asOf,
      partial: false,
    };
  }

  async topGroupOf(customer: CustomerRef, scope: PermissionScope): Promise<{ name: string; sales: MetricFact | null } | null> {
    return (await this.topGroupsOf(customer, scope, 1))[0] ?? null;
  }

  async topGroupsOf(customer: CustomerRef, scope: PermissionScope, n: number): Promise<{ name: string; sales: MetricFact | null }[]> {
    if (!scope.allowedCategories.includes('Revenue')) return [];
    const groups = (await this.runGroupPerformance({ customer, scope, view: 'size', topN: n })).groups.slice(0, n);
    return groups.map((g) => {
      const sales = g.facts.find((f) => f.key === 'group_sales') ?? null;
      return { name: g.name, sales: sales ? { ...sales, label: `Sales in ${g.name} in the last 12 months` } : null };
    });
  }

  async runGroupPerformance(req: GroupPerformanceRequest): Promise<GroupPerformanceList> {
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetProductGroupPerformance',
      customerId: req.customer.custId,
      period: `groupperf:${req.view}:${req.window ?? 'annual'}:${req.between ? `${req.between.from}_${req.between.to}` : ''}:${(req.groupQuery ?? '').toLowerCase()}:${req.topN ?? 0}:${req.detail ? 'detail' : ''}:${(req.leaveOut ?? []).map((g) => g.toLowerCase()).join('|')}:${req.shareOfAccount ? 'share' : ''}`,
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.buildGroupPerformance(req));
  }

  private async buildGroupPerformance(req: GroupPerformanceRequest): Promise<GroupPerformanceList> {
    const { asOf, covers } = await this.ctx.coverage(req.window);
    const allowed =
      req.scope.allowedCategories.includes('Revenue') && (!isMarginView(req.view) || req.scope.allowedCategories.includes('Pricing'));
    // their per-group table carries annual columns only, so a window, or a margin against the year before, is rebuilt from the ledger
    const marginChange = req.view === 'margin_change';
    const rows = !allowed
      ? []
      : req.between
        ? withinAYear(req.between, await this.data.getGroupPerformanceBetween(req.customer.custId, req.between.from, req.between.to))
        : req.window || marginChange
          ? await this.data.getGroupPerformanceInPeriod(req.customer.custId, req.window ? PERIOD_DAYS[req.window] : 365)
          : await this.data.getGroupPerformance(req.customer.custId);
    const factView = req.shareOfAccount && (req.view === 'size' || req.view === 'concentration') ? SHARE_FACTS_VIEW : req.view;
    const every = rows.map((r) => toGroupPerformance(r, req.scope.allowedCategories, factView, req.detail));
    // what they bought with no product type is left out of the ranking and said apart, so it is never read out as the type they buy most
    const untyped = every.filter((g) => isUnassignedGroup(g.name));
    const out = new Set((req.leaveOut ?? []).map((g) => g.toLowerCase()));
    const all = every.filter((g) => !isUnassignedGroup(g.name) && !out.has(g.name.toLowerCase()));
    const years = marginChange && !req.window ? await this.yearsCovered() : null;
    const totals = [
      ...totalsFor(
        all,
        req.view,
        untyped.reduce((s, g) => s + g.sales, 0),
      ),
      ...untypedFacts(untyped),
      ...(marginChange ? accountMargins(rows, years?.lastYear ?? null) : []),
    ];
    const named = req.groupQuery ? matchNamedGroup(all, req.groupQuery, (x, y) => y.sales - x.sales) : null;
    // the classifier echoes the question's own words into the product entity, so only a name the distributor really sells counts as a group the rep meant
    const elsewhere = req.groupQuery && !named && allowed ? matchPortfolioGroup(await this.data.listEntityGroups(), req.groupQuery) : null;
    const narrowed = Boolean(named || elsewhere);
    const sorted = narrowed ? [] : sortForView(all, req.view);
    const ranked = req.view === 'drift' ? movedEnough(sorted, all) : sorted;
    const belowFloor = sorted.filter((g) => !ranked.includes(g)).map((g) => g.name);
    const drift = req.view === 'drift' && !narrowed;
    const largestMove = drift ? largestUnderTheFloor(ranked, all) : null;
    const cap = req.view === 'margin' && !req.topN ? ranked.length : Math.min(req.topN ?? GROUP_TOP_N, GROUP_TOP_N);
    const eachWay = (rows: GroupPerformance[]): GroupPerformance[] => {
      const rose = rows.filter((g) => (g.changeValue ?? 0) > 0).slice(0, cap);
      const fell = rows.filter((g) => (g.changeValue ?? 0) < 0).slice(0, cap);
      return all.reduce((s, g) => s + (g.changeValue ?? 0), 0) < 0 ? [...fell, ...rose] : [...rose, ...fell];
    };
    const picked = narrowed ? (named ? [named] : []) : req.view === 'drift' ? eachWay(ranked) : ranked.slice(0, cap);
    const accountSales = every.reduce((s, g) => s + g.sales, 0);
    const groups = req.shareOfAccount ? withAccountShares(picked, accountSales) : picked;
    // the account total is said only where it is more than the groups add up to, with untyped purchases or groups left out
    if (req.shareOfAccount && Math.abs(accountSales - all.reduce((s, g) => s + g.sales, 0)) >= 0.5)
      totals.push(...accountSalesFact(accountSales));
    return {
      customer: req.customer,
      view: req.view,
      groups,
      groupCount: all.length,
      inView: narrowed ? groups.length : ranked.length,
      group: named?.name ?? elsewhere?.name ?? null,
      totals,
      asOf,
      covers: years?.thisYear ?? covers,
      partial: narrowed ? false : groups.length < ranked.length,
      belowFloor,
      floorShare: drift ? DRIFT_FLOOR_SAID : null,
      largestMove,
      window: req.between ? null : (req.window ?? null),
      between: req.between?.said ?? null,
      ...((req.view === 'growth' || req.view === 'decline') && !narrowed ? { movement: movementOf(all, untyped) } : {}),
    };
  }

  private async yearsCovered(): Promise<{ thisYear: string; lastYear: string } | null> {
    const on = await this.data.getCoverageDate();
    const thisYear = yearCovers(on, 0);
    const lastYear = yearCovers(on, 1);
    return thisYear && lastYear ? { thisYear, lastYear } : null;
  }
}

// a group moving by less than this share of the account's sales is noise beside the rest, as $12 is on $38,110
export const DRIFT_MIN_SHARE = 0.01;

const DRIFT_FLOOR_SAID = `${DRIFT_MIN_SHARE * 100}%`;

const salesOf = (all: readonly GroupPerformance[]): number => all.reduce((s, g) => s + Math.max(0, g.sales), 0);

export function movedEnough(ranked: readonly GroupPerformance[], all: readonly GroupPerformance[]): GroupPerformance[] {
  const floor = salesOf(all) * DRIFT_MIN_SHARE;
  const kept = ranked.filter((g) => Math.abs(g.changeValue ?? 0) >= floor);
  // every group moving by less than the floor still has a largest mover, and an empty list would read as nothing on record
  return kept.length > 0 ? kept : [...ranked];
}

function largestUnderTheFloor(
  ranked: readonly GroupPerformance[],
  all: readonly GroupPerformance[],
): { name: string; share: string } | null {
  const sales = salesOf(all);
  const size = (g: GroupPerformance): number => Math.abs(g.changeValue ?? 0);
  if (sales <= 0 || ranked.length === 0 || ranked.some((g) => size(g) >= sales * DRIFT_MIN_SHARE)) return null;
  const largest = ranked.reduce((a, b) => (size(b) > size(a) ? b : a));
  const share = (size(largest) / sales) * 100;
  // a share that rounds up to the floor would contradict the sentence it sits in
  const said = share.toFixed(1);
  return { name: largest.name, share: Number(said) >= DRIFT_MIN_SHARE * 100 ? `under ${DRIFT_FLOOR_SAID}` : `${said}%` };
}

function movementOf(groups: readonly GroupPerformance[], untyped: readonly GroupPerformance[]): GroupMovement {
  const way = (keep: (n: number) => boolean) => {
    const moved = groups.filter((g) => keep(g.changeValue ?? 0));
    return { groups: moved.length, change: moved.reduce((s, g) => s + (g.changeValue ?? 0), 0) };
  };
  return { rose: way((n) => n > 0), fell: way((n) => n < 0), untyped: untyped.reduce((s, g) => s + (g.changeValue ?? 0), 0) };
}
