import { describe, it, expect } from 'vitest';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { asksWhatYouWouldDo } from '../src/pipeline/words';
import { pipeline } from './support/pipeline';

// asked what it would do in the rep's place straight after a list, Nudge takes the top of that list and says why, without asking which customer

// the live model reads the question as needing an account and asks for one, which is what the list on screen has to overturn
class AsksWhichCustomer extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (/\bwould you\b/i.test(req.text))
      return {
        ...c,
        intent: 'clarification_required',
        requiresClarification: true,
        clarificationQuestion: 'Which customer or account are you asking about, and what would you like to do with them?',
        entities: { ...c.entities, customerName: null },
      };
    return c;
  }
}

describe('what would you do in my place', () => {
  it('reads the rep asking Nudge to choose, and leaves a question about the account in play alone', () => {
    for (const asked of ['If you were me what would you do?', 'what would you do', 'where would you start?', 'What do you recommend?'])
      expect(asksWhatYouWouldDo(asked), asked).toBe(true);
    for (const asked of ['what would you do about their margin', 'If you were me, what would you say to them?', 'what did they buy'])
      expect(asksWhatYouWouldDo(asked), asked).toBe(false);
  });

  it('takes the top of the list just shown and recommends for it, saying which and why', async () => {
    const p = pipeline({ classifierLlm: new AsksWhichCustomer() });
    const s = scopeFromToken('dana');
    const list = await p.run('top', s, 'What are my largest accounts?', 'c1');
    expect(list.intent).toBe('portfolio');
    const first =
      list.answer?.written
        .split('\n')
        .find((l) => l.startsWith('- '))
        ?.slice(2)
        .split(' (')[0] ?? '';
    expect(first.length).toBeGreaterThan(0);
    const r = await p.run('top', s, 'If you were me what would you do?', 'c2');
    expect(r.outcome).toBe('answered');
    expect(r.clarificationQuestion).toBeNull();
    expect(r.resolvedCustomerName).toBe(first);
    expect(r.answer?.written.startsWith(`I'd start with ${first}, first on that list: `)).toBe(true);
  });

  it('asks which customer as before when no list is on screen', async () => {
    const p = pipeline({ classifierLlm: new AsksWhichCustomer() });
    const r = await p.run('none', scopeFromToken('dana'), 'If you were me what would you do?', 'c1');
    expect(r.outcome).toBe('clarify');
  });
});
