import { describe, it, expect } from 'vitest';
import type { PortfolioGroup, PortfolioView } from '@nudge/shared';
import type { GroupLeaders, PortfolioRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { portfolioAnswer } from '../src/answer/portfolio-answer';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// the most popular items in a word are read across every group it reaches, as its largest buyers are

const scope = scopeFromToken('dana');

const ITEMS: Record<string, Array<[string, number, number]>> = {
  LTNG: [
    ['LT-100', 3, 300],
    ['LT-200', 1, 50],
  ],
  'Led Industrial Lighting': [['LED-900', 2, 900]],
  Lighting: [['L-5', 1, 10]],
  'Lighting Panelboard Boxes': [['PB-1', 5, 5000]],
};

class LightingItems extends MockDataProvider {
  override async listPortfolioGroups(): Promise<PortfolioGroup[]> {
    return Object.entries(ITEMS).map(([name]) => ({ name, accounts: 2 }));
  }

  override async getPortfolio(custIds: number[], view: PortfolioView, limit: number, group?: string, skip = 0): Promise<PortfolioRow[]> {
    if (view !== 'group_items') return super.getPortfolio(custIds, view, limit, group, skip);
    return (ITEMS[group ?? ''] ?? [])
      .map(([name, accounts, sales]) => ({
        name,
        rank: accounts,
        currentSales: sales,
        previousSales: null,
        change: null,
        opportunity: null,
        accounts,
        orders: accounts * 2,
      }))
      .slice(skip, skip + limit);
  }

  // four accounts buy any of the lighting groups, fewer than the groups' buyers added up
  override async getGroupLeaders(): Promise<GroupLeaders> {
    return { rows: [], accounts: 4 };
  }
}

const sorted = (names: readonly string[] | null | undefined): string[] => [...(names ?? [])].sort();

describe('the most popular items in a product word', () => {
  it('ranks the items of every group the word reaches, without the panelboard groups', async () => {
    const r = await router(new LightingItems()).runPortfolio({ scope, view: 'group_items', groupQuery: 'lighting' });
    expect(r.entries.map((e) => e.name)).toEqual(['LT-100', 'LED-900', 'LT-200', 'L-5']);
    expect(sorted(r.groupsRead)).toEqual(sorted(['LTNG', 'Led Industrial Lighting', 'Lighting']));
    expect(r.groupsLeftOut).toEqual(['Lighting Panelboard Boxes']);
    expect(r.group).toEqual({ name: 'lighting', accounts: 4 });
  });

  it('keeps the group its own name and count when the word reaches one group', async () => {
    const r = await router(new LightingItems()).runPortfolio({ scope, view: 'group_items', groupQuery: 'led industrial lighting' });
    expect(r.group).toEqual({ name: 'Led Industrial Lighting', accounts: 2 });
    expect(r.entries.map((e) => e.name)).toEqual(['LED-900']);
    expect(r.groupsRead).toEqual(['Led Industrial Lighting']);
  });

  it('names the groups it read and the ones left out, every figure backed', async () => {
    const result = await router(new LightingItems()).runPortfolio({ scope, view: 'group_items', groupQuery: 'lighting' });
    const answer = portfolioAnswer(result);
    expect(new ValidationService().validatePortfolio(answer, result).violations).toEqual([]);
    expect(answer.written).toContain('## the most popular items in lighting, over the last year');
    expect(answer.written).toContain('4 of your accounts buy lighting, across 3 product groups.');
    expect(answer.written).toContain('Groups read: Led Industrial Lighting, Lighting and LTNG.');
    expect(answer.written).toContain('Lighting Panelboard Boxes is left out');
  });

  it('reads nothing for a word no group holds', async () => {
    const r = await router(new LightingItems()).runPortfolio({ scope, view: 'group_items', groupQuery: 'range cords' });
    expect(r.group).toBeNull();
    expect(r.entries).toEqual([]);
  });
});
