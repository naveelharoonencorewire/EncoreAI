import { describe, it, expect } from 'vitest';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the model can read "Let's look at Hidalgo" as needing clarification with nothing in the account slot
class ReadsNoName extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (/^let's look at/i.test(req.text)) {
      // the name can also come back in the slot with the same clarification, so both shapes are covered
      const slot = /in the slot/i.test(req.text) ? req.text.replace(/^let's look at\s+|\s+in the slot$/gi, '') : null;
      return {
        ...c,
        intent: 'clarification_required',
        requiresClarification: true,
        clarificationQuestion: 'Do you want to look at it as the customer account, or compare the two?',
        entities: { ...c.entities, customerName: slot },
      };
    }
    return c;
  }
}

describe('one word naming an account the model did not read', () => {
  it('briefs the account named rather than asking which', async () => {
    const p = pipeline({ llm: new ReadsNoName() });
    const scope = scopeFromToken('dana');
    await p.run('w1', scope, 'Give me a briefing on Williams Collective', 'c1');
    const r = await p.run('w1', scope, "Let's look at Singleton", 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.intent).toBe('customer_briefing');
    expect(r.resolvedCustomerName).toBe('Singleton Company');
  });

  it('briefs it when the model put the name in the slot and asked back anyway', async () => {
    const p = pipeline({ llm: new ReadsNoName() });
    const scope = scopeFromToken('dana');
    await p.run('w4', scope, 'Give me a briefing on Williams Collective', 'c1');
    const r = await p.run('w4', scope, "Let's look at Singleton in the slot", 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBe('Singleton Company');
  });

  it('still asks when the word is no account of theirs', async () => {
    const p = pipeline({ llm: new ReadsNoName() });
    const scope = scopeFromToken('dana');
    await p.run('w2', scope, 'Give me a briefing on Williams Collective', 'c1');
    const r = await p.run('w2', scope, "Let's look at Zanzibar", 'c2');
    expect(r.outcome).toBe('clarify');
  });
});
