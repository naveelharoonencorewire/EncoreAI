import { describe, it, expect } from 'vitest';
import { manufacturerOf, MIN_POOL_MAKERS } from '@nudge/shared';
import { poolFromCodes } from '../src/tools/manufacturer-pool';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { ManufacturerItemRow } from '../src/data/data-provider';
import { CacheService } from '../src/cache/cache.service';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// a recommendation may only name a manufacturer the data shows this distributor selling

describe('summing item codes into the makers their prefixes name', () => {
  it('merges codes by manufacturer and ranks by sales', () => {
    const pool = poolFromCodes([
      { code: 'SIEM-3SU1', sales: 100, accounts: 2 },
      { code: 'SQD -GV1G09', sales: 500, accounts: 1 },
      { code: 'SIEM-3RT2', sales: 450, accounts: 3 },
    ]);
    expect(pool.map((m) => m.manufacturer)).toEqual(['Siemens', 'Schneider Electric']);
    expect(pool[0]).toMatchObject({ sales: 550, items: 2, accounts: 3 });
  });

  it('drops a prefix the map does not know rather than inventing a brand for it', () => {
    const pool = poolFromCodes([
      { code: 'ZZZZ-1', sales: 9000, accounts: 9 },
      { code: 'WAGO-750', sales: 10, accounts: 1 },
    ]);
    expect(pool.map((m) => m.manufacturer)).toEqual(['WAGO']);
  });

  it('never names a maker that no code in the rows carries', () => {
    const rows = [
      { code: 'RTL -1', sales: 1, accounts: 1 },
      { code: 'ABB -2', sales: 2, accounts: 1 },
      { code: 'nothing here', sales: 3, accounts: 1 },
    ];
    const named = new Set(poolFromCodes(rows).map((m) => m.manufacturer));
    const traceable = new Set(rows.map((r) => manufacturerOf(r.code)?.manufacturer).filter(Boolean));
    for (const m of named) expect(traceable.has(m), m).toBe(true);
  });
});

describe('who sells a line, from the book first and the distributor only when the book is thin', () => {
  const scope = scopeFromToken('dana');
  it('reads the pool from the accounts the rep holds when they hold enough of the line', async () => {
    const pool = await router().runManufacturerPool({ scope, groupQuery: 'control' });
    expect(pool.group).toBe('Control');
    expect(pool.source).toBe('book');
    expect(pool.makers.length).toBeGreaterThanOrEqual(MIN_POOL_MAKERS);
    // the unmapped code in the fixture carries the most sales in the group and must not appear as a maker
    expect(pool.makers.map((m) => m.manufacturer)).not.toContain('ZZZZ');
    expect(pool.makers[0].manufacturer).toBe('Siemens');
  });

  it('widens to the whole distributor when the book names too few, and says so', async () => {
    const pool = await router().runManufacturerPool({ scope, groupQuery: 'enclosures' });
    expect(pool.group).toBe('Enclosures');
    expect(pool.source).toBe('distributor');
    expect(pool.makers.map((m) => m.manufacturer)).toEqual(['Rittal', 'ABB']);
  });

  it('matches a group the book has never bought against the entity and reads the distributor pool', async () => {
    const pool = await router().runManufacturerPool({ scope, groupQuery: 'lighting control' });
    expect(pool.group).toBe('Lighting Controls');
    expect(pool.source).toBe('distributor');
    expect(pool.makers.map((m) => m.manufacturer)).toEqual(['WAGO', 'Littelfuse']);
  });

  it('names nobody when the words match no group anywhere', async () => {
    const pool = await router().runManufacturerPool({ scope, groupQuery: 'quantum flux' });
    expect(pool.group).toBeNull();
    expect(pool.makers).toEqual([]);
  });
});

describe('the pool is summed over every code in the group, not a top slice', () => {
  // capped at two hundred codes, a maker spread across four hundred small codes would show at half its size below a maker with three
  class WideGroup extends MockDataProvider {
    override async getGroupItemCodes(_custIds: number[] | null, _group: string): Promise<ManufacturerItemRow[]> {
      const rows: ManufacturerItemRow[] = [];
      for (let i = 0; i < 400; i += 1) rows.push({ code: `SQD -SPREAD${i}`, sales: 500, accounts: 1 });
      rows.push({ code: 'SIEM-BIG1', sales: 60_000, accounts: 2 });
      rows.push({ code: 'SIEM-BIG2', sales: 60_000, accounts: 2 });
      return rows.sort((a, b) => (b.sales ?? 0) - (a.sales ?? 0));
    }
  }

  it('ranks the thin-spread maker by its whole sum', async () => {
    const pool = poolFromCodes(await new WideGroup().getGroupItemCodes(null, 'Control'));
    expect(pool[0]).toMatchObject({ manufacturer: 'Schneider Electric', sales: 200_000, items: 400 });
    expect(pool[1]).toMatchObject({ manufacturer: 'Siemens', sales: 120_000 });
  });

  it('reads every code the provider holds rather than asking for a slice', async () => {
    // the read takes no limit at all, so there is nothing for a caller to set too low
    const provider = new MockDataProvider();
    expect(provider.getGroupItemCodes.length).toBe(2);
  });
});

describe('the makers an account already buys from are summed over every code it buys', () => {
  // reading only the account's two hundred largest items would serve a maker across four hundred small codes at half its size as a whole figure
  class WideAccount extends MockDataProvider {
    override async getAccountItemCodes(): Promise<ManufacturerItemRow[]> {
      return Array.from({ length: 400 }, (_, i) => ({ code: `SQD -SMALL${i}`, sales: 500, accounts: 1 }));
    }
  }

  it('serves the whole sum', async () => {
    const router = new SalesToolRouter(new WideAccount(), new CacheService());
    const b = await router.runRecommendation({
      customer: { custId: 1, name: 'Williams Collective', customerType: null },
      scope: scopeFromToken('dana'),
      groupQuery: null,
    });
    expect(b.makersTheyBuy[0]).toMatchObject({ manufacturer: 'Schneider Electric', sales: 200_000, items: 400 });
    expect(b.facts.some((f) => f.display === 'Schneider Electric already supplies $200,000 of what they buy')).toBe(true);
  });
});
