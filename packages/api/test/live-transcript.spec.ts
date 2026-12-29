import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { PermissionScope } from '@nudge/shared';
import { LIVE_TRANSCRIPT_MAX_LENGTH } from '@nudge/shared';
import { ConversationController } from '../src/conversation/conversation.controller';
import { ThreadStore } from '../src/conversation/thread.store';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import type { ThreadRepository } from '../src/conversation/thread.repository';
import { SqliteThreadRepository } from '../src/conversation/sqlite-thread.repository';
import { EntityContext } from '../src/data/entity-context.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { ProgressBoard } from '../src/common/progress';
import type { PipelineService } from '../src/pipeline/pipeline.service';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import { scopeFromToken } from '../src/auth/permission';

// what GPT-Live actually says for an answer is kept beside the full report, so a reopened chat shows the same words

const WRITTEN = 'Acme is up 8% this quarter at $120,400, led by fasteners. Margin held at 31%.';

function pipeline(clarify = false): PipelineService {
  return {
    noteWritten: async () => {},
    run: async (_s: string, _scope: PermissionScope) =>
      clarify
        ? {
            outcome: 'clarify',
            answer: null,
            clarificationQuestion: 'Did you mean 3 GALS INDUSTRIAL?',
            clarificationOptions: ['3 GALS INDUSTRIAL', '3 GUYS SUPPLY'],
            asOf: null,
            intent: 'revenue',
            tool: null,
            resolvedCustId: null,
            resolvedCustomerName: null,
            spans: [],
            llmCalls: [],
          }
        : {
            outcome: 'answered',
            answer: { spoken: 'Acme is up eight percent.', written: WRITTEN, factualClaims: [], suggestedTalkingPoints: [] },
            clarificationQuestion: null,
            clarificationOptions: [],
            asOf: null,
            intent: 'revenue',
            tool: null,
            resolvedCustId: null,
            resolvedCustomerName: null,
            spans: [],
            llmCalls: [],
          },
  } as unknown as PipelineService;
}

const telemetry = { record: () => {}, withLiveWork: (_s: string, _c: unknown, _r: string, work: () => Promise<unknown>) => work() };

function controller(repo: ThreadRepository, clarify = false): ConversationController {
  return new ConversationController(
    pipeline(clarify),
    new ThreadStore(repo),
    telemetry as unknown as TelemetryService,
    { append: () => {} } as unknown as TranscriptLog,
    new MockDataProvider(),
    new EntityContext(0),
    new ProgressBoard(),
  );
}

const priya = scopeFromToken('priya');
const dana = scopeFromToken('dana');
const LIVE = '11111111-1111-4111-8111-111111111111';

async function ask(c: ConversationController, live: boolean, threadId?: string) {
  const r = await c.message(priya, 'corr', {
    sessionId: 's-live',
    threadId,
    text: 'Brief me on Acme',
    ...(live ? { spoken: true, liveSessionId: LIVE } : {}),
  });
  return { threadId: r.threadId, messageId: r.messageId! };
}

const repos: Array<[string, () => ThreadRepository]> = [
  ['in-memory', () => new InMemoryThreadRepository()],
  ['sqlite', () => new SqliteThreadRepository(':memory:')],
];

describe.each(repos)('the words Nudge said for a spoken answer (%s)', (_name, make) => {
  it('are saved on the answer and come back with the thread, while the full report stays its text', async () => {
    const repo = make();
    const c = controller(repo);
    const { threadId, messageId } = await ask(c, true);
    await c.liveTranscript(priya, threadId, messageId, { transcript: 'Acme is up eight percent this quarter.' });

    const thread = await new ThreadStore(repo).get(threadId, { userId: priya.userId, tenantId: priya.tenantId });
    const [user, answer] = thread!.messages;
    expect(user.via).toBe('voice');
    expect(answer.via).toBe('voice');
    expect(answer.text).toBe(WRITTEN);
    expect(answer.answer?.written).toBe(WRITTEN);
    expect(answer.answer?.liveTranscript).toBe('Acme is up eight percent this quarter.');
  });

  it('never shrink, so a late partial cannot replace the whole of what was said', async () => {
    const repo = make();
    const c = controller(repo);
    const { threadId, messageId } = await ask(c, true);
    await c.liveTranscript(priya, threadId, messageId, { transcript: 'Acme is up eight percent this quarter.' });
    await c.liveTranscript(priya, threadId, messageId, { transcript: 'Acme is up' });
    const thread = await new ThreadStore(repo).get(threadId, { userId: priya.userId, tenantId: priya.tenantId });
    expect(thread!.messages[1].answer?.liveTranscript).toBe('Acme is up eight percent this quarter.');
  });

  it('belong only to the rep who asked', async () => {
    const repo = make();
    const c = controller(repo);
    const { threadId, messageId } = await ask(c, true);
    await expect(c.liveTranscript(dana, threadId, messageId, { transcript: 'Something else entirely.' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const thread = await new ThreadStore(repo).get(threadId, { userId: priya.userId, tenantId: priya.tenantId });
    expect(thread!.messages[1].answer?.liveTranscript).toBe('');
  });

  it('cannot be put on a typed answer, which keeps its report as it was', async () => {
    const repo = make();
    const c = controller(repo);
    const { threadId, messageId } = await ask(c, false);
    await expect(c.liveTranscript(priya, threadId, messageId, { transcript: 'Acme is up.' })).rejects.toBeInstanceOf(NotFoundException);
    const thread = await new ThreadStore(repo).get(threadId, { userId: priya.userId, tenantId: priya.tenantId });
    expect(thread!.messages[1].via).toBeUndefined();
    expect(thread!.messages[1].answer?.liveTranscript).toBeUndefined();
  });

  it('leave a spoken question back tappable after voice is off', async () => {
    const repo = make();
    const c = controller(repo, true);
    const { threadId, messageId } = await ask(c, true);
    const thread = await new ThreadStore(repo).get(threadId, { userId: priya.userId, tenantId: priya.tenantId });
    expect(thread!.messages[1].via).toBeUndefined();
    await expect(c.liveTranscript(priya, threadId, messageId, { transcript: 'Did you mean 3 Gals?' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('turn away an empty, oversized or malformed save', async () => {
    const repo = make();
    const c = controller(repo);
    const { threadId, messageId } = await ask(c, true);
    await expect(c.liveTranscript(priya, threadId, messageId, { transcript: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(c.liveTranscript(priya, threadId, messageId, { transcript: 42 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      c.liveTranscript(priya, threadId, messageId, { transcript: 'a'.repeat(LIVE_TRANSCRIPT_MAX_LENGTH + 1) }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(c.liveTranscript(priya, 'not-a-thread', messageId, { transcript: 'Acme is up.' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('let a follow-up in the same thread carry on as before', async () => {
    const repo = make();
    const c = controller(repo);
    const first = await ask(c, true);
    await c.liveTranscript(priya, first.threadId, first.messageId, { transcript: 'Acme is up eight percent.' });
    const second = await ask(c, true, first.threadId);
    expect(second.threadId).toBe(first.threadId);
    await c.liveTranscript(priya, second.threadId, second.messageId, { transcript: 'Still up eight percent.' });
    const thread = await new ThreadStore(repo).get(first.threadId, { userId: priya.userId, tenantId: priya.tenantId });
    expect(thread!.messages.map((m) => m.answer?.liveTranscript ?? null)).toEqual([
      null,
      'Acme is up eight percent.',
      null,
      'Still up eight percent.',
    ]);
  });
});
