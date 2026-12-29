import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { MONTHLY_FEED_TITLE, type Classification, type IntentName } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ASKS_FOR_MONTHLY_WHISPERS } from '../src/pipeline/words';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// "top 3 monthly concerns" went to the general briefing, or to the month figures with nothing saying the Monthly feed was empty

describe('words asking for monthly concerns', () => {
  it('are told from monthly sales', () => {
    for (const q of [
      'what are my top 3 monthly concerns for customer BUTLER TOOL INC?',
      'any monthly issues for them?',
      'show me the monthly whispers',
      'what are the monthly red flags',
      'provide me with a monthly review of 151 Foods LLC',
    ])
      expect(ASKS_FOR_MONTHLY_WHISPERS.test(q), q).toBe(true);
    for (const q of ['what are their monthly sales', 'what are my top 3 concerns for them'])
      expect(ASKS_FOR_MONTHLY_WHISPERS.test(q), q).toBe(false);
  });
});

function readsAs(intent: IntentName, customerName: string): FakeLlmProvider {
  return new (class extends FakeLlmProvider {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      return {
        ...c,
        intent,
        recommendedTool: intent === 'customer_briefing' ? 'GetCustomerBriefing' : 'GetPeriodSales',
        requiresClarification: false,
        alsoAsked: [],
        entities: { ...c.entities, customerName },
      };
    }
  })();
}

describe('monthly concerns asked of an account', () => {
  for (const intent of ['customer_briefing', 'monthly'] as const) {
    it(`answers the month figures and the Monthly feed when the model reads it as ${intent}`, async () => {
      const r = await pipeline({ llm: readsAs(intent, 'Williams Collective') }).run(
        randomUUID(),
        scopeFromToken('dana'),
        'what are my top 3 monthly concerns for Williams Collective?',
        randomUUID(),
      );
      expect(r.intent).toBe('monthly');
      expect(r.tool).toBe('GetPeriodSales');
      expect(r.answer?.written).toContain(MONTHLY_FEED_TITLE);
      expect(r.answer?.written).not.toContain('There are no monthly whispers');
    });
  }

  it('says there are none, then gives the month figures, where the account holds no Monthly whispers', async () => {
    const r = await pipeline({ llm: readsAs('customer_briefing', 'Hollis Partners') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'what are my top 3 monthly concerns for Hollis Partners?',
      randomUUID(),
    );
    expect(r.answer?.written).toContain('There are no monthly whispers for Hollis Partners, so here are their figures for the month.');
    expect(r.tool).toBe('GetPeriodSales');
    expect(r.answer?.written).toContain('Sales in the last month');
  });
});
