import { describe, it, expect } from 'vitest';
import type { PortfolioGroup, PortfolioView } from '@nudge/shared';
import type { PortfolioRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { leaderGroups } from '../src/data/portfolio-group';
import { portfolioAnswer } from '../src/answer/portfolio-answer';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// a word such as lighting is one group at one distributor and dozens at another, so the largest buyers of it are summed across every group it reaches

const scope = scopeFromToken('dana');
const [a, b, c] = scope.custIds;

const SALES: Record<string, Array<[number, string, number]>> = {
  LTNG: [
    [a, 'Alder Electric', 100],
    [b, 'Birch Electric', 50],
  ],
  'Led Industrial Lighting': [
    [b, 'Birch Electric', 80],
    [c, 'Cedar Electric', 10],
  ],
  Lighting: [[a, 'Alder Electric', 5]],
  'Lighting Panelboard Boxes': [[c, 'Cedar Electric', 500]],
  'Pilot Light Components': [[c, 'Cedar Electric', 400]],
};

class LightingGroups extends MockDataProvider {
  override async listPortfolioGroups(): Promise<PortfolioGroup[]> {
    return Object.entries(SALES).map(([name, rows]) => ({ name, accounts: rows.length }));
  }

  override async getPortfolio(custIds: number[], view: PortfolioView, limit: number, group?: string, skip = 0): Promise<PortfolioRow[]> {
    if (view !== 'group_leaders') return super.getPortfolio(custIds, view, limit, group, skip);
    return (SALES[group ?? ''] ?? [])
      .filter(([id]) => custIds.includes(id))
      .map(([custId, name, sales]) => ({
        name,
        custId,
        rank: sales,
        currentSales: sales,
        previousSales: null,
        change: null,
        opportunity: null,
        accounts: null,
        orders: null,
        items: 1,
      }))
      .slice(skip, skip + limit);
  }
}

const sorted = (names: readonly string[] | null | undefined): string[] => [...(names ?? [])].sort();

describe('the groups a product word reaches for its largest buyers', () => {
  it('takes every group named for the word or coded for it, without the panelboard groups', () => {
    const groups = leaderGroups(Object.keys(SALES), 'lighting');
    expect(sorted(groups.read)).toEqual(sorted(['LTNG', 'Led Industrial Lighting', 'Lighting']));
    expect(groups.leftOut).toEqual(['Lighting Panelboard Boxes']);
  });

  it('keeps the panelboard groups when the words name them', () => {
    expect(leaderGroups(Object.keys(SALES), 'lighting panelboards')).toEqual({ read: ['Lighting Panelboard Boxes'], leftOut: [] });
  });
});

describe('the largest accounts in a product word', () => {
  it('ranks each account by its sales summed across every group the word reaches', async () => {
    const r = await router(new LightingGroups()).runPortfolio({ scope, view: 'group_leaders', groupQuery: 'lighting' });
    expect(r.entries.map((e) => e.name)).toEqual(['Birch Electric', 'Alder Electric', 'Cedar Electric']);
    expect(r.entries.map((e) => e.facts.find((f) => f.key === 'group_sales')?.value)).toEqual([130, 105, 10]);
    // three accounts buy it, though the groups between them list five buyers
    expect(r.matched).toBe(3);
    expect(r.group).toEqual({ name: 'lighting', accounts: 3 });
    expect(sorted(r.groupsRead)).toEqual(sorted(['LTNG', 'Led Industrial Lighting', 'Lighting']));
    expect(r.groupsLeftOut).toEqual(['Lighting Panelboard Boxes']);
  });

  it('keeps the group its own name when the word reaches one group', async () => {
    const r = await router(new LightingGroups()).runPortfolio({ scope, view: 'group_leaders', groupQuery: 'led industrial lighting' });
    expect(r.group?.name).toBe('Led Industrial Lighting');
    expect(r.entries.map((e) => e.name)).toEqual(['Birch Electric', 'Cedar Electric']);
    expect(r.groupsRead).toEqual(['Led Industrial Lighting']);
  });

  it('says how many groups it read and which were left out, every figure backed', async () => {
    const result = await router(new LightingGroups()).runPortfolio({ scope, view: 'group_leaders', groupQuery: 'lighting' });
    expect(new ValidationService().validatePortfolio(portfolioAnswer(result), result).violations).toEqual([]);
    const r = await pipeline({ data: new LightingGroups() }).run('g293', scope, 'Who are my largest customers in lighting?', 'c293');
    expect(r.tool).toBe('GetPortfolio');
    const w = r.answer?.written ?? '';
    expect(w).toContain('your largest accounts in Lighting, over the last year');
    expect(w).toContain('3 of your accounts buy Lighting, across 3 product groups.');
    expect(w).toContain('Groups read: Led Industrial Lighting, Lighting and LTNG.');
    expect(w).toContain('Lighting Panelboard Boxes is left out');
    expect(w).toContain('$130');
  });
});
