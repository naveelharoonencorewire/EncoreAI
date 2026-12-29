import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { RealtimeToolCallRequest } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { NoResearchProvider } from '../src/research/research.provider';
import { NoopResearchFindingsWriter } from '../src/research/research-findings.writer';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// out loud a returns call whose heard words name no period keeps the period in the model's copy, as a period sales call does

const scope = scopeFromToken('dana');
const ASKED = 'What has Williams Collective sent back over the last 3 months?';

function voice(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
    new NoResearchProvider(),
    new NoopResearchFindingsWriter(),
    new ConversationStateStore(),
  );
}

async function call(args: RealtimeToolCallRequest['arguments']) {
  return (
    await voice().executeToolCall(
      scope,
      { sessionId: 's1', callId: randomUUID(), name: 'GetCustomerReturns', arguments: args },
      randomUUID(),
    )
  ).result;
}

describe('a spoken returns call whose heard words name no period', () => {
  it('answers the period the model copied when the rep only said "Show me."', async () => {
    const said = await call({ customerName: 'Williams Collective', asked: ASKED, heard: ASKED });
    const short = await call({ customerName: 'Williams Collective', asked: ASKED, heard: 'Show me.' });
    expect(short.written).toBe(said.written);
  });

  it("keeps the rep's own period over the model's copy", async () => {
    const own = await call({ customerName: 'Williams Collective', asked: ASKED, heard: 'Show me the last 12 months.' });
    const copied = await call({ customerName: 'Williams Collective', asked: ASKED, heard: ASKED });
    expect(own.written).not.toBe(copied.written);
  });

  it('keeps every return when neither the rep nor the model named a period', async () => {
    const none = await call({ customerName: 'Williams Collective', asked: 'What has Williams Collective sent back?', heard: 'Show me.' });
    const all = await call({
      customerName: 'Williams Collective',
      asked: 'What has Williams Collective sent back?',
      heard: 'What has Williams Collective sent back?',
    });
    expect(none.written).toBe(all.written);
  });
});
