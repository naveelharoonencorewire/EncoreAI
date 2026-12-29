import { describe, expect, it } from 'vitest';
import { scopeFromToken } from '../src/auth/permission';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import type { ThreadRepository } from '../src/conversation/thread.repository';
import { SqliteThreadRepository } from '../src/conversation/sqlite-thread.repository';
import { spokenApp } from './support/spoken-app';

const scope = scopeFromToken('dana');
const app = (repo: ThreadRepository) => spokenApp(repo, scope);

const repos: Array<[string, () => ThreadRepository]> = [
  ['in-memory', () => new InMemoryThreadRepository()],
  ['sqlite', () => new SqliteThreadRepository(':memory:')],
];

describe.each(repos)('a spoken conversation outlives a restart (%s)', (_name, make) => {
  it('keeps the account picked out loud for a typed question after the restart', async () => {
    const repo = make();
    const before = app(repo);
    const session = await before.voice.session(scope, { conversationId: 'chat' });
    const { result, threadId } = await before.say(session.sessionId, 'Brief me on Williams Collective');
    expect(result.outcome).toBe('answered');
    expect(threadId).toBeTruthy();

    const after = app(repo);
    const reply = await after.type('Show me their sales', threadId!);
    expect(reply.threadId).toBe(threadId);
    expect(reply.outcome).toBe('answered');
    expect(reply.answer?.written).toContain('Williams Collective');
  });

  it('starts the next voice session after the restart from what was said in the last one', async () => {
    const repo = make();
    const before = app(repo);
    const session = await before.voice.session(scope, { conversationId: 'chat' });
    const { threadId } = await before.say(session.sessionId, 'Brief me on Williams Collective');

    const after = app(repo);
    const next = await after.voice.session(scope, { conversationId: 'chat', threadId: threadId! });
    expect(next.config.instructions).toContain('The account in play is Williams Collective');
    expect(next.config.instructions).toContain('Rep: Brief me on Williams Collective');
  });

  it('keeps the state when the model never says its line', async () => {
    const repo = make();
    const before = app(repo);
    const session = await before.voice.session(scope, { conversationId: 'chat' });
    const { threadId } = await before.say(session.sessionId, 'Brief me on Williams Collective', null);
    // the save is queued behind the lines and never holds up the result
    await new Promise((r) => setTimeout(r, 10));

    const reply = await app(repo).type('Show me their sales', threadId!);
    expect(reply.answer?.written).toContain('Williams Collective');
  });

  it('saves the state of the latest spoken turn over a typed one before it', async () => {
    const repo = make();
    const before = app(repo);
    const typed = await before.type('Brief me on Williams Collective');
    const session = await before.voice.session(scope, { conversationId: 'chat', threadId: typed.threadId });
    const { threadId } = await before.say(session.sessionId, 'Brief me on Singleton Company');
    expect(threadId).toBe(typed.threadId);

    const reply = await app(repo).type('Show me their sales', typed.threadId);
    expect(reply.answer?.written).toContain('Singleton Company');
  });

  it('saves the answer behind the spoken line on that line', async () => {
    const repo = make();
    const a = app(repo);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    const { threadId } = await a.say(session.sessionId, 'What are the annual sales for Williams Collective?', 'Their sales are up.');
    const thread = await a.threads.get(threadId!, scope);
    const line = thread?.messages.find((m) => m.role === 'assistant');
    expect(line?.text).toBe('Their sales are up.');
    expect(line?.via).toBe('voice');
    expect(line?.answer?.written).toContain('Williams Collective');
    expect(line?.answer?.tableSnapshots?.length).toBeGreaterThan(0);
    expect(thread?.messages.find((m) => m.role === 'user')?.answer).toBeNull();
  });

  it('gives the saved state to the rep who spoke it, at that distributor only', async () => {
    const repo = make();
    const a = app(repo);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    const { threadId } = await a.say(session.sessionId, 'Brief me on Williams Collective');
    expect(await repo.latestState(threadId!, { tenantId: scope.tenantId, userId: scope.userId })).not.toBeNull();
    expect(await repo.latestState(threadId!, { tenantId: scope.tenantId, userId: 'someone-else' })).toBeNull();
    expect(await repo.latestState(threadId!, { tenantId: 'another', userId: scope.userId })).toBeNull();
  });
});

describe('a spoken turn saved with its thread', () => {
  it("saves nothing into another rep's session", async () => {
    const repo = new InMemoryThreadRepository();
    const a = app(repo);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    const { threadId } = await a.say(session.sessionId, 'Brief me on Williams Collective');
    const saved = await repo.latestState(threadId!, { tenantId: scope.tenantId, userId: scope.userId });
    expect(saved).not.toBeNull();
    await a.call(session.sessionId, 'Brief me on Singleton Company', { ...scope, userId: 'other' }, 'c2');
    expect(await repo.latestState(threadId!, { tenantId: scope.tenantId, userId: scope.userId })).toBe(saved);
  });

  it('still answers when the state cannot be saved', async () => {
    const repo = new InMemoryThreadRepository();
    repo.saveState = () => Promise.reject(new Error('no write permission'));
    const a = app(repo);
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    const { result, threadId } = await a.say(session.sessionId, 'Brief me on Williams Collective');
    expect(result.outcome).toBe('answered');
    expect((await a.threads.get(threadId!, scope))?.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
  });
});
