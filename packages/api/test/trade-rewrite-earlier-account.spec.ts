import { describe, it, expect } from 'vitest';
import { withoutNames, withTurnNote } from '@nudge/shared';
import { freshState } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { namesKeptOut } from '../src/pipeline/trade-turn';

// the live rewrite carried an account briefed earlier into a product question once the account had left play, and the account was asked about instead
describe('a trade question after an account was briefed and left play', () => {
  it('keeps every account the conversation has named out of the rewrite, so the product is what is asked', () => {
    const state = freshState('sola', scopeFromToken('dana'));
    withTurnNote(state, {
      turn: 1,
      asked: 'Brief me on Williams Collective',
      got: 'what to talk to them about',
      custId: 101,
      account: 'Williams Collective',
      said: '',
    });
    withTurnNote(state, {
      turn: 2,
      asked: 'Tell me about sola hd products',
      got: 'general trade knowledge',
      custId: null,
      account: null,
      said: '',
    });
    expect(state.activeCustomer).toBeNull();
    const names = namesKeptOut(state, [state.activeCustomer?.name, null, null]);
    const rewrite = withoutNames('Tell me more about the SolaHD UPS power systems for Williams Collective (Retrofitter)', names);
    expect(rewrite).toMatch(/SolaHD UPS power systems/);
    expect(rewrite).not.toMatch(/Williams/);
  });
});
