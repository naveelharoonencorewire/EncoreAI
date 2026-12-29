import { PERIOD_DAYS } from '@nudge/shared';
import type { AccountMetrics } from '@nudge/shared';
import { dataCacheKey } from '../cache/cache.service';
import { buildReturnsDetailFacts } from '../data/returns-facts';
import { BUNDLE_TTL_MS, CACHE_LABEL } from './tool-limits';
import type { ReturnsRequest } from './tool-requests';
import { ToolArea } from './tool-context';

export class ReturnsTools extends ToolArea {
  async runReturns(req: ReturnsRequest): Promise<AccountMetrics> {
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetCustomerReturns',
      customerId: req.customer.custId,
      // the window decides which figures come back, so leaving it out serves a month question the year's answer
      period: `returns:${req.window ?? 'all'}:d${req.days ?? 0}:s${req.said ?? ''}`,
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.buildReturns(req));
  }

  private async buildReturns(req: ReturnsRequest): Promise<AccountMetrics> {
    const { asOf, covers } = await this.ctx.coverage(req.window, false, 0, undefined, req.days);
    const allowed = req.scope.allowedCategories.includes('Operations');
    const said = req.said ?? null;
    if (!allowed)
      return { customer: req.customer, source: 'WebOpsRtn', facts: [], asOf, covers, said, partial: false, window: req.window ?? null };

    const days = req.days ?? (req.window ? PERIOD_DAYS[req.window] : null);
    const facts = await this.data.getReturns(req.customer.custId, days);
    if (facts.length === 0) {
      return { customer: req.customer, source: 'WebOpsRtn', facts, asOf, covers, said, partial: false, window: req.window ?? null };
    }
    const detail = await this.data.getReturnsDetail(req.customer.custId, days);
    const source = detail.products.length > 0 ? 'WebOpsRtn and WebCustRtn' : 'WebOpsRtn';
    const top = detail.products[0];
    return {
      customer: req.customer,
      source,
      facts: [...facts, ...buildReturnsDetailFacts(detail)],
      namedItems: top ? [{ label: top.name, group: top.group }] : undefined,
      asOf,
      covers,
      said,
      partial: false,
      window: req.window ?? null,
    };
  }
}
