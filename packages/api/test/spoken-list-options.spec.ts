import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { ASK_TOOL, CLARIFY_MAX_SPOKEN } from '@nudge/shared';
import type { RealtimeToolCallRequest } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import type { ToolCallOutcome } from '../src/realtime/realtime.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// asked which account out loud straight after a list, the accounts of that list are the options, as typed

const scope = scopeFromToken('dana');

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

type Args = RealtimeToolCallRequest['arguments'];

function call(svc: RealtimeService, name: string, args: Args, sessionId: string): Promise<ToolCallOutcome> {
  return svc.executeToolCall(scope, { callId: randomUUID(), sessionId, name, arguments: args }, randomUUID());
}

describe('which account, asked out loud straight after a list', () => {
  it('offers the first accounts of the list, and a number said picks one', async () => {
    const svc = voice();
    const session = randomUUID();
    const listed = 'which of my accounts dropped the most';
    const list = await call(svc, 'GetPortfolio', { view: 'declines', asked: listed, heard: listed }, session);
    expect(list.result.outcome).toBe('answered');
    const heard = 'what were their sales last year';
    const r = await call(svc, 'GetRevenueSummary', { asked: heard, heard }, session);
    expect(r.result.outcome).toBe('clarify');
    expect(r.result.spoken).toBe('Which account on that list do you mean?');
    const options = r.result.clarificationOptions ?? [];
    expect(options.length).toBeGreaterThan(1);
    expect(options.length).toBeLessThanOrEqual(CLARIFY_MAX_SPOKEN);
    const picked = await call(svc, ASK_TOOL, { asked: 'the second one', heard: 'the second one' }, session);
    expect(picked.result.outcome).toBe('answered');
    expect(options[1]).toContain(picked.customerName ?? 'none');
  });
});
