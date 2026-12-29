import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { RealtimeToolCallRequest } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { voiceToolEvent } from '../src/realtime/realtime.controller';
import { buildTrace, REDACTED } from '../src/common/trace-payload';
import { scopeFromToken } from '../src/auth/permission';
import type { LlmCall } from '../src/common/llm-call-log';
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

const briefing: RealtimeToolCallRequest = {
  sessionId: 's',
  callId: 'c1',
  name: 'GetCustomerBriefing',
  arguments: { customerName: 'Williams Collective', heard: 'brief me on Williams Collective' },
};

const call: LlmCall = {
  stage: 'answer_gen',
  provider: 'openai',
  model: 'gpt-test',
  system: 'brief',
  user: 'the figures',
  completion: 'the answer',
  startedAt: Date.now(),
  durationMs: 5,
  promptTokens: 10,
  completionTokens: 5,
  totalTokens: 15,
  temperature: 0,
} as LlmCall;

describe('a spoken question is traced with what a typed one carries', () => {
  it('hands back the intent, the account and the model calls the pipeline made', async () => {
    const outcome = await service().executeToolCall(scopeFromToken('priya'), briefing, randomUUID());
    expect(outcome.intent).toBe('customer_briefing');
    expect(outcome.customerName).toBe('Williams Collective');
    expect(Array.isArray(outcome.llmCalls)).toBe(true);
  });

  it('says on the classify step which call the spoken model made', async () => {
    const { spans } = await service().executeToolCall(scopeFromToken('priya'), briefing, randomUUID());
    const routed = spans.find((s) => s.stage === 'classify' && s.detail?.startsWith('intent '));
    expect(routed?.detail).toContain('chosen by the spoken model calling GetCustomerBriefing(Williams Collective)');
  });

  it('puts the model calls, the intent and the served tool on the trace, so it is not marked model untraced', async () => {
    const scope = scopeFromToken('priya');
    const outcome = await service().executeToolCall(scope, briefing, randomUUID());
    const trace = buildTrace(voiceToolEvent(scope, briefing, 'corr', { ...outcome, llmCalls: [call] }), 'full');
    expect(trace.tags).toContain('intent:customer_briefing');
    expect(trace.tags).toContain('channel:voice');
    expect(trace.tags).not.toContain('model-untraced');
    expect(trace.inputs.question).toBe('brief me on Williams Collective');
    expect(trace.outputs.spokenCall).toBe('GetCustomerBriefing(Williams Collective)');
    const answerGen = trace.children.find((c) => c.name === 'answer_gen');
    expect(answerGen?.children.map((c) => c.name)).toEqual(['openai.gpt-test']);
  });

  it('keeps the spoken call, which names the account, out of a metadata level trace', async () => {
    const scope = scopeFromToken('priya');
    const outcome = await service().executeToolCall(scope, briefing, randomUUID());
    const trace = buildTrace(voiceToolEvent(scope, briefing, 'corr', outcome), 'metadata');
    expect(trace.outputs.spokenCall).toBe(REDACTED);
    expect(trace.metadata.spokenCall).toBe(REDACTED);
  });
});
