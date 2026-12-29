import { describe, it, expect } from 'vitest';
import { GREETING, IDENTITY_ANSWER, PLEASANTRY, SIGN_OFF } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { ConversationStateStore } from '../src/conversation/state.store';
import { pipeline } from './support/pipeline';

// a turn answered without the model never classifies, so an offer left by the answer before it would be stacked under it as a yes

async function afterAnOffer(session: string) {
  const state = new ConversationStateStore();
  const p = pipeline({ state });
  await p.run(session, scopeFromToken('dana'), 'Any operations issues with Williams Collective?', 'c1');
  await p.run(session, scopeFromToken('dana'), 'more', 'c2');
  expect(state.getOrCreate(session, scopeFromToken('dana')).pendingFollowUp?.length ?? 0).toBeGreaterThan(0);
  return { p, state };
}

describe('a turn answered without the model drops the offer the answer before it made', () => {
  const cases: [string, string][] = [
    ['hi', GREETING],
    ['who are you', IDENTITY_ANSWER],
    ['how are you', PLEASANTRY],
    ["that's all", SIGN_OFF],
  ];

  for (const [text, words] of cases) {
    it(`answers "${text}" with its own words and nothing stacked under them`, async () => {
      const { p } = await afterAnOffer(`offer-${text}`);
      const r = await p.run(`offer-${text}`, scopeFromToken('dana'), text, 'c3');
      expect(r.answer?.written).toBe(words);
      expect(r.tool).toBeNull();
    });
  }

  it('leaves no offer behind for a later yes to take', async () => {
    const { p, state } = await afterAnOffer('offer-then-yes');
    await p.run('offer-then-yes', scopeFromToken('dana'), 'hi', 'c3');
    expect(state.getOrCreate('offer-then-yes', scopeFromToken('dana')).pendingFollowUp ?? []).toHaveLength(0);
  });
});
