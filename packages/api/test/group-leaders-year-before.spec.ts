import { describe, it, expect } from 'vitest';
import { byYear, listFollowUp } from '@nudge/shared';
import type { PortfolioEntry, PortfolioGroup } from '@nudge/shared';
import type { GroupLeaders } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { toPortfolioEntry } from '../src/data/portfolio-facts';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the largest lighting buyers, then "which of those bought less lighting", then "the biggest drop, what lighting did they used to buy", in one chain

const scope = scopeFromToken('dana');

// ranked by this year's sales in the group, so the account that fell most is not the first row
const ROWS: Array<[number, string, number, number]> = [
  [165, 'Hollis Partners', 300, 350],
  [1, 'Williams Collective', 200, 700],
  [184, 'Singleton Company', 100, 50],
];

class LightingYears extends MockDataProvider {
  override async listEntityGroups(): Promise<PortfolioGroup[]> {
    return [
      { name: 'Lighting', accounts: 3 },
      { name: 'Led Industrial Lighting', accounts: 2 },
      { name: 'Plumbing Supplies', accounts: 1 },
    ];
  }

  override async listPortfolioGroups(): Promise<PortfolioGroup[]> {
    return this.listEntityGroups();
  }

  override async getGroupLeaders(custIds: number[]): Promise<GroupLeaders> {
    const rows = ROWS.filter(([id]) => custIds.includes(id)).map(([custId, name, now, before]) => ({
      name,
      custId,
      rank: now,
      currentSales: now,
      previousSales: before,
      change: null,
      opportunity: null,
      accounts: null,
      orders: null,
      items: 1,
    }));
    return { rows, accounts: rows.length };
  }
}

// the live classifier reads "what lighting did they used to buy" as the lapsed items with no account named
class UsedToBuy extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    if (!/used to buy/i.test(req.text)) return c;
    return {
      ...c,
      intent: 'item_facts',
      itemView: 'lapsed',
      requiresClarification: false,
      entities: { ...c.entities, customerName: null, productName: null },
    };
  }
}

const entry = (name: string, now: number, before: number): PortfolioEntry => ({
  name,
  rank: now,
  facts: [
    { key: 'group_sales', label: 'Sales in this group', value: now, display: `$${now}` },
    { key: 'group_sales_before', label: 'Sales in it the 12 months before', value: before, display: `$${before}` },
  ],
});

async function chain(...asked: string[]) {
  const p = pipeline({ data: new LightingYears(), llm: new UsedToBuy() });
  let r = await p.run('f13', scope, 'Who are my largest customers in lighting?', 'c0');
  for (const [i, text] of asked.entries()) r = await p.run('f13', scope, text, `c${i + 1}`);
  return r;
}

describe('a group list carries last year in the group', () => {
  it('keeps the rows down on last year in the group', () => {
    expect(byYear([entry('a', 300, 500), entry('b', 200, 100)], 'down')?.map((e) => e.name)).toEqual(['a']);
  });

  it('puts last year beside this year on each row of the largest buyers', () => {
    const row = {
      name: 'Alder',
      custId: 1,
      rank: 3,
      currentSales: 300,
      previousSales: 500,
      change: null,
      opportunity: null,
      accounts: null,
      orders: null,
      items: 2,
    };
    expect(toPortfolioEntry(row, 'group_leaders').facts.map((f) => f.key)).toEqual(['group_sales', 'group_sales_before', 'group_items']);
  });

  it('answers "which of those bought less lighting" with the ones down in the group', async () => {
    const w = (await chain('Which of those have bought less lighting than last year?')).answer?.written ?? '';
    expect(w).toContain('Hollis Partners');
    expect(w).toContain('Williams Collective');
    expect(w).not.toContain('Singleton Company');
    expect(w).not.toContain("doesn't carry last year");
  });
});

describe('"the biggest drop" on a list that is not ranked by drop', () => {
  it('picks the row that fell most when the rows carry last year', () => {
    const rows = [entry('Hollis', 300, 350), entry('Williams', 200, 700)];
    expect(listFollowUp('For the biggest drop, what lighting did they used to buy?', 'group_leaders', rows)).toEqual({
      kind: 'pick',
      index: 2,
    });
  });

  it('picks nothing by drop when no row fell', () => {
    expect(listFollowUp('the biggest drop', 'group_leaders', [entry('Singleton', 100, 50)])).toBeNull();
  });

  it('answers with what that account used to buy in the group', async () => {
    const r = await chain(
      'Which of those have bought less lighting than last year?',
      'For the biggest drop, what lighting did they used to buy?',
    );
    expect(r.resolvedCustomerName).toBe('Williams Collective');
    const w = r.answer?.written ?? '';
    expect(w).toContain('LGT-9903');
    expect(w).not.toContain('PLM-4417');
    expect(w).not.toContain('WM-3310');
  });
});
