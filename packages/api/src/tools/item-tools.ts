import { Logger } from '@nestjs/common';
import { daysPhrase, PERIOD_DAYS, PERIOD_LABEL } from '@nudge/shared';
import type { AccountItemList, BookRange, ItemSort, PeriodWindow } from '@nudge/shared';
import { dataCacheKey } from '../cache/cache.service';
import type { ReorderPointRow } from '../data/data-provider';
import { ITEM_SORT_FACT, leadWith, stripItemMargin } from '../data/item-facts';
import { longDay, REORDER_QUIET_DAYS } from '../data/reorder-point';
import { BUNDLE_TTL_MS, CACHE_LABEL, ITEM_TOP_N } from './tool-limits';
import type { ItemRequest, MetricRequest } from './tool-requests';
import { fact, ToolArea } from './tool-context';

// their reorder point items not already on the six month list, since asking what stopped recently would otherwise find nothing that stopped inside six months
export function recentlyQuiet(rows: readonly ReorderPointRow[], listed: ReadonlySet<string>): AccountItemList['also'] {
  const unlisted = rows.filter((r) => !listed.has(r.code));
  const kept = unlisted.slice(0, ITEM_TOP_N);
  if (kept.length === 0) return null;
  return {
    partial: unlisted.length > kept.length,
    title: `items they ordered often in the two years to ${longDay(kept[0].anchor)} and have not ordered for ${REORDER_QUIET_DAYS} days or more`,
    items: kept.map((r) => ({
      code: r.code,
      label: r.group ? `${r.group} (${r.code})` : r.code,
      facts: [
        ...(r.sales === null ? [] : [fact('item_two_year_sales', 'Sales in those two years', 'money', r.sales)]),
        fact('item_two_year_orders', 'Orders in those two years', 'count', r.orders),
        { key: 'item_last_bought', label: 'Last bought', value: null, display: r.lastBought },
      ],
    })),
  };
}

// the lapsed read sums the year before the last six months and finds nothing after, both cut back from the ledger's last invoice day
export function lapsedSpan(anchor: string | null): { from: string; to: string } | null {
  if (!anchor) return null;
  const end = new Date(`${anchor}T00:00:00Z`);
  if (Number.isNaN(end.getTime())) return null;
  const day = (back: number): string => {
    const d = new Date(end);
    d.setUTCDate(d.getUTCDate() - back);
    return d.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  };
  return { from: day(544), to: day(181) };
}

const ITEM_SORT_LABEL: Record<ItemSort, string> = { sales: 'sales', units: 'units', orders: 'order count' };

export class ItemTools extends ToolArea {
  private readonly logger = new Logger('whispers');

  async runItems(req: ItemRequest): Promise<AccountItemList> {
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetCustomerItems',
      customerId: req.customer.custId,
      // view and window decide which branch runs, so leaving them out serves one item question another's answer
      period: `items:${req.sort}:${req.view ?? 'top'}:${req.window ?? 'annual'}:${req.between ? `${req.between.from}_${req.between.to}` : 'all'}:${req.group ? req.group.names.join('|') : 'every group'}`,
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.buildItems(req));
  }

  private async buildItems(req: ItemRequest): Promise<AccountItemList> {
    const asOf = await this.data.getAsOf();
    const hasRevenue = req.scope.allowedCategories.includes('Revenue');
    if (!hasRevenue) {
      return {
        customer: req.customer,
        source: 'NudgeRevenueItemTable',
        sort: req.sort,
        title: `top items by ${ITEM_SORT_LABEL[req.sort]}`,
        items: [],
        asOf,
        partial: false,
      };
    }
    // lapsed is defined on its own six months, so a window has nothing to narrow there
    if (req.view === 'lapsed') return this.buildLapsedItems(req, asOf);
    if (req.between) return this.buildItemsBetween(req, req.between, asOf);
    // the window is read before the smallest view, or "smallest last month" comes back as the year's smallest
    if (req.window) return this.buildPeriodItems(req, req.window, asOf);
    if (req.view === 'smallest') return this.buildSmallestItems(req, asOf);

    // one past the cap, since nothing counts an account's items and a list cut in silence reads as the whole answer
    const group = req.group ?? null;
    const raw = await this.data.getItems(req.customer.custId, ITEM_TOP_N + 1, req.sort, group?.names ?? null);
    const hasPricing = req.scope.allowedCategories.includes('Pricing');
    const led = raw.slice(0, ITEM_TOP_N).map((it) => leadWith(it, ITEM_SORT_FACT[req.sort]));
    const items = hasPricing ? led : led.map(stripItemMargin);
    return {
      customer: req.customer,
      source: 'NudgeRevenueItemTable',
      sort: req.sort,
      title: group ? `top ${group.said} items by ${ITEM_SORT_LABEL[req.sort]}` : `top items by ${ITEM_SORT_LABEL[req.sort]}`,
      items,
      asOf,
      partial: raw.length > ITEM_TOP_N,
    };
  }

  private async buildSmallestItems(req: ItemRequest, asOf: string): Promise<AccountItemList> {
    const raw = await this.data.getSmallestItems(req.customer.custId, ITEM_TOP_N + 1, req.sort);
    const hasPricing = req.scope.allowedCategories.includes('Pricing');
    const led = raw.slice(0, ITEM_TOP_N).map((it) => leadWith(it, ITEM_SORT_FACT[req.sort]));
    return {
      customer: req.customer,
      source: 'NudgeRevenueItemTable',
      sort: req.sort,
      title: `smallest items by ${ITEM_SORT_LABEL[req.sort]}`,
      items: hasPricing ? led : led.map(stripItemMargin),
      asOf,
      partial: raw.length > ITEM_TOP_N,
    };
  }

  private async buildItemsBetween(req: ItemRequest, between: BookRange, asOf: string): Promise<AccountItemList> {
    const rows = await this.data.getItemsBetween(req.customer.custId, between.from, between.to, ITEM_TOP_N + 1);
    const items = rows.slice(0, ITEM_TOP_N).map((r) => ({
      code: r.code,
      label: r.group ? `${r.group} (${r.code})` : r.code,
      facts: [
        ...(r.sales === null ? [] : [fact('item_sales', 'Sales', 'money', r.sales)]),
        ...(r.units === null ? [] : [fact('item_units', 'Units', 'count', r.units)]),
        ...(r.orders === null ? [] : [fact('item_orders', 'Orders', 'count', r.orders)]),
      ],
    }));
    return {
      customer: req.customer,
      source: 'MainSlsHist',
      sort: 'sales',
      title: `what they bought ${daysPhrase(between.said)}`,
      items,
      asOf,
      partial: rows.length > ITEM_TOP_N,
      between: between.said,
    };
  }

  // the annual rollup carries no monthly columns
  private async buildPeriodItems(req: ItemRequest, window: PeriodWindow, asOf: string): Promise<AccountItemList> {
    const direction = req.view === 'smallest' ? 'smallest' : 'top';
    const rows = await this.data.getItemsInPeriod(req.customer.custId, PERIOD_DAYS[window], ITEM_TOP_N + 1, req.sort, direction);
    const items = rows.slice(0, ITEM_TOP_N).map((r) =>
      leadWith(
        {
          code: r.code,
          label: r.group ? `${r.group} (${r.code})` : r.code,
          facts: [
            ...(r.sales === null ? [] : [fact('item_sales', 'Sales', 'money', r.sales)]),
            ...(r.units === null ? [] : [fact('item_units', 'Units', 'count', r.units)]),
            ...(r.orders === null ? [] : [fact('item_orders', 'Orders', 'count', r.orders)]),
          ],
        },
        ITEM_SORT_FACT[req.sort],
      ),
    );
    return {
      customer: req.customer,
      source: 'MainSlsHist',
      sort: req.sort,
      title: `${direction} items by ${ITEM_SORT_LABEL[req.sort]} in ${PERIOD_LABEL[window]}`,
      items,
      asOf,
      partial: rows.length > ITEM_TOP_N,
    };
  }

  private async buildLapsedItems(req: ItemRequest, asOf: string): Promise<AccountItemList> {
    const [rows, flagged] = await Promise.all([
      this.data.getLapsedItems(req.customer.custId, ITEM_TOP_N + 1, req.group?.names ?? null),
      this.data.getReorderPointItems(req.customer.custId).catch((e: unknown) => {
        this.logger.warn(`reorder point read failed for ${req.customer.name}: ${e instanceof Error ? e.message : String(e)}`);
        return [] as ReorderPointRow[];
      }),
    ]);
    const span = lapsedSpan(rows[0]?.anchor ?? null);
    // the often ordered part keeps to the group asked about, or a lighting question lists cable beside it
    const inGroup = req.group ? new Set(req.group.names) : null;
    const quiet = inGroup ? flagged.filter((r) => r.group !== null && inGroup.has(r.group)) : flagged;
    const items = rows.slice(0, ITEM_TOP_N).map((r) => ({
      code: r.code,
      label: r.group ? `${r.group} (${r.code})` : r.code,
      facts: [
        ...(r.wasWorth === null ? [] : [fact('item_was_worth', span ? 'Sales in that period' : 'Was worth', 'money', r.wasWorth)]),
        ...(r.lastBought === null ? [] : [{ key: 'item_last_bought', label: 'Last bought', value: null, display: r.lastBought }]),
      ],
    }));
    return {
      customer: req.customer,
      source: 'MainSlsHist',
      sort: req.sort,
      title: `${req.group ? `${req.group.said} ` : ''}${
        span
          ? `items they bought from ${span.from} to ${span.to} and have not bought since`
          : 'items they used to buy and have not bought in the last six months'
      }`,
      items,
      asOf,
      partial: rows.length > ITEM_TOP_N,
      also: recentlyQuiet(quiet, new Set(items.map((it) => it.code))),
    };
  }

  // the 13-a-year floor is their engine's and not Nudge's
  async runFrequentItems(req: MetricRequest): Promise<AccountItemList> {
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetFrequentItems',
      customerId: req.customer.custId,
      period: 'frequent',
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.buildFrequentItems(req));
  }

  private async buildFrequentItems(req: MetricRequest): Promise<AccountItemList> {
    const asOf = await this.data.getAsOf();
    const allowed = req.scope.allowedCategories.includes('Operations');
    const rows = allowed ? await this.data.getFrequentItems(req.customer.custId, ITEM_TOP_N + 1) : [];
    const items = rows.slice(0, ITEM_TOP_N).map((r) => ({
      code: r.code,
      label: r.group ? `${r.group} (${r.code})` : r.code,
      facts: [
        ...(r.orders === null ? [] : [fact('item_orders', 'Orders a year', 'count', r.orders)]),
        ...(r.sales === null ? [] : [fact('item_sales', 'Sales', 'money', r.sales)]),
      ],
    }));
    return {
      customer: req.customer,
      source: 'WebCustFreq',
      title: 'items they order at least 13 times a year',
      items,
      asOf,
      partial: rows.length > ITEM_TOP_N,
    };
  }
}
