import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { scopeFromToken } from '../src/auth/permission';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { ClassificationService } from '../src/classification/classification.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { spokenApp } from './support/spoken-app';

const scope = scopeFromToken('priya');

function pipeline(): PipelineService {
  const data = new MockDataProvider();
  const llm = new FakeLlmProvider();
  const cache = new CacheService();
  return new PipelineService(
    new ClassificationService(llm),
    new EntityResolutionService(data, cache),
    new SalesToolRouter(data, cache),
    new AnswerGenerationService(llm),
    new ValidationService(),
    new ConversationStateStore(),
  );
}

describe('a scheduling request in the pipeline', () => {
  it('drafts a meeting with the account it names, in the time zone the browser sent', async () => {
    const r = await pipeline().run(
      's-1',
      scope,
      'Book a meeting with Williams Collective',
      randomUUID(),
      undefined,
      undefined,
      [],
      'America/Chicago',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('Nothing is booked');
    // a calendar card is counted as itself in telemetry and the metrics, never as the turn before
    expect(r.intent).toBe('conversation');
    expect(r.tool).toBeNull();
    expect(r.answer?.schedule).toMatchObject({ accountName: 'Williams Collective', timeZone: 'America/Chicago' });
  });

  it('drafts for an account selected with @', async () => {
    const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' };
    const r = await pipeline().run('s-2', scope, 'schedule a call with them tomorrow', randomUUID(), undefined, undefined, [williams]);
    expect(r.answer?.schedule).toMatchObject({ accountName: 'Williams Collective', timeZone: 'UTC' });
  });

  it('answers a question about the book that mentions calling', async () => {
    const r = await pipeline().run('s-3', scope, 'Who in my book should I call this week?', randomUUID());
    expect(r.answer?.schedule).toBeUndefined();
    expect(r.answer?.written ?? r.clarificationQuestion ?? '').not.toContain('calendar');
  });

  it('drafts and saves a GPT Live follow-up for the active account in the browser time zone', async () => {
    const app = spokenApp(new InMemoryThreadRepository(), scope);
    const liveSessionId = randomUUID();
    const live = (text: string, threadId?: string) =>
      app.text.message(scope, 'live', {
        sessionId: 'chat',
        threadId,
        liveSessionId,
        spoken: true,
        text,
        timeZone: 'America/Toronto',
      });
    const first = await live('Brief me on Williams Collective');
    const result = await live('[cough] Can you schedule a call with them', first.threadId);
    expect(result.outcome).toBe('answered');
    expect(result.answer?.spoken).toContain('Nothing is booked until you save it');
    expect(result.answer?.schedule).toMatchObject({ accountName: 'Williams Collective', timeZone: 'America/Toronto' });
    const transcript = 'I drafted the follow-up. Save it in your calendar.';
    if (!result.messageId) throw new Error('The calendar answer needs a message ID for its transcript');
    await app.text.liveTranscript(scope, first.threadId, result.messageId, { transcript });
    const saved = await app.threads.get(first.threadId, { tenantId: scope.tenantId, userId: scope.userId });
    expect(saved?.messages.at(-1)?.answer).toMatchObject({ schedule: result.answer?.schedule, liveTranscript: transcript });
  });

  it('leaves Realtime turns on their existing path', async () => {
    const r = await pipeline().run('s-4', scope, 'Book a meeting with Williams Collective', randomUUID(), undefined, {
      asked: 'Book a meeting with Williams Collective',
    });
    expect(r.answer?.schedule).toBeUndefined();
  });
});
