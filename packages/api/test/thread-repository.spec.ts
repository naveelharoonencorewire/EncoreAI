import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { ThreadMessage } from '@nudge/shared';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import type { ThreadRepository } from '../src/conversation/thread.repository';
import { SqliteThreadRepository } from '../src/conversation/sqlite-thread.repository';

// one person at one distributor, since a thread filed by the person alone follows them to another distributor's book
const at = (userId: string, tenantId = '1002') => ({ tenantId, userId });

function message(role: 'user' | 'assistant', text: string): ThreadMessage {
  return { id: randomUUID(), role, text, answer: null, outcome: null, dataAsOf: null, at: new Date().toISOString() };
}

const impls: Array<[string, () => ThreadRepository]> = [
  ['in-memory', () => new InMemoryThreadRepository()],
  ['sqlite', () => new SqliteThreadRepository(':memory:')],
];

describe.each(impls)('ThreadRepository (%s)', (_name, make) => {
  it('persists a thread and its messages', async () => {
    const repo = make();
    const thread = await repo.ensure(at('u-priya'), 's1', undefined, 'Brief me on Williams Collective');
    await repo.append(thread.id, message('user', 'Brief me on Williams Collective'));
    await repo.append(thread.id, message('assistant', '## Williams Collective'));

    const back = await repo.get(thread.id, at('u-priya'));
    expect(back?.messages).toHaveLength(2);
    expect(back?.messages[1].text).toBe('## Williams Collective');
    expect(back?.userId).toBe('u-priya');
  });

  it('keeps history across sessions - it belongs to the user, not the browser tab', async () => {
    const repo = make();
    await repo.ensure(at('u-priya'), 'session-one', undefined, 'First question');
    await repo.ensure(at('u-priya'), 'session-two', undefined, 'Second question, new session');

    // closing the app and coming back must not lose the earlier conversation
    const history = await repo.listForUser(at('u-priya'));
    expect(history).toHaveLength(2);
    expect(history.map((h) => h.title)).toContain('First question');
  });

  it("never returns another user's history", async () => {
    const repo = make();
    await repo.ensure(at('u-priya'), 's1', undefined, 'Priya private thread');
    await repo.ensure(at('u-marcus'), 's2', undefined, 'Marcus private thread');

    const priya = await repo.listForUser(at('u-priya'));
    expect(priya).toHaveLength(1);
    expect(priya[0].title).toBe('Priya private thread');
  });

  it('refuses to hand a thread to the wrong user, even with the id', async () => {
    const repo = make();
    const marcus = await repo.ensure(at('u-marcus'), 's2', undefined, 'Marcus private thread');
    await repo.append(marcus.id, message('assistant', 'Gross margin is 11.5%.'));

    // knowing the id is not authorisation
    expect(await repo.get(marcus.id, at('u-priya'))).toBeNull();
    expect(await repo.get(marcus.id, at('u-marcus'))).not.toBeNull();
  });

  it("will not append to another user's thread by submitting their id", async () => {
    const repo = make();
    const marcus = await repo.ensure(at('u-marcus'), 's2', undefined, 'Marcus thread');
    const hijacked = await repo.ensure(at('u-priya'), 's1', marcus.id, 'Sneaky');

    expect(hijacked.userId).toBe('u-priya');
    // the other user's thread is untouched and still theirs
    const his = await repo.get(marcus.id, at('u-marcus'));
    expect(his?.title).toBe('Marcus thread');
  });

  it('lists newest first, with a message count for the history panel', async () => {
    const repo = make();
    const older = await repo.ensure(at('u-dana'), 's1', undefined, 'Older');
    await repo.append(older.id, message('user', 'one'));
    await new Promise((r) => setTimeout(r, 5));
    await repo.ensure(at('u-dana'), 's1', undefined, 'Newer');

    const history = await repo.listForUser(at('u-dana'));
    expect(history[0].title).toBe('Newer');
    expect(history[1].messageCount).toBe(1);
  });
});

describe.each(impls)('a thread belongs to a distributor as well as a person (%s)', (_name, make) => {
  it("keeps one person's history apart across the distributors they hold", async () => {
    const repo = make();
    await repo.ensure(at('u-dana', '1002'), 's1', undefined, 'Asked at 1002');
    await repo.ensure(at('u-dana', '1014'), 's2', undefined, 'Asked at 1014');
    expect((await repo.listForUser(at('u-dana', '1002'))).map((t) => t.title)).toEqual(['Asked at 1002']);
    expect((await repo.listForUser(at('u-dana', '1014'))).map((t) => t.title)).toEqual(['Asked at 1014']);
  });

  it('does not hand a thread back at another distributor, and starts a fresh one there instead', async () => {
    const repo = make();
    const here = await repo.ensure(at('u-dana', '1002'), 's1', undefined, 'Asked at 1002');
    expect(await repo.get(here.id, at('u-dana', '1014'))).toBeNull();
    const there = await repo.ensure(at('u-dana', '1014'), 's1', here.id, 'Continued elsewhere');
    expect(there.id).not.toBe(here.id);
    // and nothing landed on the original
    await repo.append(there.id, message('user', 'Continued elsewhere'));
    expect((await repo.get(here.id, at('u-dana', '1002')))?.messages).toHaveLength(0);
  });
});
