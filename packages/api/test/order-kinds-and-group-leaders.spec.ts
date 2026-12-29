import { describe, it, expect } from 'vitest';
import { orderKindsAsked } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { accountsInGroup, asksOrderCountOrSize, asksHowManyOfTheirType } from '../src/pipeline/words';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

describe('the kinds of order named in the words', () => {
  it('reads each kind the order figures count apart', () => {
    expect(orderKindsAsked('How many orders do Whitten Solutions have that sold for a loss?')).toEqual(['negative_margin']);
    expect(orderKindsAsked('How many low margin orders do they have? How much is that of their total orders?')).toEqual(['low_margin']);
    expect(orderKindsAsked('How many low gross profit orders did they place?')).toEqual(['low_profit']);
    expect(orderKindsAsked('How many small orders? How many single line item orders?')).toEqual(['small', 'single_item']);
    expect(orderKindsAsked('How many orders has Whitten Solutions placed?')).toEqual([]);
  });

  it('answers a kind with its count, its sales and its share of all orders, and nothing else', async () => {
    const data = new MockDataProvider();
    const tools = router(data);
    const scope = scopeFromToken('dana');
    const customer = (await new EntityResolutionService(data, new CacheService()).resolve('Williams Collective', scope)) as {
      customer: Parameters<SalesToolRouter['runRevenue']>[0]['customer'];
    };
    const r = await tools.runRevenue({ customer: customer.customer, focus: 'orders', scope, orderKinds: ['low_margin'] });
    const keys = r.facts.map((f) => f.key);
    expect(keys[0]).toBe('total_orders');
    expect(keys).toContain('low_margin_orders');
    expect(keys).toContain('low_margin_order_share');
    expect(keys).not.toContain('large_orders');
    expect(keys).not.toContain('single_item_orders');
    const total = r.facts.find((f) => f.key === 'total_orders')?.value ?? 0;
    const low = r.facts.find((f) => f.key === 'low_margin_orders')?.value ?? 0;
    expect(r.facts.find((f) => f.key === 'low_margin_order_share')?.display).toBe(`${((low / total) * 100).toFixed(1)}%`);
  });
});

describe('order counts asked beside the cost of handling them', () => {
  it('reads counts and sizes of orders as the order figures', () => {
    expect(asksOrderCountOrSize("How many orders has Whitten Solutions places? What's the average order size?")).toBe(true);
    expect(asksOrderCountOrSize('What is the net profit for Whitten Solutions?')).toBe(false);
  });
});

describe('the accounts in a product group', () => {
  it('reads the group named after the accounts', () => {
    expect(accountsInGroup('Who are my largest customers in Plumbing Supplies? How many customers?')).toBe('Plumbing Supplies');
    expect(accountsInGroup('Who are my top 10 accounts for Lighting and how have they done?')).toBe('Lighting');
    expect(accountsInGroup('Who are my largest customers?')).toBeNull();
  });

  it('lists the leaders of the group and its most popular items under them when the items are asked for', async () => {
    const r = await pipeline().run(
      'g1',
      scopeFromToken('dana'),
      'Who are my largest customers in Lighting? What are the most popular items?',
      'c1',
    );
    expect(r.tool).toBe('GetPortfolio');
    const w = r.answer?.written ?? '';
    expect(w).toContain('your largest accounts in Lighting');
    expect(w).toContain('the most popular items in Lighting');
    expect(w).not.toContain('You also asked about how your accounts compare');
    // both read the last year, which the sales figures under them did not say
    expect(w).toContain('your largest accounts in Lighting, over the last year');
    expect(w).toContain('the most popular items in Lighting, over the last year');
    // the count of accounts buying the group is said once, not under each heading
    expect(w.match(/of your accounts buy Lighting/g) ?? []).toHaveLength(1);
    // the items are checked against their own read, not the leaders'
    expect(r.spans.find((s) => s.stage === 'validate')?.status).toBe('ok');
  });
});

describe('how many accounts share a type', () => {
  it('reads the count asked beside a question about one account', () => {
    expect(asksHowManyOfTheirType('What type of customer is Whitten Solutions? How many customers of that type do I have?')).toBe(true);
    expect(asksHowManyOfTheirType('How many customers like them do I have?')).toBe(true);
    expect(asksHowManyOfTheirType('How many orders have they placed?')).toBe(false);
  });
});
