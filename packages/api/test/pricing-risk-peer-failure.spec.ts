import { describe, it, expect } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { scopeFromToken } from '../src/auth/permission';

// the cohort-wide peer read can time out on a large distributor, and the rep must not be told the data is unreachable with the rest in hand

class PeerReadTimesOut extends MockDataProvider {
  override async getPeerItemGaps(): Promise<never> {
    throw new Error('Timeout: Request failed to complete in 20000ms');
  }
}

const customer = { custId: 1, name: 'Williams Collective', customerType: null };

describe('a pricing answer whose peer read fails', () => {
  it('still answers from the margin and model reads, marked incomplete', async () => {
    const router = new SalesToolRouter(new PeerReadTimesOut(), new CacheService());
    const risk = await router.runPricingRisk({ customer, scope: scopeFromToken('marcus') });
    expect(risk.facts.length + risk.gaps.length).toBeGreaterThan(0);
    expect(risk.peerItems).toEqual([]);
    expect(risk.partial).toBe(true);
  });

  it('is complete when the peer read works', async () => {
    const router = new SalesToolRouter(new MockDataProvider(), new CacheService());
    const risk = await router.runPricingRisk({ customer, scope: scopeFromToken('marcus') });
    expect(risk.partial).toBe(false);
  });
});
