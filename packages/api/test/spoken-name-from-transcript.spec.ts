import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { RealtimeService } from '../src/realtime/realtime.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// the spoken model can write a company the rep never said while the transcript of the same audio names one of theirs a letter out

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

async function call(customerName: string, heard: string) {
  return voice().executeToolCall(
    scopeFromToken('dana'),
    { callId: randomUUID(), sessionId: randomUUID(), name: 'GetRevenueSummary', arguments: { customerName, heard } },
    randomUUID(),
  );
}

describe('a spoken call naming an account the transcript does not', () => {
  it('answers about the account the transcript names, a letter out', async () => {
    const out = await call('Greentech Engineering', 'How many items does Holis Partners buy?');
    expect(out.customerName).toBe('Hollis Partners');
    expect(out.result.outcome).toBe('answered');
  });

  it('keeps the account the call names when it is one of theirs', async () => {
    const out = await call('Williams Collective', 'How many items does Williams Collective buy?');
    expect(out.customerName).toBe('Williams Collective');
  });

  it('takes nothing from a transcript naming none of their accounts', async () => {
    const out = await call('Greentech Engineering', 'How many items does Greentech Engineering buy?');
    expect(out.customerName ?? null).toBeNull();
  });
});
