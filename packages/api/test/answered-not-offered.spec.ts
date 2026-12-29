import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, FollowUp } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a half of the question the answer already shows is never offered under it as something still to pull up

class Reads extends FakeLlmProvider {
  constructor(private readonly shape: Partial<Classification>) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      requiresClarification: false,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: 'Williams Collective' },
      ...this.shape,
    };
  }
}

function ask(shape: Partial<Classification>, text: string) {
  const llm = new Reads(shape);
  const p = pipeline({ llm });
  return p.run(randomUUID(), scopeFromToken('dana'), text, 'c1');
}

const MARGIN = "What's Williams Collective's gross margin this year, and how does it compare with last year?";

describe('a margin answer with the year before on screen', () => {
  for (const also of [[{ intent: 'trend_facts' }], [{ intent: 'revenue_facts', focus: 'margin' }]] as FollowUp[][]) {
    it(`offers nothing after it when the classifier also read ${also[0].intent}${also[0].focus ? ` ${also[0].focus}` : ''}`, async () => {
      const r = await ask({ intent: 'revenue_facts', focus: 'margin', alsoAsked: also }, MARGIN);
      expect(r.tool).toBe('GetRevenueSummary');
      expect(r.answer?.written ?? '').toMatch(/Previous year gross margin/);
      expect(r.answer?.written ?? '').not.toMatch(/You also asked/);
      expect(r.outcome).toBe('answered');
    });
  }

  it('answers the sales under the margin when the rep named sales beside it', async () => {
    const r = await ask(
      { intent: 'revenue_facts', focus: 'margin', alsoAsked: [{ intent: 'trend_facts' }] },
      "What's Williams Collective's gross margin, and how do their sales compare with last year?",
    );
    expect(r.answer?.written ?? '').toMatch(/Year-over-year change/);
    expect(r.answer?.written ?? '').not.toMatch(/You also asked/);
  });
});

describe('top items and what dropped off, asked together', () => {
  it('shows the items they stopped buying under the top items rather than offering them', async () => {
    const r = await ask(
      { intent: 'item_facts', itemView: 'top', itemSort: 'sales', alsoAsked: [{ intent: 'item_facts', itemView: 'lapsed' }] },
      "What are Williams Collective's top 5 products, and has anything dropped off?",
    );
    expect(r.tool).toBe('GetCustomerItems');
    expect(r.answer?.written ?? '').not.toMatch(/You also asked/);
    expect(r.outcome).toBe('answered');
    expect((r.answer?.written ?? '').split('## ').length).toBeGreaterThan(2);
  });
});
