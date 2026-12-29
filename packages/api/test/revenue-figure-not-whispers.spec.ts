import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { asksTheRevenueFigure } from '../src/pipeline/words';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the live model sends "what is the revenue for X" to the revenue whispers about as often as to the summary

describe('a question asking the revenue figure', () => {
  it('is told from a question about growing the revenue', () => {
    for (const q of [
      'What is the revenue for ADVANCED SOLAR HEATI?',
      'What is the revenue for AMERIMAX HOME PRODUCTS INC.?',
      "what's their revenue",
      'how much revenue is Williams Collective',
      'what were the sales for Williams Collective',
    ])
      expect(asksTheRevenueFigure(q), q).toBe(true);
    for (const q of [
      'What are the revenue whispers for Williams Collective?',
      'What is the revenue opportunity for Williams Collective?',
      'How can I grow revenue with Williams Collective?',
      'What revenue could I win from them?',
      'Where is the upside on revenue?',
    ])
      expect(asksTheRevenueFigure(q), q).toBe(false);
  });
});

function readsAsWhispers(): FakeLlmProvider {
  return new (class extends FakeLlmProvider {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      return {
        ...c,
        intent: 'revenue',
        recommendedTool: 'GetWhispersByCategory',
        requiresClarification: false,
        entities: { ...c.entities, customerName: 'Williams Collective' },
      };
    }
  })();
}

describe('asked of an account', () => {
  it('answers the revenue summary when the model reads it as the opportunity whispers', async () => {
    const r = await pipeline({ llm: readsAsWhispers() }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'What is the revenue for Williams Collective?',
      randomUUID(),
    );
    expect(r.intent).toBe('revenue_facts');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
  });

  it('keeps the whispers when the words ask for them', async () => {
    const r = await pipeline({ llm: readsAsWhispers() }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'What are the revenue whispers for Williams Collective?',
      randomUUID(),
    );
    expect(r.intent).toBe('revenue');
  });
});
