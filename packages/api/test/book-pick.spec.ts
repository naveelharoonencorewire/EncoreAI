import { describe, it, expect } from 'vitest';
import { asksForAPriority, BOOK_PICK_OPTION, BOOK_PICK_QUESTION, picksAcrossTheBook } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a priority asked with no account has an answer across the book too, so it is offered beside which customer and taken as the call list

const ASK = 'What is the most important thing I do this week?';

// read the way the live classifier read it, a briefing with no account named
class NoAccount extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    if (req.text !== ASK) return c;
    return {
      ...c,
      intent: 'customer_briefing',
      requiresClarification: true,
      missingRequiredFields: ['customerName'],
      clarificationQuestion: 'Which customer would you like?',
      entities: { ...c.entities, customerName: null },
    } as Classification;
  }
}

describe('the words', () => {
  it('hears a priority and the reply taking the book', () => {
    expect(asksForAPriority(ASK)).toBe(true);
    expect(asksForAPriority('Brief me on the account')).toBe(false);
    expect(picksAcrossTheBook(BOOK_PICK_OPTION)).toBe(true);
    expect(picksAcrossTheBook('you pick')).toBe(true);
    expect(picksAcrossTheBook('Williams Collective')).toBe(false);
  });
});

describe('the pipeline', () => {
  it('offers the book-wide pick beside which customer', async () => {
    const r = await pipeline({ llm: new NoAccount() }).run('a02', scopeFromToken('dana'), ASK, 'c1');
    expect(r.outcome).toBe('clarify');
    expect(r.clarificationQuestion).toBe(BOOK_PICK_QUESTION);
    expect(r.clarificationOptions).toEqual([BOOK_PICK_OPTION]);
  });

  it('answers the pick with the accounts to call first', async () => {
    const p = pipeline({ llm: new NoAccount() });
    await p.run('a02', scopeFromToken('dana'), ASK, 'c1');
    const r = await p.run('a02', scopeFromToken('dana'), BOOK_PICK_OPTION, 'c1');
    expect(r.tool).toBe('GetPortfolio');
    expect(r.answer?.written ?? '').toContain('## the accounts to call first');
  });

  it('still takes an account named in reply', async () => {
    const p = pipeline({ llm: new NoAccount() });
    await p.run('a02', scopeFromToken('dana'), ASK, 'c1');
    const r = await p.run('a02', scopeFromToken('dana'), 'Williams Collective', 'c1');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });
});
