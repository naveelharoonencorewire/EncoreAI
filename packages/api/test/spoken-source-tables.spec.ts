import { describe, expect, it } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { scopeFromToken } from '../src/auth/permission';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import type { ThreadRepository } from '../src/conversation/thread.repository';
import { SqliteThreadRepository } from '../src/conversation/sqlite-thread.repository';
import { spokenApp } from './support/spoken-app';

const scope = scopeFromToken('dana');

const repos: Array<[string, () => ThreadRepository]> = [
  ['in-memory', () => new InMemoryThreadRepository()],
  ['sqlite', () => new SqliteThreadRepository(':memory:')],
];

describe.each(repos)('the source tables pill on a spoken answer (%s)', (_name, make) => {
  it('names the tables behind a spoken lookup and opens them from the line the model said', async () => {
    const a = spokenApp(make(), scope);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    await a.line(session.sessionId, 'user', 'What are the annual sales for Williams Collective?');
    const result = await a.call(session.sessionId, 'What are the annual sales for Williams Collective?');
    expect(result.outcome).toBe('answered');
    expect(result.tableSources?.length).toBeGreaterThan(0);
    expect(result.tableSources?.[0]).not.toHaveProperty('rows');
    const location = result.sourceLocation!;
    expect(result.tableSources?.every((s) => s.location?.messageId === location.messageId)).toBe(true);

    const ack = await a.line(session.sessionId, 'assistant', 'Their sales are up on last year.');
    expect(ack.threadId).toBe(location.threadId);
    const page = await a.text.sourceTable(scope, location.threadId, location.messageId, result.tableSources![0].id);
    expect(page.table).toBe('NudgeRevenueTable');
    expect(page.rows.length).toBeGreaterThan(0);
    expect(page.rows.every((r) => r.cells.customer === 'Williams Collective')).toBe(true);
  });

  it('keeps the pill on the spoken line when the conversation is opened again', async () => {
    const a = spokenApp(make(), scope);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    const { result, threadId } = await a.say(session.sessionId, 'What are the annual sales for Williams Collective?', 'Sales are up.');
    const thread = await a.text.thread(scope, threadId!);
    const line = thread.messages.find((m) => m.id === result.sourceLocation?.messageId);
    expect(line?.text).toBe('Sales are up.');
    expect(line?.answer?.tableSources?.map((s) => s.id)).toEqual(result.tableSources?.map((s) => s.id));
    expect(line?.answer).not.toHaveProperty('tableSnapshots');
  });

  it('opens the tables of both lookups said in one breath from the one line', async () => {
    const a = spokenApp(make(), scope);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    await a.line(session.sessionId, 'user', 'Sales for Williams Collective and for Singleton Company?');
    const first = await a.call(session.sessionId, 'What are the annual sales for Williams Collective?');
    const second = await a.call(session.sessionId, 'What are the annual sales for Singleton Company?', scope, 'c2');
    expect(second.sourceLocation).toEqual(first.sourceLocation);
    await a.line(session.sessionId, 'assistant', 'Both are up.');
    const { threadId, messageId } = first.sourceLocation!;
    for (const source of [...first.tableSources!, ...second.tableSources!]) {
      const page = await a.text.sourceTable(scope, threadId, messageId, source.id);
      expect(page.rows.length).toBeGreaterThan(0);
    }
  });

  it('never opens a spoken line for another rep or at another distributor', async () => {
    const a = spokenApp(make(), scope);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    const { result } = await a.say(session.sessionId, 'What are the annual sales for Williams Collective?');
    const { threadId, messageId } = result.sourceLocation!;
    const id = result.tableSources![0].id;
    for (const other of [
      { ...scope, userId: 'someone-else' },
      { ...scope, tenantId: 'another' },
    ])
      await expect(a.text.sourceTable(other, threadId, messageId, id)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('a spoken lookup with no tables', () => {
  it('carries no pill', async () => {
    const a = spokenApp(new InMemoryThreadRepository(), scope);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    const { result } = await a.say(session.sessionId, 'Hello');
    expect(result.tableSources).toBeUndefined();
    expect(result.sourceLocation).toBeUndefined();
  });
});
