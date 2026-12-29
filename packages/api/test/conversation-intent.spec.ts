import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a reply to the rep's words alone is logged as itself, so intent reports never count small talk as the answer before it

describe('a reply made with no model and no tool', () => {
  it.each(['how you doin', "what's your name?", 'hello nudge'])('is logged as conversation after an answer: %s', async (text) => {
    const state = new ConversationStateStore();
    const scope = scopeFromToken('dana');
    const session = randomUUID();
    const p = pipeline({ state });
    const first = await p.run(session, scope, 'What should I talk to Williams Collective about?', 'c1');
    expect(first.intent).toBe('customer_briefing');
    const r = await p.run(session, scope, text, 'c1');
    expect(r.tool).toBeNull();
    expect(r.intent).toBe('conversation');
    expect(state.getOrCreate(session, scope).lastIntent).toBe('customer_briefing');
  });
});
