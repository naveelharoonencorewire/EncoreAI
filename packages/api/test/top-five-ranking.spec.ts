import { describe, it, expect } from 'vitest';
import { asksForRanked } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// their ranking mixes every category into one ordered list, and with the briefing on the narrative rows nothing else reads it

const scope = scopeFromToken('dana');
const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };

describe('asking what to raise reads their ranking, asking for a briefing does not', () => {
  it('knows the ways a rep asks for the ranked list', () => {
    for (const said of [
      'what are the top 5 things I should speak to them about',
      'top three things to raise with Williams Collective',
      'what should I raise with them',
      'what should I talk to them about',
      'what are their priorities',
      'the most important things for this account',
    ]) {
      expect(asksForRanked(said), said).toBe(true);
    }
  });

  it('leaves a plain briefing alone', () => {
    for (const said of [
      'brief me on Williams Collective',
      'give me their briefing',
      'how are they doing',
      'what did they buy by product category',
    ]) {
      expect(asksForRanked(said), said).toBe(false);
    }
  });

  it('serves the ranking when the question asked for it', async () => {
    const b = await router().run({ tool: 'GetCustomerBriefing', customer: williams, category: null, scope, ranked: true });
    expect(b.whispers.length).toBeGreaterThan(0);
    // the ranking crosses categories, which is the whole reason it is not the Revenue feed
    expect(b.whispers.every((w) => w.category === 'Briefing')).toBe(false);
  });

  it('serves the narrative when it did not', async () => {
    const b = await router().run({ tool: 'GetCustomerBriefing', customer: williams, category: null, scope });
    expect(b.whispers.every((w) => w.category === 'Briefing')).toBe(true);
  });

  // a rep asking for five gets five, where the ranked briefing cuts at three
  it('gives the number the rep asked for', async () => {
    const b = await router().run({ tool: 'GetCustomerBriefing', customer: williams, category: null, scope, ranked: true, topN: 5 });
    expect(b.whispers.length).toBeLessThanOrEqual(5);
    expect(b.whispers.length).toBeGreaterThan(3);
  });
});
