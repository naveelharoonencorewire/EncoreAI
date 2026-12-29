import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { RECOMMEND_TOOL } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// the spoken model reaches for the recommend tool on a call preparation question on some runs, and the rep must hear the same answer whichever it calls

const ASKED =
  'Give me three questions to ask Williams Collective on my next sales call and three actions I should take afterwards. Keep the account facts apart from your suggestions.';

function voice(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
}

async function ask(name: string): Promise<{ served: string | null | undefined; intent: string | null | undefined; written: string }> {
  const out = await voice().executeToolCall(
    scopeFromToken('dana'),
    { callId: randomUUID(), sessionId: 's', name, arguments: { customerName: 'Williams Collective', asked: ASKED, heard: ASKED } },
    randomUUID(),
  );
  return { served: out.served, intent: out.intent, written: out.result.written ?? '' };
}

describe('questions and actions for a call, by voice', () => {
  it('is answered from the briefing when the model calls the recommend tool', async () => {
    const r = await ask(RECOMMEND_TOOL);
    expect(r.intent).toBe('customer_briefing');
    expect(r.served).toBe('GetCustomerBriefing');
  });

  it('is answered from the briefing when the model calls the pricing tool after a pricing review', async () => {
    const r = await ask('GetPricingRisk');
    expect(r.intent).toBe('customer_briefing');
    expect(r.served).toBe('GetCustomerBriefing');
  });

  it('gives the same answer as calling the briefing', async () => {
    const [viaRecommend, viaBriefing] = await Promise.all([ask(RECOMMEND_TOOL), ask('GetCustomerBriefing')]);
    expect(viaRecommend.written).toBe(viaBriefing.written);
  });
});
