import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksForMore, asksToGoDeeper } from '@nudge/shared';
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

// more said out loud about the account in play goes into the views it has not been given, as it does typed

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

function said(svc: RealtimeService, session: string, name: string, heard: string): Promise<ToolCallOutcome> {
  return svc.executeToolCall(
    scope,
    { callId: randomUUID(), sessionId: session, name, arguments: { customerName: 'Williams Collective', asked: heard, heard } },
    randomUUID(),
  );
}

const SPOKEN_MORE = [
  'more',
  'tell me more',
  'list the others',
  'can you list the others',
  'what else you got',
  'what else have you got',
  'what else have you got for me',
];

describe('more out loud after a spoken briefing', () => {
  for (const heard of SPOKEN_MORE) {
    it(`goes deeper on "${heard}"`, async () => {
      const svc = voice();
      const session = randomUUID();
      await said(svc, session, 'GetCustomerBriefing', 'brief me on Williams Collective');
      const r = await said(svc, session, 'GetCustomerBriefing', heard);
      expect(r.result.outcome).toBe('answered');
      expect(r.served).toBe('GetProductGroupPerformance');
      expect(r.result.written).toContain('where their product mix has moved');
      expect(r.result.written).not.toContain('Annual sales are');
    });
  }

  it('gives the next views on a second more, and none already given', async () => {
    const svc = voice();
    const session = randomUUID();
    await said(svc, session, 'GetCustomerBriefing', 'brief me on Williams Collective');
    await said(svc, session, 'GetCustomerBriefing', 'more');
    const r = await said(svc, session, 'GetCustomerBriefing', 'what else have you got');
    expect(r.result.outcome).toBe('answered');
    expect(r.served).toBe('GetCustomerProductGroups');
    expect(r.result.written).toContain('product groups they buy nothing in');
    expect(r.result.written).not.toContain('where their product mix has moved');
  });
});

describe('the spoken ways of asking for more', () => {
  it('are read as more', () => {
    for (const heard of SPOKEN_MORE) expect(asksForMore(heard), heard).toBe(true);
  });

  it('leave a question naming something of its own to the router', () => {
    for (const typed of [
      'tell me more about Greenheck',
      'what else does Greenheck buy',
      'give me more of the top items',
      'more detail',
      'tell me more about their pricing',
      'what more do they buy',
      'Williams Collective',
      'list the other accounts',
      'list the others at Greenheck',
      'what else have you got on Greenheck',
      'what else have you got in stock',
    ]) {
      expect(asksForMore(typed), typed).toBe(false);
      expect(asksToGoDeeper(typed), typed).toBe(false);
    }
  });
});
