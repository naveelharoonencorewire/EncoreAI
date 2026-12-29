import { describe, it, expect } from 'vitest';
import type { QuietRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService, scopeHash } from '../src/cache/cache.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// two reps with the same live book and different dormant accounts would share a cached list naming the dormant ones of only one of them

const dana = scopeFromToken('dana');
const live = dana.custIds.filter((id) => id !== 184);
const withDormant = { ...dana, custIds: live, unansweredCustIds: [184] };
const without = { ...dana, custIds: live, unansweredCustIds: [] };

class OneStopped extends MockDataProvider {
  override async getQuietBetween(): Promise<QuietRow[]> {
    return [{ custId: 184, name: 'Singleton Company', onRecord: 30_000, inSpan: -10_000, before: 40_000, lastDay: '2024-05-15' }];
  }
}

describe('the dormant accounts a rep is assigned', () => {
  it('are part of what keys a cached answer', () => {
    expect(scopeHash(withDormant)).not.toBe(scopeHash(without));
    expect(scopeHash(withDormant)).toBe(scopeHash({ ...withDormant, unansweredCustIds: [184] }));
  });

  it('never reach a rep without them through a list cached for one with them', async () => {
    const tools = router(new OneStopped(), new CacheService());
    const first = await tools.runPortfolio({ scope: withDormant, view: 'stopped' });
    expect(first.entries.map((e) => e.name)).toEqual(['Singleton Company']);
    const second = await tools.runPortfolio({ scope: without, view: 'stopped' });
    expect(second.entries).toEqual([]);
  });

  it('start a fresh conversation state when they change, as the live book does', () => {
    const store = new ConversationStateStore();
    const held = store.getOrCreate('s', withDormant);
    held.pendingSources = [{ name: 'held', url: 'https://example.com' }];
    store.save(held);
    expect(store.getOrCreate('s', withDormant).pendingSources).toHaveLength(1);
    expect(store.getOrCreate('s', without).pendingSources ?? []).toHaveLength(0);
  });
});
