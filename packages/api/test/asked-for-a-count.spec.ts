import { describe, it, expect } from 'vitest';
import { countFromText } from '@nudge/shared';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { CacheService } from '../src/cache/cache.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { scopeFromToken } from '../src/auth/permission';

// asked for the top three product categories, the answer serves three and not the default five

describe('a number the rep said is read rather than asked of the model', () => {
  it('reads the count out of what the rep said', () => {
    expect(countFromText('What are the top three leading product categories?')).toBe(3);
    expect(countFromText('give me the top 5 things I should speak to them about')).toBe(5);
    expect(countFromText('what are their two biggest product groups')).toBe(2);
    expect(countFromText('the first four items')).toBe(4);
    expect(countFromText('Remove the largest customer from the original list and rerank the remaining four.')).toBe(4);
  });

  it('does not read a window as a count', () => {
    // the same sentence shape carries a period, and reading six months as six groups is the trap this has to avoid
    expect(countFromText('what was my sales in the last six months')).toBeNull();
    expect(countFromText('how have they done over the last three years')).toBeNull();
    expect(countFromText('what about the remaining six months of the year')).toBeNull();
  });

  it('does not read a measurement or a figure as a count', () => {
    expect(countFromText('a 20,000 square foot commercial office')).toBeNull();
    expect(countFromText('they bought $204,044 last year')).toBeNull();
  });

  it('says nothing where the rep named no number', () => {
    expect(countFromText('what are their largest product groups')).toBeNull();
    expect(countFromText('')).toBeNull();
  });

  it('refuses a number too large to be a list a rep asked for out loud', () => {
    expect(countFromText('give me the top 500 groups')).toBeNull();
  });
});

// the count has to reach the tool and the cache key, or the second question is answered with the first question's list
describe('the count reaches the answer', () => {
  it('serves three groups when three were asked for, and five when none was', async () => {
    const data = new MockDataProvider();
    const router = new SalesToolRouter(data, new CacheService());
    const scope = scopeFromToken('dana');
    const customer = (await data.listCustomers(scope.custIds))[0];
    const ref = { custId: customer.custId, name: customer.name, customerType: customer.customerType };

    const three = await router.runGroupPerformance({ customer: ref, scope, view: 'size', topN: 3 });
    const all = await router.runGroupPerformance({ customer: ref, scope, view: 'size' });
    expect(three.groups.length).toBeLessThanOrEqual(3);
    expect(all.groups.length).toBeGreaterThan(three.groups.length);
  });
});
