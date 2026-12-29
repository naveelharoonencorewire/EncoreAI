import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { scopeFromToken } from '../src/auth/permission';
import { priceMethodAnswer, pricingRiskAnswer } from '../src/answer/pricing-answer';

async function forUser(as: string) {
  const data = new MockDataProvider();
  const tools = new SalesToolRouter(data, new CacheService());
  const scope = scopeFromToken(as);
  const [customer] = await data.listCustomers(scope.custIds);
  return { tools, scope, customer };
}

describe('a login without the Pricing feed', () => {
  it('is told where the price is short sits in a feed it does not have', async () => {
    const { tools, scope, customer } = await forUser('priya');
    expect(scope.allowedCategories).not.toContain('Pricing');
    const risk = await tools.runPricingRisk({ customer, scope });
    expect(risk.withheld).toBe(true);
    const a = pricingRiskAnswer(risk);
    expect(a.spoken).toBe(
      `Where the price is short sits in the Pricing feed, which your login doesn't have, so I can't say where ${customer.name} is priced too low.`,
    );
    expect(a.spoken).not.toMatch(/priced below trigger/);
  });

  it('is told how prices are set sits in a feed it does not have', async () => {
    const { tools, scope, customer } = await forUser('priya');
    const mix = await tools.runPriceMethod({ customer, scope });
    expect(mix.withheld).toBe(true);
    expect(priceMethodAnswer(mix).spoken).toBe(
      `How their prices are set sits in the Pricing feed, which your login doesn't have, so I can't say how ${customer.name} is priced.`,
    );
  });

  it('leaves a login with the feed as it was', async () => {
    const { tools, scope, customer } = await forUser('dana');
    expect(scope.allowedCategories).toContain('Pricing');
    const [risk, mix] = await Promise.all([tools.runPricingRisk({ customer, scope }), tools.runPriceMethod({ customer, scope })]);
    expect(risk.withheld).toBeUndefined();
    expect(mix.withheld).toBeUndefined();
    expect(pricingRiskAnswer(risk).spoken).not.toMatch(/Pricing feed/);
    expect(priceMethodAnswer(mix).spoken).not.toMatch(/Pricing feed/);
  });
});
