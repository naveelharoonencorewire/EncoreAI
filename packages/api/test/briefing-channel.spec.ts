import { describe, it, expect } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// their engine writes a narrative briefing of its own, and the briefing was reading the ranking table instead

const scope = scopeFromToken('dana');
const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };

const brief = (): ReturnType<SalesToolRouter['run']> =>
  router().run({ tool: 'GetCustomerBriefing', customer: williams, category: null, scope });

describe('a briefing comes from their own briefing rows', () => {
  it('reads the briefing channel rather than the ranked set', async () => {
    const b = await brief();
    expect(b.whispers.length).toBeGreaterThan(0);
    for (const w of b.whispers) expect(w.category, w.text).toBe('Briefing');
  });

  // a briefing is served whole, since a paging line such as "Showing 1 to 3 of 4" does not belong on one
  it('serves every briefing row rather than a page of them', async () => {
    const b = await brief();
    const held = await new MockDataProvider().getWhispers(williams.custId, ['Briefing']);
    expect(b.whispers).toHaveLength(held.length);
    expect(b.total).toBe(held.length);
    expect(b.nextStartAt ?? null).toBeNull();
  });

  it('still names the account before it says anything about it', async () => {
    const b = await brief();
    expect(b.identity?.customerType).toBe('Government');
    expect(b.identity?.topGroups.length).toBeGreaterThan(0);
  });

  // an entity whose engine has not written the briefing rows must still get a briefing, and never nothing
  it('falls back to the ranked set when there are no briefing rows', async () => {
    const data = new MockDataProvider();
    data.getWhispers = async () => [];
    const b = await router(data).run({
      tool: 'GetCustomerBriefing',
      customer: williams,
      category: null,
      scope,
    });
    expect(b.whispers.length).toBeGreaterThan(0);
  });
});
