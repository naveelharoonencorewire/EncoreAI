import { describe, it, expect } from 'vitest';
import type { Classification, PermissionScope, PortfolioView } from '@nudge/shared';
import type { CustomerRecord, PortfolioRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { pipeline } from './support/pipeline';

// "more" after the largest accounts of one type reads on in that type, so the two pages joined are the one ranking of it

const BOOK = 15;
const industrial = (id: number): boolean => id <= 5 || id > 10;

const ROWS: PortfolioRow[] = Array.from({ length: BOOK }, (_, i) => ({
  custId: i + 1,
  name: `ACCOUNT ${i + 1}`,
  rank: i + 1,
  currentSales: (BOOK - i) * 1000,
  previousSales: null,
  change: null,
  opportunity: null,
  accounts: null,
}));

class TwoTypes extends MockDataProvider {
  override async listCustomers(ids: number[]): Promise<CustomerRecord[]> {
    return ids.map((id) => ({
      custId: id,
      name: `ACCOUNT ${id}`,
      customerType: industrial(id) ? 'Industrial' : 'Commercial',
      aliases: [],
    }));
  }

  override async getPortfolio(ids: number[], _view: PortfolioView, limit: number, _group?: string, skip = 0): Promise<PortfolioRow[]> {
    return ROWS.filter((r) => ids.includes(r.custId ?? 0)).slice(skip, skip + limit);
  }
}

const scope: PermissionScope = {
  tenantId: '1001',
  userId: 'u-typed',
  displayName: 'Typed',
  roles: ['account_manager'],
  custIds: Array.from({ length: BOOK }, (_, i) => i + 1),
  allowedCategories: ['Revenue'],
  assignedCount: BOOK,
};

class SentTheLargest extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'portfolio',
      portfolioView: 'largest',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      alsoAsked: [],
      entities: { customerName: null, productName: null, period: null, region: null },
    } as Classification;
  }
}

const named = (written: string): number[] => [...written.matchAll(/ACCOUNT (\d+)\b/g)].map((m) => Number(m[1]));

describe('the next page of a ranking by customer type', () => {
  it('stays in that type and carries on from where the first page stopped', async () => {
    const p = pipeline({ llm: new SentTheLargest(), data: new TwoTypes() });
    const first = await p.run('typed', scope, 'Who are my largest Industrial accounts?', 'c1');
    const more = await p.run('typed', scope, 'more', 'c2');
    expect(first.answer?.written ?? '').toContain('Industrial');
    expect(more.answer?.written ?? '').toContain('Industrial');
    const pages = [...named(first.answer?.written ?? ''), ...named(more.answer?.written ?? '')];
    const ranking = ROWS.map((r) => r.custId ?? 0).filter(industrial);
    expect(pages).toEqual(ranking.slice(0, pages.length));
    expect(pages.length).toBeGreaterThan(named(first.answer?.written ?? '').length);
  });
});
