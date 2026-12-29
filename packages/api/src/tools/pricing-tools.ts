import { Logger } from '@nestjs/common';
import { PERIOD_DAYS } from '@nudge/shared';
import type { PriceMethodMix, PricingRisk } from '@nudge/shared';
import { dataCacheKey } from '../cache/cache.service';
import { buildPriceMethodFacts } from '../data/price-method-facts';
import { buildMarginRiskFacts, buildModelGaps, buildPeerItems, buildUnagreedItems, MODEL_GAP_TOP_N } from '../data/pricing-risk-facts';
import { BUNDLE_TTL_MS, CACHE_LABEL } from './tool-limits';
import type { MetricRequest } from './tool-requests';
import { ToolArea } from './tool-context';

export class PricingTools extends ToolArea {
  private readonly logger = new Logger('whispers');

  async runPriceMethod(req: MetricRequest): Promise<PriceMethodMix> {
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetPriceMethodMix',
      customerId: req.customer.custId,
      period: `pricemethod:${req.window ?? 'annual'}`,
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.buildPriceMethod(req));
  }

  private async buildPriceMethod(req: MetricRequest): Promise<PriceMethodMix> {
    const { asOf, covers } = await this.ctx.coverage(req.window);
    const allowed = req.scope.allowedCategories.includes('Pricing');
    // the split rebuilt from the price method the ledger carries per line, which reconciles with their annual table to the penny
    const [row, unagreed] = await Promise.all([
      !allowed
        ? Promise.resolve(null)
        : req.window
          ? this.data.getPriceMethodInPeriod(req.customer.custId, PERIOD_DAYS[req.window])
          : this.data.getPriceMethodMix(req.customer.custId),
      allowed ? this.data.getUnagreedItems(req.customer.custId, MODEL_GAP_TOP_N) : Promise.resolve([]),
    ]);
    const facts = row ? buildPriceMethodFacts(row) : [];
    return {
      customer: req.customer,
      facts,
      candidates: buildUnagreedItems(unagreed),
      asOf,
      covers,
      partial: false,
      window: req.window ?? null,
      ...(allowed ? {} : { withheld: true }),
    };
  }

  async runPricingRisk(req: MetricRequest): Promise<PricingRisk> {
    const key = dataCacheKey({
      scope: req.scope,
      tool: 'GetPricingRisk',
      customerId: req.customer.custId,
      period: 'pricing-risk',
      dataVersion: CACHE_LABEL,
    });
    return this.cache.getOrSet(key, BUNDLE_TTL_MS, () => this.buildPricingRisk(req));
  }

  private async buildPricingRisk(req: MetricRequest): Promise<PricingRisk> {
    const asOf = await this.data.getAsOf();
    const allowed = req.scope.allowedCategories.includes('Pricing');
    if (!allowed) return { customer: req.customer, facts: [], gaps: [], peerItems: [], asOf, partial: false, withheld: true };
    const [risk, gapRows, peerRead] = await Promise.all([
      this.data.getMarginRisk(req.customer.custId),
      this.data.getModelGaps(req.customer.custId, MODEL_GAP_TOP_N * 2),
      // the peer items are the one cohort-wide read here, so their failure must not turn the answer into "I can't reach the data" with the other two reads in hand
      this.data.getPeerItemGaps(req.customer.custId, MODEL_GAP_TOP_N).then(
        (rows) => ({ rows, failed: false }),
        (e: unknown) => {
          this.logger.warn(
            `peer items unavailable for cust_id ${req.customer.custId}, answering without them: ${(e as Error)?.message ?? String(e)}`,
          );
          return { rows: [], failed: true };
        },
      ),
    ]);
    return {
      customer: req.customer,
      facts: risk ? buildMarginRiskFacts(risk) : [],
      gaps: buildModelGaps(gapRows),
      peerItems: buildPeerItems(peerRead.rows),
      asOf,
      partial: peerRead.failed,
    };
  }
}
