import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a bare "more" reads on the list or briefing just served, never one held from before another answer came between

describe('a page held from an earlier turn', () => {
  it('is not read on by a "more" after a briefing on an account', async () => {
    const state = new ConversationStateStore();
    const p = pipeline({ state });
    const scope = scopeFromToken('dana');
    const session = randomUUID();
    await p.run(session, scope, 'what has Williams Collective stopped buying', 'c1');
    const held = state.getOrCreate(session, scope);
    held.pendingBook = { view: 'largest', groupQuery: null, startAt: 6, turn: held.turnNo };
    await p.run(session, scope, 'brief me on Williams Collective', 'c2');
    const more = await p.run(session, scope, 'more', 'c3');
    expect(more.tool).not.toBe('GetPortfolio');
  });

  it('is still read on by the "more" straight after it', async () => {
    const state = new ConversationStateStore();
    const p = pipeline({ state });
    const scope = scopeFromToken('dana');
    const session = randomUUID();
    await p.run(session, scope, 'what has Williams Collective stopped buying', 'c1');
    const held = state.getOrCreate(session, scope);
    held.pendingBook = { view: 'largest', groupQuery: null, startAt: 6, turn: held.turnNo };
    held.pendingMore = null;
    const more = await p.run(session, scope, 'more', 'c2');
    expect(more.tool).toBe('GetPortfolio');
  });

  it('drops a briefing page once a turn about something else has been answered', async () => {
    const state = new ConversationStateStore();
    const p = pipeline({ state });
    const scope = scopeFromToken('dana');
    const session = randomUUID();
    await p.run(session, scope, 'brief me on Williams Collective', 'c1');
    const held = state.getOrCreate(session, scope);
    held.pendingPage = { category: null, startAt: 6, turn: held.turnNo };
    await p.run(session, scope, 'what has Williams Collective stopped buying', 'c2');
    expect(state.getOrCreate(session, scope).pendingPage).toBeNull();
  });
});
