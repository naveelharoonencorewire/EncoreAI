import { describe, it, expect } from 'vitest';
import type { PermissionScope, PortfolioView } from '@nudge/shared';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import type { NudgeDataProvider, PortfolioRow } from '../src/data/data-provider';

// after an offer to read the rest of a list out and a yes, every call must not come back with the same five

const BOOK = 30;

function row(n: number): PortfolioRow {
  return {
    name: `ACCOUNT ${n}`,
    rank: BOOK - n,
    currentSales: (BOOK - n) * 1000,
    previousSales: null,
    change: null,
    opportunity: null,
    accounts: null,
  };
}

// a book big enough to page through, which the three-account mock cannot show
function provider(): NudgeDataProvider {
  const all = Array.from({ length: BOOK }, (_, i) => row(i + 1));
  return {
    getAsOf: async () => 'June 2025',
    getPortfolio: async (_ids: number[], _view: PortfolioView, limit: number, _group?: string, skip = 0) => all.slice(skip, skip + limit),
  } as unknown as NudgeDataProvider;
}

function scope(): PermissionScope {
  return {
    tenantId: '1001',
    userId: 'u-page',
    displayName: 'Paging',
    roles: ['account_manager'],
    custIds: Array.from({ length: BOOK }, (_, i) => i + 1),
    allowedCategories: ['Revenue'],
    assignedCount: BOOK + 1,
  };
}

function router(): SalesToolRouter {
  return new SalesToolRouter(provider(), new CacheService());
}

describe('reading the rest of a list out', () => {
  it('serves the top of the list when nothing says otherwise', async () => {
    const r = await router().runPortfolio({ scope: scope(), view: 'assignments' });
    expect(r.startAt).toBe(1);
    expect(r.entries.map((e) => e.name)).toEqual(['ACCOUNT 1', 'ACCOUNT 2', 'ACCOUNT 3', 'ACCOUNT 4', 'ACCOUNT 5']);
    expect(r.nextStartAt).toBe(6);
  });

  it('serves as many as the rep asked for, up to ten, and keeps the counts apart in the cache', async () => {
    const one = router();
    const ten = await one.runPortfolio({ scope: scope(), view: 'assignments', topN: 10 });
    expect(ten.entries).toHaveLength(10);
    expect(ten.nextStartAt).toBe(11);
    expect((await one.runPortfolio({ scope: scope(), view: 'assignments' })).entries).toHaveLength(5);
    expect((await one.runPortfolio({ scope: scope(), view: 'assignments', topN: 40 })).entries).toHaveLength(10);
  });

  it('serves the next page rather than the same one', async () => {
    const r = await router().runPortfolio({ scope: scope(), view: 'assignments', startAt: 6 });
    expect(r.startAt).toBe(6);
    expect(r.entries.map((e) => e.name)).toEqual(['ACCOUNT 6', 'ACCOUNT 7', 'ACCOUNT 8', 'ACCOUNT 9', 'ACCOUNT 10']);
    expect(r.nextStartAt).toBe(11);
  });

  // the position is part of what was asked for, so leaving it out of the key would serve page one for every page
  it('does not serve a cached first page to a request for the second', async () => {
    const one = router();
    const first = await one.runPortfolio({ scope: scope(), view: 'assignments' });
    const second = await one.runPortfolio({ scope: scope(), view: 'assignments', startAt: 6 });
    expect(second.entries[0].name).not.toBe(first.entries[0].name);
    expect(second.entries[0].name).toBe('ACCOUNT 6');
  });

  it('stops offering to go on once the last account has been read', async () => {
    const r = await router().runPortfolio({ scope: scope(), view: 'assignments', startAt: 26 });
    expect(r.entries.map((e) => e.name)).toEqual(['ACCOUNT 26', 'ACCOUNT 27', 'ACCOUNT 28', 'ACCOUNT 29', 'ACCOUNT 30']);
    expect(r.nextStartAt).toBeNull();
  });

  it('reads a short last page as the end rather than offering more', async () => {
    const r = await router().runPortfolio({ scope: scope(), view: 'assignments', startAt: 29 });
    expect(r.entries).toHaveLength(2);
    expect(r.nextStartAt).toBeNull();
  });

  it('walks the whole book without repeating or skipping an account', async () => {
    const one = router();
    const seen: string[] = [];
    let at: number | null = 1;
    while (at !== null) {
      const r: Awaited<ReturnType<SalesToolRouter['runPortfolio']>> = await one.runPortfolio({
        scope: scope(),
        view: 'assignments',
        startAt: at,
      });
      seen.push(...r.entries.map((e) => e.name));
      at = r.nextStartAt;
    }
    expect(seen).toHaveLength(BOOK);
    expect(new Set(seen).size).toBe(BOOK);
  });

  // the position comes back from a model reading it out of a sentence, so it is clamped, never trusted
  it('treats a nonsense position as the start of the list', async () => {
    for (const startAt of [0, -4, 0.5, Number.NaN]) {
      const r = await router().runPortfolio({ scope: scope(), view: 'assignments', startAt });
      expect(r.startAt).toBe(1);
      expect(r.entries[0].name).toBe('ACCOUNT 1');
    }
  });
});

describe('what a continuation says out loud', () => {
  it('says where in the list it is rather than calling the sixth account the largest', async () => {
    const r = await router().runPortfolio({ scope: scope(), view: 'assignments', startAt: 6 });
    const { AnswerGenerationService } = await import('../src/answer/answer-generation.service');
    const { FakeLlmProvider } = await import('../src/llm/fake-llm.provider');
    const a = new AnswerGenerationService(new FakeLlmProvider()).portfolio(r);
    expect(a.spoken).toContain('Accounts 6 to 10');
    expect(a.spoken).not.toContain('The largest is');
    // the count belongs to the top of the list and would read as a fresh answer if it were repeated on every page
    expect(a.written).not.toContain('You are assigned');
  });

  it('still opens with the count on the first page', async () => {
    const r = await router().runPortfolio({ scope: scope(), view: 'assignments' });
    const { AnswerGenerationService } = await import('../src/answer/answer-generation.service');
    const { FakeLlmProvider } = await import('../src/llm/fake-llm.provider');
    const a = new AnswerGenerationService(new FakeLlmProvider()).portfolio(r);
    expect(a.spoken).toContain('You are assigned 31 accounts');
    expect(a.spoken).toContain('The largest is ACCOUNT 1');
  });
});

// the rest of a list read out carries its figures, which otherwise sit in the written block the voice path never draws
describe('a spoken list carries the figures that ranked it', () => {
  async function said(view: PortfolioView, startAt?: number): Promise<string> {
    const r = await router().runPortfolio({ scope: scope(), view, startAt: startAt ?? null });
    const { AnswerGenerationService } = await import('../src/answer/answer-generation.service');
    const { FakeLlmProvider } = await import('../src/llm/fake-llm.provider');
    return new AnswerGenerationService(new FakeLlmProvider()).portfolio(r).spoken;
  }

  it('names a figure against every account on a continuation page', async () => {
    const spoken = await said('assignments', 6);
    for (const n of [6, 7, 8, 9, 10]) {
      expect(spoken).toContain(`ACCOUNT ${n} $${((BOOK - n) * 1000).toLocaleString('en-US')}`);
    }
  });

  it('reads the rest of the first page rather than leaving four accounts unsaid', async () => {
    const spoken = await said('assignments');
    for (const n of [2, 3, 4, 5]) expect(spoken).toContain(`ACCOUNT ${n} $`);
  });

  it('leads a decline with the fall rather than with what is left of the account', async () => {
    const falling = {
      getAsOf: async () => 'June 2025',
      getCoverageDate: async () => null,
      getLayerDate: async () => null,
      getPortfolio: async () => [
        { name: 'ACCOUNT A', rank: 1, currentSales: 574744, previousSales: 649069, change: -74325, opportunity: null, accounts: null },
        { name: 'ACCOUNT B', rank: 2, currentSales: 39754, previousSales: 89494, change: -49740, opportunity: null, accounts: null },
      ],
    } as unknown as NudgeDataProvider;
    const r = await new SalesToolRouter(falling, new CacheService()).runPortfolio({ scope: scope(), view: 'declines' });
    const { AnswerGenerationService } = await import('../src/answer/answer-generation.service');
    const { FakeLlmProvider } = await import('../src/llm/fake-llm.provider');
    const spoken = new AnswerGenerationService(new FakeLlmProvider()).portfolio(r).spoken;
    expect(spoken).toContain('ACCOUNT A is falling the most, down $74,325');
    expect(spoken).toContain('ACCOUNT B down $49,740');
    // the account still turns over half a million, and leading on that reads as good news
    expect(spoken).not.toContain('574,744');
  });
});
