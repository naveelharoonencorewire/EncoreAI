import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, IntentName } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ClassificationService } from '../src/classification/classification.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// "how are sales trending" asks for the account's figures over time, which the model reads as the trend whispers on the word trending

class Misroutes extends FakeLlmProvider {
  constructor(private readonly intent: IntentName) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: this.intent,
      recommendedTool: 'GetWhispersByCategory',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      entities: { ...c.entities, customerName: 'Williams Collective' },
    };
  }
}

const STATE = { sessionId: 's', tenantId: 't', userId: 'u', activeCustomer: null } as unknown as Parameters<
  ClassificationService['classify']
>[1];

async function routed(text: string): Promise<Classification> {
  return (await new ClassificationService(new Misroutes('trending')).classify(text, STATE)).classification;
}

describe('how sales are trending', () => {
  it.each([
    'How are sales trending for Williams Collective?',
    'how is Williams Collective trending',
    'How have their sales trended this year?',
    'how are they trending',
  ])('is the trend figures, not the trend whispers: %s', async (text) => {
    const c = await routed(text);
    expect(c.intent).toBe('trend_facts');
    expect(c.recommendedTool).toBe('GetCustomerTrend');
  });

  it.each(['What are their trend whispers?', 'how are the trend whispers for Williams Collective looking', 'what is trending for them'])(
    'leaves the trend whispers where they were asked for: %s',
    async (text) => {
      expect((await routed(text)).intent).toBe('trending');
    },
  );

  it('answers with the trend figures end to end', async () => {
    const r = await pipeline({ llm: new Misroutes('trending') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'How are sales trending for Williams Collective?',
      'c1',
    );
    expect(r.intent).toBe('trend_facts');
    expect(r.tool).toBe('GetCustomerTrend');
    expect(r.outcome).toBe('answered');
  });
});
