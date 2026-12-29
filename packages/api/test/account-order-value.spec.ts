import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { accountOrderValue } from '../src/data/revenue-facts';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { scopeFromToken } from '../src/auth/permission';

// their AverageOrderValue is the average of the orders in no other band, far below what the account's orders really average, and $0 wherever there are none

describe("an account's average order value", () => {
  it("is the year's sales over the year's orders", () => {
    expect(accountOrderValue(15_540_558.73, 2_501)).toBeCloseTo(6_213.74, 2);
  });

  it('is absent rather than zero when there are no orders to divide by', () => {
    expect(accountOrderValue(1_000, 0)).toBeNull();
    expect(accountOrderValue(null, 10)).toBeNull();
    expect(accountOrderValue(1_000, null)).toBeNull();
  });

  // asked whether they order more often or larger than last year, the answer needs last year and not this year alone
  it('sits beside the previous year when the question is about orders', async () => {
    const router = new SalesToolRouter(new MockDataProvider(), new CacheService());
    const s = await router.runRevenue({
      customer: { custId: 1, name: 'Williams Collective', customerType: null },
      scope: scopeFromToken('marcus'),
      focus: 'orders',
    });
    const keys = s.facts.map((f) => f.key);
    expect(keys).toContain('previous_total_orders');
    expect(keys).toContain('previous_average_order_value');
    expect(keys.indexOf('previous_total_orders')).toBe(keys.indexOf('average_order_value') + 1);
  });

  it('is not added to a question about something else', async () => {
    const router = new SalesToolRouter(new MockDataProvider(), new CacheService());
    const s = await router.runRevenue({
      customer: { custId: 1, name: 'Williams Collective', customerType: null },
      scope: scopeFromToken('marcus'),
      focus: 'headline',
    });
    expect(s.facts.map((f) => f.key)).not.toContain('previous_total_orders');
  });

  it('never reads their column, which holds the normal-orders average under the account-wide name', () => {
    const data = join(__dirname, '..', 'src', 'data');
    const modules = readdirSync(join(data, 'sql')).filter((name) => name.endsWith('.ts'));
    expect(modules.length).toBeGreaterThan(0);
    // the provider and every query module it delegates to, since the revenue read lives in one of them
    const source = [
      readFileSync(join(data, 'sql-data.provider.ts'), 'utf8'),
      ...modules.map((name) => readFileSync(join(data, 'sql', name), 'utf8')),
    ].join('\n');
    expect(source).not.toMatch(/AverageOrderValue\s+AS/);
  });
});
