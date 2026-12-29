import { describe, it, expect } from 'vitest';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// asked for one group's opportunity, the rep hears that group and not every opportunity the account has

const scope = scopeFromToken('dana');
const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };

const feed = (groupQuery?: string): ReturnType<SalesToolRouter['run']> =>
  router().run({ tool: 'GetWhispersByCategory', customer: williams, category: 'Revenue', scope, groupQuery });

describe('a group the rep named narrows the feed to that group', () => {
  // the fixture's Revenue feed holds Electronics and Power Generation, so those are the groups a narrowing can be proven against here
  it('serves only the named group when it has something', async () => {
    const b = await feed('Electronics');
    expect(b.whispers.length).toBeGreaterThan(0);
    for (const w of b.whispers) {
      const about = `${w.productCategory ?? ''} ${w.text}`.toLowerCase();
      expect(about, w.text).toContain('electronics');
    }
  });

  it('leaves the feed alone when no group was named', async () => {
    const all = await feed();
    const one = await feed('Electronics');
    expect(all.whispers.length).toBeGreaterThan(one.whispers.length);
  });

  // a group with nothing in this feed must not read as an account with no opportunities at all
  it('falls back to the whole feed when the named group has nothing', async () => {
    const all = await feed();
    const none = await feed('Cleaning Equipment');
    expect(none.whispers.length).toBe(all.whispers.length);
  });

  // the cache is keyed per question, or asking about one group then another serves the first one twice
  it('does not serve one group out of another group cache', async () => {
    const r = router();
    const one = await r.run({ tool: 'GetWhispersByCategory', customer: williams, category: 'Revenue', scope, groupQuery: 'Electronics' });
    const all = await r.run({ tool: 'GetWhispersByCategory', customer: williams, category: 'Revenue', scope });
    expect(all.whispers.length).toBeGreaterThan(one.whispers.length);
  });
});
