import { describe, it, expect } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';
import { TOPIC_GAPS } from '@nudge/shared';
import { router } from './support/pipeline';

function service(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
}

const call = (name: string, args: Record<string, string>): ReturnType<RealtimeService['executeToolCall']> =>
  service().executeToolCall(
    scopeFromToken('dana'),
    { sessionId: 's', callId: 'c1', name, arguments: { customerName: 'Williams Collective', ...args } },
    'corr',
  );

describe('a voice result declares what it does not contain', () => {
  it('names the pricing gaps beside the pricing whispers, which is where SPA questions land', async () => {
    // voice has no classifier, so the gap cannot come from the question and has to come from the result
    const r = await call('GetWhispersByCategory', { category: 'Pricing' });
    const text = (r.result.notCovered ?? []).join(' ');
    expect(text).toContain(TOPIC_GAPS.spa_arrangement.asked);
    expect(text).toContain(TOPIC_GAPS.price_overrides.asked);
  });

  // net profit is held since their profitability table is read, and a margin answer disowning it would sit under a whisper stating it
  it('names no gap beside a margin answer, since net profit is held', async () => {
    const r = await call('GetRevenueSummary', { focus: 'margin' });
    expect(r.result.notCovered).toBeUndefined();
  });

  it('says nothing on a result with no adjacent gap', async () => {
    const r = await call('GetCustomerTrend', {});
    expect(r.result.notCovered).toBeUndefined();
  });

  it('does not attach gaps to a revenue category answer, which would be noise', async () => {
    const r = await call('GetWhispersByCategory', { category: 'Revenue' });
    expect(r.result.notCovered).toBeUndefined();
  });
});

describe('the voice instructions', () => {
  it('tell the model the notCovered list is authoritative', () => {
    const instructions = buildRealtimeInstructions('en');
    expect(instructions).toContain('notCovered');
    expect(instructions).toContain(TOPIC_GAPS.spa_arrangement.asked);
  });
});
