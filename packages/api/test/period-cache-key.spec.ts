import { describe, it, expect } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { scopeFromToken } from '../src/auth/permission';
import type { PeriodRequest } from '../src/tools/sales-tools';

// a key that leaves out a field changing the answer serves one question another question's words

const customer = { custId: 1, name: 'Williams Collective', customerType: 'Government' };
const base = (): PeriodRequest => ({ customer, scope: scopeFromToken('marcus'), window: 'last_month', byGroup: false });

// one router, so the two reads share a cache and a key that cannot tell them apart will show up as an identical answer
async function twice(a: Partial<PeriodRequest>, b: Partial<PeriodRequest>): Promise<[string, string]> {
  const router = new SalesToolRouter(new MockDataProvider(), new CacheService());
  const first = await router.runPeriod({ ...base(), ...a });
  const second = await router.runPeriod({ ...base(), ...b });
  return [JSON.stringify(first), JSON.stringify(second)];
}

describe('the period cache key tells apart every question that has a different answer', () => {
  it('separates a span from the plain window it rides on', async () => {
    const [a, b] = await twice({}, { span: { from: 0, count: 1 }, spanKind: 'named' });
    expect(a).not.toBe(b);
  });

  it('separates one named month from another', async () => {
    const [a, b] = await twice({ span: { from: 1, count: 1 }, spanKind: 'named' }, { span: { from: 2, count: 1 }, spanKind: 'named' });
    expect(a).not.toBe(b);
  });

  it('separates spans of the same start but different lengths', async () => {
    const [a, b] = await twice({ span: { from: 0, count: 2 }, spanKind: 'named' }, { span: { from: 0, count: 3 }, spanKind: 'named' });
    expect(a).not.toBe(b);
  });

  it('separates year to date from a span of the same shape', async () => {
    const [a, b] = await twice(
      { span: { from: 0, count: 6 }, spanKind: 'named' },
      { span: { from: 0, count: 6 }, spanKind: 'year_to_date' },
    );
    expect(a).not.toBe(b);
  });

  it('separates a question about one group from one about the account', async () => {
    const [a, b] = await twice({}, { groupQuery: 'lighting' });
    expect(a).not.toBe(b);
  });

  it('separates one group from another', async () => {
    const [a, b] = await twice({ groupQuery: 'lighting' }, { groupQuery: 'plumbing' });
    expect(a).not.toBe(b);
  });

  // asking about last week must not cache a caveat that then appears on a plain last month answer
  it('separates a question needing the monthly grain caveat from one that does not', async () => {
    const [a, b] = await twice({}, { finerThanAMonth: 'last week' });
    expect(a).not.toBe(b);
    expect(a).not.toContain('last week');
    expect(b).toContain('last week');
  });

  it('separates one sub month wording from another', async () => {
    const [a, b] = await twice({ finerThanAMonth: 'last week' }, { finerThanAMonth: 'yesterday' });
    expect(a).toContain('last week');
    expect(b).toContain('yesterday');
  });

  it('separates a margin question from a sales one', async () => {
    const [a, b] = await twice({}, { wantsMargin: true });
    expect(a).not.toBe(b);
  });

  // the same question twice is what the cache is for, so it still has to come back identical
  it('still serves the same question from cache', async () => {
    const [a, b] = await twice({ span: { from: 1, count: 1 }, spanKind: 'named' }, { span: { from: 1, count: 1 }, spanKind: 'named' });
    expect(a).toBe(b);
  });
});
