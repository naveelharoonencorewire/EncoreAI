import { describe, it, expect } from 'vitest';
import type { PermissionScope } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// a rep without the Revenue feed is served no sales figure from any whole-book view, the range of amounts included

function withoutRevenue(): PermissionScope {
  const s = scopeFromToken('priya');
  return { ...s, allowedCategories: s.allowedCategories.filter((c) => c !== 'Revenue') };
}

describe('accounts with sales between two amounts', () => {
  it('lists accounts for a rep who holds the Revenue feed', async () => {
    const tools = router();
    const r = await tools.runPortfolio({
      scope: scopeFromToken('priya'),
      view: 'sales_between',
      amounts: { min: 0, minIncluded: true, max: null, maxIncluded: false, said: 'over $0' },
    });
    expect(r.entries.length).toBeGreaterThan(0);
  });

  it('lists nothing for a rep without it, over the default 12 months', async () => {
    const tools = router();
    const r = await tools.runPortfolio({
      scope: withoutRevenue(),
      view: 'sales_between',
      amounts: { min: 0, minIncluded: true, max: null, maxIncluded: false, said: 'over $0' },
    });
    expect(r.entries).toEqual([]);
  });

  it('lists nothing for a rep without it, over days the rep named', async () => {
    const tools = router();
    const r = await tools.runPortfolio({
      scope: withoutRevenue(),
      view: 'sales_between',
      amounts: { min: 0, minIncluded: true, max: null, maxIncluded: false, said: 'over $0' },
      range: { from: '2024-07-01', to: '2025-06-30', said: 'the last 12 months' },
    });
    expect(r.entries).toEqual([]);
  });
});
