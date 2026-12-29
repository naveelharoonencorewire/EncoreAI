import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { scopeFromToken } from '../src/auth/permission';

// the visit brief's bridge reads the groups the grew and fell lists leave out from this, so it has to count every typed group each way
describe('the grew and fell views', () => {
  it('carry every typed group moving each way, shown or not', async () => {
    const data = new MockDataProvider();
    const tools = new SalesToolRouter(data, new CacheService());
    const [customer] = await data.listCustomers([1]);
    const scope = scopeFromToken('priya');
    const every = (await data.getGroupPerformance(1)).filter((g) => g.currentYear !== null && g.previousYear !== null);
    const rows = every.filter((g) => g.name.trim().toLowerCase() !== 'unassigned');
    const untyped = every.filter((g) => !rows.includes(g)).reduce((s, g) => s + g.currentYear! - g.previousYear!, 0);
    const change = (keep: (n: number) => boolean) => {
      const moved = rows.map((g) => g.currentYear! - g.previousYear!).filter(keep);
      return { groups: moved.length, change: moved.reduce((s, n) => s + n, 0) };
    };
    const want = { rose: change((n) => n > 0), fell: change((n) => n < 0), untyped };
    for (const view of ['growth', 'decline'] as const) {
      const list = await tools.runGroupPerformance({ customer, scope, view, topN: 1 });
      expect(list.movement).toEqual(want);
    }
    expect((await tools.runGroupPerformance({ customer, scope, view: 'size' })).movement).toBeUndefined();
  });
});
