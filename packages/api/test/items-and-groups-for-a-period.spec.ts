import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { daysPhrase, periodAsDays, type Classification, type IntentName } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { GroupPerformanceRow, PeriodItemRow } from '../src/data/data-provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// items and product groups for a period named came from the trailing or two year tables, and "October to December" was read as December alone

describe('a period named, as days', () => {
  it('reads dates, a month range, quarters, a year and a month', () => {
    const at = (q: string): string | null => {
      const d = periodAsDays(q, '2026-09-30');
      return d ? `${d.from} ${d.to}` : null;
    };
    expect(at('what did they purchase from October to December 2025?')).toBe('2025-10-01 2025-12-31');
    expect(at('what are all the products sold during 2025')).toBe('2025-01-01 2025-12-31');
    expect(at('top items sold in 2026')).toBe('2026-01-01 2026-09-30');
    expect(at('which category had the most sales from january 1, 2026 to Sept. 30th 2026')).toBe('2026-01-01 2026-09-30');
    expect(at('the product categories they bought for Q2')).toBe('2026-04-01 2026-06-30');
    expect(at('the product categories they bought for Q2 2025')).toBe('2025-04-01 2025-06-30');
    expect(at('what did they buy november to february')).toBe('2025-11-01 2026-02-28');
    expect(at('what did they buy in December 2025')).toBe('2025-12-01 2025-12-31');
    expect(at('their top items year to date')).toBe('2026-01-01 2026-09-30');
    for (const q of ['their top items', 'top items over the last quarter', 'their largest groups over the last six months'])
      expect(at(q), q).toBeNull();
  });

  it('is phrased as the days it covers', () => {
    expect(daysPhrase(periodAsDays('in December 2025', '2026-09-30')!.said)).toBe('in December 2025');
    expect(daysPhrase(periodAsDays('for 2025', '2026-09-30')!.said)).toBe('from 1 January 2025 to 31 December 2025');
    expect(daysPhrase(periodAsDays('on March 3rd 2026', '2026-09-30')!.said)).toBe('on 3 March 2026');
  });
});

class Recording extends MockDataProvider {
  items: string[] = [];
  groups: string[] = [];
  override async getItemsBetween(custId: number, from: string, to: string, limit: number): Promise<PeriodItemRow[]> {
    this.items.push(`${from} ${to}`);
    return super.getItemsBetween(custId, from, to, limit);
  }
  override async getGroupPerformanceBetween(custId: number, from: string, to: string): Promise<GroupPerformanceRow[]> {
    this.groups.push(`${from} ${to}`);
    return super.getGroupPerformanceBetween(custId, from, to);
  }
}

function asLive(intent: IntentName, extra: Partial<Classification> = {}): FakeLlmProvider {
  return new (class extends FakeLlmProvider {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      return { ...c, intent, requiresClarification: false, ...extra, entities: { ...c.entities, customerName: 'Williams Collective' } };
    }
  })();
}

describe('asked of an account for a period', () => {
  it('lists the items bought in the year named', async () => {
    const data = new Recording();
    const r = await pipeline({ data, llm: asLive('item_facts', { itemView: 'top' }) }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'what are the top items sold in 2024 for Williams Collective',
      'c1',
    );
    expect(data.items).toEqual(['2024-01-01 2024-12-31']);
    expect(r.tool).toBe('GetCustomerItems');
    expect(r.answer?.written ?? '').toContain('from 1 January 2024 to 31 December 2024');
  });

  it('reads a month range whole, not as its last month', async () => {
    const data = new Recording();
    await pipeline({ data, llm: asLive('item_facts') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'what did Williams Collective purchase from October to December 2024?',
      'c1',
    );
    expect(data.items).toEqual(['2024-10-01 2024-12-31']);
  });

  it('ranks the groups over the days named, over the window the model picked', async () => {
    const data = new Recording();
    const r = await pipeline({ data, llm: asLive('group_performance', { groupView: 'size', periodWindow: 'last_quarter' }) }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'which product category had the most sales for Williams Collective from january 1, 2025 to March 31st 2025',
      'c1',
    );
    expect(data.groups).toEqual(['2025-01-01 2025-03-31']);
    expect(r.tool).toBe('GetProductGroupPerformance');
    expect(r.answer?.written ?? '').toContain('from 1 January 2025 to 31 March 2025');
  });

  it('answers the groups bought in a quarter as the groups with sales in it, not every group with the ones never bought', async () => {
    const data = new Recording();
    const r = await pipeline({ data, llm: asLive('product_groups', { groupFilter: 'all' }) }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'provide me the product categories sold for Williams Collective for Q1 2025',
      'c1',
    );
    expect(data.groups).toEqual(['2025-01-01 2025-03-31']);
    expect(r.tool).toBe('GetProductGroupPerformance');
  });

  it('says no purchases in the days named, not that it holds no figures', async () => {
    const data = new (class extends Recording {
      override async getItemsBetween(): Promise<PeriodItemRow[]> {
        return [];
      }
      override async getGroupPerformanceBetween(): Promise<GroupPerformanceRow[]> {
        return [];
      }
    })();
    const items = await pipeline({ data, llm: asLive('item_facts', { itemView: 'top' }) }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'what are the top items sold in 2024 for Williams Collective',
      'c1',
    );
    expect(items.answer?.written).toBe("I don't have any purchases by Williams Collective from 1 January 2024 to 31 December 2024.");
    const groups = await pipeline({ data, llm: asLive('group_performance', { groupView: 'size' }) }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'which product category had the most sales for Williams Collective in December 2024',
      'c1',
    );
    expect(groups.answer?.written).toBe("I don't have any purchases by Williams Collective in December 2024.");
  });

  it('counts only the groups with sales in the days named, not those bought only a year before', async () => {
    const row = (name: string, sales: number, previousYear: number): GroupPerformanceRow => ({
      name,
      sales,
      costs: null,
      grossProfit: null,
      items: sales > 0 ? 1 : 0,
      currentYear: sales,
      previousYear,
      previousCosts: null,
    });
    const data = new (class extends Recording {
      override async getGroupPerformanceBetween(): Promise<GroupPerformanceRow[]> {
        return [
          ...['Wire', 'Conduit', 'Fittings', 'Strut', 'Fuses', 'Breakers', 'Boxes'].map((n, i) => row(n, 700 - i * 100, 50)),
          row('Lighting', 0, 400),
          row('Switches', 0, 90),
        ];
      }
    })();
    const r = await pipeline({ data, llm: asLive('product_groups', { groupFilter: 'all' }) }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'provide me the product categories sold for Williams Collective for Q2 2025',
      'c1',
    );
    expect(r.listNotice).toContain('top 5 of 7 product groups');
    expect(r.answer?.written ?? '').not.toContain('Lighting');
  });

  it('leaves the groups they buy nothing in to the gap list', async () => {
    const data = new Recording();
    const r = await pipeline({ data, llm: asLive('product_groups', { groupFilter: 'gap' }) }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'which product categories did Williams Collective not buy in 2025',
      'c1',
    );
    expect(data.groups).toEqual([]);
    expect(r.tool).toBe('GetCustomerProductGroups');
  });
});
