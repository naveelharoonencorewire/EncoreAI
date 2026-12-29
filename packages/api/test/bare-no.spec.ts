import { describe, expect, it } from 'vitest';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

const s = scopeFromToken('dana');

// the live model reads a bare misspelled name as needing an account, and its work reading then calls it a general question
class BareName extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): ReturnType<FakeLlmProvider['classify']> {
    const c = await super.classify(req);
    const named = /colective/i.test(req.text) ? 'wiliams colective' : null;
    return { ...c, intent: 'clarification_required', requiresClarification: true, entities: { ...c.entities, customerName: named } };
  }
  async workReading(): Promise<'work'> {
    return 'work';
  }
}

describe('a bare no is asked back, never refused or looked up', () => {
  it('after a briefing, asks which account was meant or what they want about it, with no model call', async () => {
    const p = pipeline();
    expect((await p.run('n1', s, 'brief me on Williams Collective', 'c1')).outcome).toBe('answered');
    for (const no of ['no', 'No.', 'nope']) {
      const r = await p.run('n1', s, no, 'c2');
      expect(r.outcome, no).toBe('clarify');
      expect(r.clarificationQuestion, no).toBe('Which account did you mean, or what would you like to know about Williams Collective?');
      expect(r.llmCalls, no).toEqual([]);
    }
  });

  it('to did you mean, asks which account was meant', async () => {
    const p = pipeline({ llm: new BareName() });
    expect((await p.run('n2', s, 'wiliams colective', 'c1')).clarificationQuestion).toMatch(/^Did you mean Williams Collective/);
    const r = await p.run('n2', s, 'no', 'c2');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe('Which account did you mean?');
    expect(r.llmCalls).toEqual([]);
  });

  it('to what they want about an account just settled, asks which account was meant or what they want about it', async () => {
    const p = pipeline({ llm: new BareName() });
    await p.run('n3', s, 'wiliams colective', 'c1');
    expect((await p.run('n3', s, 'yes', 'c2')).clarificationQuestion).toBe('What would you like to know about Williams Collective?');
    const r = await p.run('n3', s, 'no', 'c3');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe('Which account did you mean, or what would you like to know about Williams Collective?');
    expect(r.clarificationOptions).toEqual([]);
  });

  it('to an offer, drops the offer and asks what they want instead', async () => {
    const p = pipeline();
    const offered = await p.run('n4', s, 'which accounts have grown three months in a row?', 'c1');
    expect(offered.answer?.written).toContain('Say the word');
    const r = await p.run('n4', s, 'no', 'c2');
    expect(r.clarificationQuestion).toBe('Okay. What would you like to know instead?');
    const yes = await p.run('n4', s, 'yes', 'c3');
    expect(yes.intent).not.toBe('portfolio');
  });

  it('with nothing said before it, asks what they want', async () => {
    const r = await pipeline().run('n5', s, 'no', 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe('What would you like to know?');
  });

  it('leaves a no that names another account to that account', async () => {
    const r = await pipeline().run('n6', s, 'no, brief me on Hollis Partners', 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBe('Hollis Partners');
  });
});
