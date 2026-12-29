import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { PORTFOLIO_VIEWS, VIEW_FEED, viewAllowed, WHISPER_CATEGORIES } from '@nudge/shared';
import type { Classification, PermissionScope, PortfolioView } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// order counts and returns are withheld on each account without the Operations feed, so the book must not rank by them either

const dana = scopeFromToken('dana');
const without = (feed: string): PermissionScope => ({ ...dana, allowedCategories: dana.allowedCategories.filter((c) => c !== feed) });
const noOperations = without('Operations');

class Reads extends FakeLlmProvider {
  constructor(private readonly view: PortfolioView) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'portfolio',
      portfolioView: this.view,
      requiresClarification: false,
      missingRequiredFields: [],
    } as Classification;
  }
}

describe('each book view needs the feed its figures sit in on each account', () => {
  it('names a feed for every view, and only feeds a login can carry', () => {
    for (const view of PORTFOLIO_VIEWS) {
      expect(view in VIEW_FEED, view).toBe(true);
      const feed = VIEW_FEED[view];
      if (feed) expect(WHISPER_CATEGORIES).toContain(feed);
    }
    expect(VIEW_FEED.returns).toBe('Operations');
    expect(VIEW_FEED.orders_up_sales_down).toBe('Operations');
    expect(VIEW_FEED.one_order).toBe('Operations');
    expect(VIEW_FEED.largest_gp).toBe('Pricing');
    expect(VIEW_FEED.margin_down).toBe('Pricing');
  });

  it('allows a view only with Revenue and its own feed, for every view and every feed taken away', () => {
    for (const view of PORTFOLIO_VIEWS) {
      expect(viewAllowed(view, dana.allowedCategories), view).toBe(true);
      for (const feed of WHISPER_CATEGORIES) {
        const expected = feed !== 'Revenue' && feed !== VIEW_FEED[view];
        expect(viewAllowed(view, without(feed).allowedCategories), `${view} without ${feed}`).toBe(expected);
      }
    }
  });

  it.each(['returns', 'orders_up_sales_down', 'one_order'] as const)('serves no rows for %s without Operations', async (view) => {
    const r = await router(new MockDataProvider(), new CacheService()).runPortfolio({ scope: noOperations, view });
    expect(r.entries).toEqual([]);
  });

  it.each([
    ['returns', 'Returns sit in the Operations feed'],
    ['orders_up_sales_down', 'Order counts sit in the Operations feed'],
    ['one_order', 'Order counts sit in the Operations feed'],
  ] as const)('says which feed %s needs rather than answering with an empty list', async (view, said) => {
    const r = await pipeline({ llm: new Reads(view) }).run(randomUUID(), noOperations, 'Rank my accounts', 'c1');
    expect(r.outcome).toBe('unsupported');
    expect(r.answer?.written ?? '').toContain(said);
  });

  it('still ranks those views for a login with Operations', async () => {
    const r = await pipeline({ llm: new Reads('returns') }).run(randomUUID(), dana, 'Which accounts return the most?', 'c1');
    expect(r.outcome).not.toBe('unsupported');
  });
});
