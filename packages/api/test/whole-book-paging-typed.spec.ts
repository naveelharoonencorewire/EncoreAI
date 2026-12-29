import { describe, it, expect } from 'vitest';
import type { NudgeDataProvider, PortfolioRow } from '../src/data/data-provider';
import type { PermissionScope, PortfolioView } from '@nudge/shared';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { pipeline as buildPipeline, router } from './support/pipeline';

// a typed rep asking for all their accounts is not given five and told nothing, where voice pages correctly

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

function provider(): NudgeDataProvider {
  const all = Array.from({ length: BOOK }, (_, i) => row(i + 1));
  return {
    getAsOf: async () => 'June 2025',
    getPortfolio: async (_ids: number[], _view: PortfolioView, limit: number, _group?: string, skip = 0) => all.slice(skip, skip + limit),
    listPortfolioGroups: async () => [],
  } as unknown as NudgeDataProvider;
}

function scope(): PermissionScope {
  return {
    tenantId: '1001',
    userId: 'u-typed',
    displayName: 'Typed',
    roles: ['account_manager'],
    custIds: Array.from({ length: BOOK }, (_, i) => i + 1),
    allowedCategories: ['Revenue'],
    assignedCount: BOOK,
  };
}

function pipeline(): PipelineService {
  return buildPipeline({ data: provider() });
}

const ASKED = 'which customers am I assigned to';

describe('a whole-book list says it is a page and not the whole list', () => {
  it('declares the page partial while there is more to come', async () => {
    const r = await router(provider()).runPortfolio({ scope: scope(), view: 'assignments' });
    expect(r.nextStartAt).toBe(6);
    expect(r.partial).toBe(true);
  });

  it('still says where it is on the last page, but stops offering to go on', async () => {
    const r = await router(provider()).runPortfolio({ scope: scope(), view: 'assignments', startAt: 26 });
    expect(r.nextStartAt).toBeNull();
    // a page that starts at 26 is still not the whole list, so it says so, and there is nothing left to offer
    expect(r.partial).toBe(true);
    const a = new AnswerGenerationService(new FakeLlmProvider()).portfolio(r);
    expect(a.factualClaims).toContain('Showing 26 to 30 of 30.');
    expect(a.factualClaims.join(' ')).not.toContain('Say more');
  });

  it('declares nothing on a list that fits in one page', async () => {
    const short = { ...provider(), getPortfolio: async () => [row(1), row(2)] } as unknown as NudgeDataProvider;
    const r = await router(short).runPortfolio({ scope: scope(), view: 'assignments' });
    expect(r.partial).toBe(false);
    expect(new AnswerGenerationService(new FakeLlmProvider()).portfolio(r).written).not.toContain('Showing');
  });

  // the count is served for the spoken model to read back, and kept off the screen, where a rep reads five rows as the answer
  it('serves how far down the book it got without printing it', async () => {
    const r = await router(provider()).runPortfolio({ scope: scope(), view: 'assignments' });
    const a = new AnswerGenerationService(new FakeLlmProvider()).portfolio(r);
    expect(a.factualClaims.join('\n')).toContain('Showing 1 to 5 of 30');
    expect(a.written).not.toContain('Showing');
  });
});

describe('a typed rep can reach account six', () => {
  it('offers to go on rather than presenting five as the whole book', async () => {
    const r = await pipeline().run('p1', scope(), ASKED, 'c1');
    expect(r.intent).toBe('portfolio');
    expect(r.answer?.factualClaims.join('\n')).toContain('Showing 1 to 5 of 30');
  });

  it('reads the next five when the rep asks for more', async () => {
    const p = pipeline();
    await p.run('p2', scope(), ASKED, 'c1');
    const more = await p.run('p2', scope(), 'more', 'c2');
    expect(more.answer?.written).toContain('ACCOUNT 6');
    expect(more.answer?.written).not.toContain('ACCOUNT 1 ');
  });

  it('walks the whole book without repeating or skipping an account', async () => {
    const p = pipeline();
    const seen = new Set<string>();
    let said = (await p.run('p3', scope(), ASKED, 'c1')).answer?.written ?? '';
    for (let turn = 0; turn < 10 && said.length > 0; turn += 1) {
      for (const m of said.matchAll(/ACCOUNT \d+/g)) seen.add(m[0]);
      said = (await p.run('p3', scope(), 'more', `c${turn + 2}`)).answer?.written ?? '';
    }
    expect(seen.size).toBe(BOOK);
  });

  it('says there is no more once the book has been read out', async () => {
    const p = pipeline();
    await p.run('p4', scope(), ASKED, 'c1');
    for (let turn = 0; turn < 5; turn += 1) await p.run('p4', scope(), 'more', `c${turn + 2}`);
    const after = await p.run('p4', scope(), 'more', 'c9');
    expect(after.answer?.written ?? '').not.toContain('Showing');
  });
});

describe('a page of rows that are not accounts does not count them as accounts', () => {
  it('never calls a product an account', async () => {
    const r = await router(provider()).runPortfolio({ scope: scope(), view: 'top_items' });
    const a = new AnswerGenerationService(new FakeLlmProvider()).portfolio(r);
    // the rows are products and the book size is accounts, so pairing them reads out "the first 5 of 30 accounts" about five products
    expect(a.written).not.toContain('Showing 1 to 5 of 30');
  });
});

describe('what the voice path tells the model it was not given', () => {
  async function notice(view: PortfolioView): Promise<string | undefined> {
    const data = provider();
    const cache = new CacheService();
    const { RealtimeService } = await import('../src/realtime/realtime.service');
    const svc = new RealtimeService(
      new EntityResolutionService(data, cache),
      router(data, cache),
      new AnswerGenerationService(new FakeLlmProvider()),
      new ValidationService(),
    );
    const { result } = await svc.executeToolCall(
      scope(),
      { sessionId: 's', callId: 'c1', name: 'GetPortfolio', arguments: { view } },
      'v1',
    );
    return result.partial;
  }

  it('calls a page of accounts accounts', async () => {
    expect(await notice('assignments')).toContain('the first 5 of 30 accounts');
  });

  it('does not call a page of products accounts', async () => {
    // two customer types against thirty accounts reads out "the first 2 of 30 accounts", a contradiction the model then repeats
    const said = (await notice('top_items')) ?? '';
    expect(said).not.toContain('accounts');
    expect(said).toContain('products');
  });

  it('does not count customer types against the book either', async () => {
    const said = (await notice('type_mix')) ?? '';
    expect(said).not.toContain('of 30 accounts');
  });
});
