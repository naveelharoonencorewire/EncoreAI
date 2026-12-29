import { describe, expect, it } from 'vitest';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the classifier now and then asks which customer of a question that names one of theirs whole, and names no customer, so the ask had nothing to pick

const scope = scopeFromToken('dana');

class AsksWhichCustomer extends FakeLlmProvider {
  constructor(private readonly asked: string) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (req.text !== this.asked) return c;
    const name = /How is (.+) doing\?/.exec(req.text)?.[1] ?? '';
    return {
      ...c,
      intent: 'clarification_required',
      confidence: 0.86,
      entities: { ...c.entities, customerName: null },
      clarificationQuestion: `Which customer account do you mean by ${name}?`,
    };
  }
}

describe('a question naming one of their accounts that the model asks about', () => {
  it('takes the account named whole, in capitals as in the book', async () => {
    const asked = 'How is WILLIAMS COLLECTIVE doing?';
    const r = await pipeline({ classifierLlm: new AsksWhichCustomer(asked) }).run('w1', scope, asked, 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe('What would you like to know about Williams Collective?');
    expect(r.clarificationOptions).toContain('Briefing');
  });

  it('keeps asking when the words name none of their accounts', async () => {
    const asked = 'How is Bob Smith doing?';
    const r = await pipeline({ classifierLlm: new AsksWhichCustomer(asked) }).run('w2', scope, asked, 'c1');
    expect(r.clarificationQuestion).toBe('Which customer account do you mean by Bob Smith?');
    expect(r.clarificationOptions).toEqual([]);
  });
});
