import { monthBucketLabel, PERIOD_BUCKETS, WHISPER_CATEGORIES, windowCovers, yearCovers } from '@nudge/shared';
import type { PeriodWindow, PermissionScope, WhisperCategory } from '@nudge/shared';
import { CacheService, dataCacheKey } from '../cache/cache.service';
import type { NudgeDataProvider } from '../data/data-provider';
import { CACHE_LABEL, PORTFOLIO_MAX, PORTFOLIO_TOP_N } from './tool-limits';
import type { PortfolioRequest } from './tool-requests';

// the reads every area of the router shares, built once per router around its provider and cache
export class ToolContext {
  constructor(
    readonly data: NudgeDataProvider,
    readonly cache: CacheService,
  ) {}

  // the day their summary layer's year ends, which is their invoices' last day unless the layer was cut earlier
  async layerOn(): Promise<string | null> {
    return (await this.data.getLayerDate()) ?? (await this.data.getCoverageDate());
  }

  async layerAsOf(): Promise<string> {
    const [layer, ledger] = await Promise.all([this.data.getLayerDate(), this.data.getCoverageDate()]);
    if (!layer || layer === ledger) return this.data.getAsOf();
    return new Date(`${layer}T00:00:00Z`).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  }

  async coverage(
    window: PeriodWindow | null | undefined,
    // set only by the read built from calendar months, since the others really do cut a rolling range of days
    byMonth = false,
    from = 0,
    buckets?: number,
    days?: number | null,
  ): Promise<{ asOf: string; on: string | null; covers: string | null }> {
    const [asOf, on] = await Promise.all([this.data.getAsOf(), this.data.getCoverageDate()]);
    const months = byMonth && window ? monthBucketLabel(on, from, buckets ?? PERIOD_BUCKETS[window]) : null;
    return { asOf, on, covers: months ?? windowCovers(on, window, days) };
  }
}

export abstract class ToolArea {
  protected readonly data: NudgeDataProvider;
  protected readonly cache: CacheService;

  constructor(protected readonly ctx: ToolContext) {
    this.data = ctx.data;
    this.cache = ctx.cache;
  }
}

export function runsTo(layerOn: string | null, ledgerOn: string | null): string {
  const layer = yearCovers(layerOn, 0)?.split(' to ')[1] ?? null;
  const ledger = yearCovers(ledgerOn, 0)?.split(' to ')[1] ?? null;
  if (layer && ledger && layerOn !== ledgerOn) return `these figures run to ${layer}, behind their invoices, which run to ${ledger}`;
  return `their data runs to ${layer ?? ledger ?? 'their latest load'}`;
}

export { metricFact as fact } from '../data/metric-format';

// a spoken position is whatever the model sent back, so it is clamped before it reaches a query
export function pageStart(req: { startAt?: number | null }): number {
  const raw = Math.floor(req.startAt ?? 1);
  return Number.isFinite(raw) && raw > 1 ? raw : 1;
}

export function pageSize(req: PortfolioRequest): number {
  return Math.min(Math.max(req.topN ?? PORTFOLIO_TOP_N, 1), PORTFOLIO_MAX);
}

// a read of the whole entity's ledger, so the key carries the tenant and the entity but no rep's scope and every rep at the entity shares the entry
export function entityKey(scope: PermissionScope, tool: string, period: string): string {
  const shared: PermissionScope = { tenantId: scope.tenantId, userId: '', displayName: '', roles: [], custIds: [], allowedCategories: [] };
  return dataCacheKey({ scope: shared, tool, customerId: 0, period, dataVersion: CACHE_LABEL });
}

export function permitted(scope: PermissionScope, category: WhisperCategory | null): WhisperCategory[] {
  const allowed = WHISPER_CATEGORIES.filter((c) => scope.allowedCategories.includes(c));
  if (!category) return [...allowed];
  return allowed.includes(category) ? [category] : [];
}
