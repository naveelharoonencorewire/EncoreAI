import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { RealtimeService } from '../src/realtime/realtime.service';
import { buildRealtimeInstructions } from '../src/realtime/realtime.tools';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// a briefing's figures are whole sentences, and a model told every entry is "Label: value" refuses to quote them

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

describe('a spoken briefing hands over figures the rules say it may quote', () => {
  it('serves its figures as whole sentences', async () => {
    const { result } = await voice().executeToolCall(
      scopeFromToken('dana'),
      {
        callId: randomUUID(),
        sessionId: 's',
        name: 'GetCustomerBriefing',
        arguments: { customerName: 'Williams Collective', asked: 'Brief me on Williams Collective before I call them.' },
      },
      randomUUID(),
    );
    expect(result.outcome).toBe('answered');
    expect(result.figures.some((f) => /\$[\d,]+/.test(f) && !/^[^:]+: /.test(f))).toBe(true);
  });

  it('tells the model a sentence in the list is a figure it holds', () => {
    const rules = buildRealtimeInstructions('en');
    expect(rules).toContain('FIGURES ARE COPIED, NEVER COMPOSED');
    expect(rules).not.toContain('each entry written "Label: value"');
    expect(rules).toContain('or as a whole sentence');
  });
});
