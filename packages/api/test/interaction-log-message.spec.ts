import { describe, expect, it, vi } from 'vitest';
import { scopeFromToken } from '../src/auth/permission';
import { buildInteractionRow } from '../src/common/interaction-log';
import type { TraceEvent } from '../src/common/telemetry.service';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { spokenApp } from './support/spoken-app';

const scope = scopeFromToken('dana');
const owner = { tenantId: scope.tenantId, userId: scope.userId };

const rows = (record: unknown) =>
  (record as ReturnType<typeof vi.fn>).mock.calls.map(([event]) => buildInteractionRow(event as TraceEvent, scope.tenantId));

// a logged row names the answer it produced, so the log and the conversation join on an id and not on matching the question text
describe('an interaction row and the message it produced', () => {
  it('carries the id of the typed answer saved for it', async () => {
    const a = spokenApp(new InMemoryThreadRepository(), scope);
    const response = await a.type('What are the annual sales for Williams Collective?');
    const [row] = rows(a.telemetry.record);
    const thread = await a.threads.get(response.threadId, owner);
    const answer = thread?.messages.find((m) => m.role === 'assistant');
    expect(answer?.id).toBeTruthy();
    expect(response.messageId).toBe(answer?.id);
    expect(row.threadId).toBe(response.threadId);
    expect(row.messageId).toBe(answer?.id);
  });

  it('carries the id of the spoken answer saved for a lookup', async () => {
    const a = spokenApp(new InMemoryThreadRepository(), scope);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    const { threadId } = await a.say(session.sessionId, 'What are the annual sales for Williams Collective?');
    const [row] = rows(a.telemetry.record);
    const thread = threadId ? await a.threads.get(threadId, owner) : null;
    const answers = thread?.messages.filter((m) => m.role === 'assistant') ?? [];
    expect(answers.length).toBeGreaterThan(0);
    expect(row.threadId).toBe(threadId);
    expect(answers.map((m) => m.id)).toContain(row.messageId);
  });
});
