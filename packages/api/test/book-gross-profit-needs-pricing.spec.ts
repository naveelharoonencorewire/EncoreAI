import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// gross profit is hidden on each account without the Pricing feed, so ranking the book by it would serve the same figures the account answer withholds

const priya = scopeFromToken('priya');
const dana = scopeFromToken('dana');

class Reads extends FakeLlmProvider {
  constructor(private readonly as: Partial<Classification>) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return { ...c, ...this.as } as Classification;
  }
}

const byProfit: Partial<Classification> = {
  intent: 'portfolio',
  portfolioView: 'largest_gp',
  requiresClarification: false,
  missingRequiredFields: [],
};

describe('the book ranked by gross profit follows the Pricing feed', () => {
  it('serves no gross profit to a login without Pricing', async () => {
    expect(priya.allowedCategories).not.toContain('Pricing');
    const r = await router(new MockDataProvider(), new CacheService()).runPortfolio({ scope: priya, view: 'largest_gp' });
    expect(r.entries).toEqual([]);
  });

  it('says why rather than answering with an empty list', async () => {
    const r = await pipeline({ llm: new Reads(byProfit) }).run(randomUUID(), priya, 'Rank my accounts by gross profit', 'c1');
    expect(r.outcome).toBe('unsupported');
    expect(r.answer?.written ?? '').toContain('Pricing feed');
    expect(r.answer?.written ?? '').not.toMatch(/\$\d/);
  });

  it('refuses a held list re-sorted by profit the same way', async () => {
    const p = pipeline({ llm: new Reads({ intent: 'portfolio', portfolioView: 'largest', requiresClarification: false }) });
    const session = randomUUID();
    const first = await p.run(session, priya, 'What are my largest accounts?', 'c1');
    expect(first.outcome).toBe('answered');
    const r = await p.run(session, priya, 'sort those by gross profit', 'c2');
    expect(r.outcome).toBe('unsupported');
    expect(r.answer?.written ?? '').toContain('Pricing feed');
  });

  it('names no account as the largest by profit', async () => {
    const r = await pipeline({ llm: new Reads({ intent: 'portfolio', portfolioView: 'largest', requiresClarification: false }) }).run(
      randomUUID(),
      priya,
      'Who is my largest account by gross profit?',
      'c1',
    );
    expect(r.answer?.written ?? '').not.toContain('by gross profit in the last 12 months');
  });

  it('still ranks by gross profit with the Pricing feed', async () => {
    expect(dana.allowedCategories).toContain('Pricing');
    const r = await router(new MockDataProvider(), new CacheService()).runPortfolio({ scope: dana, view: 'largest_gp' });
    expect(r.entries.length).toBeGreaterThan(0);
  });
});
