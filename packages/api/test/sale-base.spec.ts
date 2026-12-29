import { describe, it, expect } from 'vitest';
import { scopeFromToken } from '../src/auth/permission';
import { buildAllRevenueFacts, usableBenchmark } from '../src/data/revenue-facts';
import type { RevenueRaw } from '../src/data/revenue-facts';
import { pipeline, router } from './support/pipeline';

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' };
const longTail = { custId: 184, name: 'Bramley Fabrication', customerType: 'Manufacturing' };

// only the velocity fields matter here, the rest are absent so a stray fact would show up as an unexpected key
function velocityOnly(items: Partial<RevenueRaw['velocityItems']>, sales: Partial<RevenueRaw['velocitySales']>): RevenueRaw {
  const empty = { monthlyA: null, bimonthlyB: null, quarterlyC: null, semiAnnualD: null, annualN: null };
  return {
    currentAnnualSales: null,
    previousAnnualSales: null,
    activeQuarters: null,
    totalOrders: null,
    averageOrderValue: null,
    normalOrders: null,
    largeOrders: null,
    largeOrderSales: null,
    smallOrders: null,
    smallOrderSales: null,
    singleItemOrders: null,
    singleItemOrderSales: null,
    negativeMarginOrders: null,
    negativeMarginOrderSales: null,
    lowMarginOrders: null,
    lowMarginOrderSales: null,
    lowProfitOrders: null,
    lowProfitOrderSales: null,
    grossProfit: null,
    grossMarginRate: null,
    previousGrossProfit: null,
    previousGrossMarginRate: null,
    productGroupsPurchased: null,
    potentialProductGroups: null,
    numItemsPurchased: null,
    salesFromStock: null,
    salesDropShipped: null,
    velocityItems: { ...empty, ...items },
    velocitySales: { ...empty, ...sales },
  };
}

describe('the sale base split follows their own briefing arithmetic', () => {
  it('counts an item as consistently bought when it clears the bimonthly band', () => {
    // matches briefing channel 704, where monthly plus bimonthly equals the count it calls frequent
    const facts = buildAllRevenueFacts(
      velocityOnly({ monthlyA: 682, bimonthlyB: 124, quarterlyC: 240, semiAnnualD: 685, annualN: 724 }, {}),
    );
    const by = (k: string) => facts.find((f) => f.key === k)?.value;
    expect(by('items_bought_consistently')).toBe(806);
    expect(by('items_bought_occasionally')).toBe(1649);
  });

  // their velocity bands sum to the distinct items and the sales of the last two years, so the labels carry the span beside one year's sales
  it('says the bands cover two years', () => {
    const facts = buildAllRevenueFacts(
      velocityOnly(
        { monthlyA: 1, bimonthlyB: 1, quarterlyC: 1, semiAnnualD: 1, annualN: 1 },
        { monthlyA: 1, bimonthlyB: 1, quarterlyC: 1 },
      ),
    );
    for (const key of ['items_bought_consistently', 'items_bought_occasionally', 'consistent_share_of_sales'])
      expect(facts.find((f) => f.key === key)?.label).toContain('over the last two years');
  });

  it('works the share out of the sales bands rather than the item counts', () => {
    const facts = buildAllRevenueFacts(velocityOnly({}, { monthlyA: 75, bimonthlyB: 15, quarterlyC: 5, semiAnnualD: 3, annualN: 2 }));
    // a rate fact carries the percentage a rep hears, not the fraction the column holds
    expect(facts.find((f) => f.key === 'consistent_share_of_sales')?.value).toBeCloseTo(90, 6);
  });

  it('drops the share rather than dividing by zero when an account has no sales in any band', () => {
    const facts = buildAllRevenueFacts(velocityOnly({}, { monthlyA: 0, bimonthlyB: 0, quarterlyC: 0, semiAnnualD: 0, annualN: 0 }));
    expect(facts.map((f) => f.key)).not.toContain('consistent_share_of_sales');
  });

  it('says nothing about the split when the bands are absent', () => {
    const keys = buildAllRevenueFacts(velocityOnly({}, {})).map((f) => f.key);
    expect(keys).not.toContain('items_bought_consistently');
    expect(keys).not.toContain('items_bought_occasionally');
  });
});

describe('a peer benchmark of one account is not a benchmark', () => {
  it('refuses a cohort whose strong figure is not above its average', () => {
    // an account can carry an average equal to its own item count and a strong figure of zero, which would read as a real comparison
    expect(usableBenchmark(321, 0)).toBe(false);
    expect(usableBenchmark(179, 993)).toBe(true);
    expect(usableBenchmark(0, 5)).toBe(false);
    expect(usableBenchmark(null, 5)).toBe(false);
  });
});

describe('the sale base slice', () => {
  it('carries the shape of the buying and not just a count of items', async () => {
    const summary = await router().runRevenue({ customer: williams, scope: scopeFromToken('dana'), focus: 'sale_base' });
    const keys = summary.facts.map((f) => f.key);
    expect(keys).toContain('items_bought_consistently');
    expect(keys).toContain('items_bought_occasionally');
    expect(keys).toContain('consistent_share_of_sales');
    expect(keys).toContain('active_quarters');
    // the item count comes from one table or the other and never twice, the same rule the breadth slice follows
    expect(keys.filter((k) => k === 'num_items_purchased' || k === 'distinct_items_bought')).toHaveLength(1);
  });

  it('separates a steady account from a long tail one', async () => {
    const r = router();
    const scope = scopeFromToken('dana');
    const steady = await r.runRevenue({ customer: williams, scope, focus: 'sale_base' });
    const tail = await r.runRevenue({ customer: longTail, scope, focus: 'sale_base' });
    const share = (s: typeof steady) => s.facts.find((f) => f.key === 'consistent_share_of_sales')?.value ?? 0;
    expect(share(steady)).toBeGreaterThan(share(tail));
  });

  it('answers the prompt end to end rather than returning ranked opportunities', async () => {
    const r = await pipeline().run('sb1', scopeFromToken('dana'), 'what does the sale base of Williams Collective look like', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetRevenueSummary');
    expect(r.answer?.factualClaims.length ?? 0).toBeGreaterThan(0);
  });
});
