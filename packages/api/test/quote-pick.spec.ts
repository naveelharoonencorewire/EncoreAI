import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksWhichQuoteFirst, quoteOrderIn, QUOTE_ORDER_OPTIONS, QUOTE_ORDER_QUESTION } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { QuoteRow } from '../src/data/data-provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// which of one account's quotes to chase first has no order in their feed, so the rep picks largest or oldest and the answer leads with that one

describe('the words', () => {
  it('hears which quote first and the order said', () => {
    expect(asksWhichQuoteFirst("Which of Daniels International's open quotes should I follow up on first?")).toBe(true);
    expect(asksWhichQuoteFirst('What are my top 5 open quotes by value?')).toBe(false);
    expect(quoteOrderIn('Largest first')).toBe('largest');
    expect(quoteOrderIn('oldest first')).toBe('oldest');
    expect(quoteOrderIn('Which of their quotes should I chase first?')).toBeNull();
  });
});

// a small quote quoted long ago and a large one quoted recently on one account, so the two orders lead with different quotes
class TwoQuotes extends MockDataProvider {
  override async getOpenQuotes(): Promise<QuoteRow[]> {
    return [
      { id: 1, custId: 1, name: 'Williams Collective', value: 4_000, quotedOn: '2025-01-10', text: '' },
      { id: 2, custId: 1, name: 'Williams Collective', value: 52_000, quotedOn: '2025-05-20', text: '' },
      { id: 3, custId: 165, name: 'Hollis Partners', value: 90_000, quotedOn: '2024-12-01', text: '' },
    ];
  }
}

class ReadsQuotes extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    const named = /williams/i.test(req.text) ? 'Williams Collective' : c.entities.customerName;
    return {
      ...c,
      intent: 'operations',
      requiresClarification: false,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: named },
    };
  }
}

const ASK = 'Which open quotes for Williams Collective should I follow up on first?';

describe('which of one account quotes first', () => {
  it('asks largest or oldest, then leads with the oldest when that is the reply', async () => {
    const p = pipeline({ llm: new ReadsQuotes(), data: new TwoQuotes() });
    const session = randomUUID();
    const first = await p.run(session, scopeFromToken('dana'), ASK, 'c1');
    expect(first.outcome).toBe('clarify');
    expect(first.clarificationQuestion).toBe(QUOTE_ORDER_QUESTION);
    expect(first.clarificationOptions).toEqual(QUOTE_ORDER_OPTIONS);
    const second = await p.run(session, scopeFromToken('dana'), 'Oldest first', 'c2');
    expect(second.outcome).toBe('answered');
    const w = second.answer?.written ?? '';
    expect(w).toContain('## Williams Collective - open quotes, oldest first');
    expect(w).toContain('**Follow up first:** the $4,000 quote from 2025-01-10, the one open longest.');
    expect(w).not.toContain('Hollis Partners');
  });

  it('skips the ask when the question already says largest', async () => {
    const r = await pipeline({ llm: new ReadsQuotes(), data: new TwoQuotes() }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'Which open quotes for Williams Collective should I follow up on first, largest first?',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toContain('**Follow up first:** the $52,000 quote from 2025-05-20, the largest of their open quotes.');
  });
});
