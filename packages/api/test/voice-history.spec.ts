import { describe, it, expect, vi } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ThreadsElsewhere, UserEntity } from '@nudge/shared';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { SqliteThreadRepository } from '../src/conversation/sqlite-thread.repository';
import { ThreadStore } from '../src/conversation/thread.store';
import { toThreadMessage } from '../src/conversation/sqlserver-thread.repository';
import { VoiceThreads } from '../src/realtime/voice-threads';
import { RealtimeController } from '../src/realtime/realtime.controller';
import { SpokenLedger } from '../src/realtime/spoken-ledger';
import { VoiceSessionTracker } from '../src/realtime/voice-session.tracker';
import { GroundingMonitor } from '../src/common/grounding.monitor';
import { scopeFromToken } from '../src/auth/permission';
import type { RealtimeBroker } from '../src/realtime/realtime.broker';
import type { RealtimeService } from '../src/realtime/realtime.service';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import type { DiagnosticsLog } from '../src/common/diagnostics.log';

// loaded at run time like the other web modules here, since this package's compiler does not build browser files
const NOTE = pathToFileURL(resolve(__dirname, '../../web/src/history-note.ts')).href;
type Note = (counts: ThreadsElsewhere[], others: UserEntity[]) => string | null;

// a spoken conversation used to reach the transcript log and nothing the rep could open again
const priya = { tenantId: '1002', userId: 'u-priya' };

function voice(): { store: ThreadStore; threads: VoiceThreads; repo: InMemoryThreadRepository } {
  const repo = new InMemoryThreadRepository();
  const store = new ThreadStore(repo);
  return { store, threads: new VoiceThreads(store), repo };
}

describe('a voice session saved to the history', () => {
  it('becomes a conversation titled by what the rep said, every line marked spoken', async () => {
    const { store, threads } = voice();
    threads.begin('S1', priya);
    await threads.line('S1', priya, 'user', 'How is Williams Collective doing?');
    const id = await threads.line('S1', priya, 'assistant', 'Williams Collective is up 12% on last year.');
    const thread = await store.get(id!, priya);
    expect(thread?.title).toBe('How is Williams Collective doing?');
    expect(thread?.messages.map((m) => [m.role, m.text, m.via])).toEqual([
      ['user', 'How is Williams Collective doing?', 'voice'],
      ['assistant', 'Williams Collective is up 12% on last year.', 'voice'],
    ]);
    expect(await store.listForUser(priya)).toHaveLength(1);
  });

  it('holds what Nudge says before the rep speaks, and saves nothing if the rep never does', async () => {
    const { store, threads } = voice();
    threads.begin('S1', priya);
    expect(await threads.line('S1', priya, 'assistant', 'Hi, what would you like to know?')).toBeNull();
    expect(await threads.close('S1')).toBeNull();
    expect(await store.listForUser(priya)).toHaveLength(0);

    threads.begin('S2', priya);
    await threads.line('S2', priya, 'assistant', 'Hi, what would you like to know?');
    const id = await threads.line('S2', priya, 'user', 'Brief me on Adkins Systems');
    const thread = await store.get(id!, priya);
    expect(thread?.title).toBe('Brief me on Adkins Systems');
    expect(thread?.messages.map((m) => m.role)).toEqual(['assistant', 'user']);
  });

  it('keeps the order and makes one conversation when the browser posts lines without waiting', async () => {
    const { store, threads } = voice();
    threads.begin('S1', priya);
    const ids = await Promise.all(
      ['one', 'two', 'three', 'four'].map((t, i) => threads.line('S1', priya, i % 2 ? 'assistant' : 'user', t)),
    );
    expect(new Set(ids).size).toBe(1);
    expect(await store.listForUser(priya)).toHaveLength(1);
    expect((await store.get(ids[0]!, priya))?.messages.map((m) => m.text)).toEqual(['one', 'two', 'three', 'four']);
  });

  it('carries on the conversation on screen, but never one that belongs to someone else', async () => {
    const { store, threads } = voice();
    const typed = await store.ensure(priya, 'tab', undefined, 'Top items at Adkins Systems');
    threads.begin('S1', priya, typed.id);
    expect(await threads.line('S1', priya, 'user', 'And their margin?')).toBe(typed.id);

    const marcus = { tenantId: '1002', userId: 'u-marcus' };
    threads.begin('S2', marcus, typed.id);
    const theirs = await threads.line('S2', marcus, 'user', 'What about mine?');
    expect(theirs).not.toBe(typed.id);
    expect((await store.get(typed.id, priya))?.messages.map((m) => m.text)).toEqual(['And their margin?']);
  });

  it("does not save another rep's line into the session", async () => {
    const { store, threads } = voice();
    threads.begin('S1', priya);
    expect(await threads.line('S1', { tenantId: '1002', userId: 'u-marcus' }, 'user', 'injected')).toBeNull();
    expect(await threads.line('S1', { tenantId: '1004', userId: 'u-priya' }, 'user', 'other distributor')).toBeNull();
    expect(await store.listForUser(priya)).toHaveLength(0);
  });
});

function controller(): { c: RealtimeController; store: ThreadStore; written: ReturnType<typeof vi.fn> } {
  const broker = { createSession: async () => ({ sessionId: 'S1', mode: 'fake', config: { tools: [], voice: null, language: null } }) };
  const written = vi.fn();
  const store = new ThreadStore(new InMemoryThreadRepository());
  const c = new RealtimeController(
    broker as unknown as RealtimeBroker,
    { noteUtterance: () => false, forgetSession: () => {} } as unknown as RealtimeService,
    {
      recordBackgroundUsage: () => {},
      startRealtimeSession: () => {},
      endRealtimeSession: () => {},
      record: () => {},
      recordVoiceTurn: () => null,
      endLiveSession: () => {},
    } as unknown as TelemetryService,
    { append: () => {} } as unknown as TranscriptLog,
    new SpokenLedger(),
    new VoiceSessionTracker({ record: written }),
    new GroundingMonitor(),
    { append: () => {} } as unknown as DiagnosticsLog,
    new VoiceThreads(store),
  );
  return { c, store, written };
}

describe('the realtime routes', () => {
  it('answer each spoken line with its conversation, and the session row names it', async () => {
    const { c, store, written } = controller();
    const scope = scopeFromToken('priya');
    await c.session(scope, {});
    const ack = await c.logTranscript(scope, 'corr', {
      sessionId: 'S1',
      role: 'user',
      text: 'Brief me on Adkins Systems',
      source: 'realtime_model',
    });
    expect(ack.threadId).toBeTruthy();
    await c.logTranscript(scope, 'corr', {
      sessionId: 'S1',
      role: 'assistant',
      text: 'Adkins Systems is steady.',
      source: 'realtime_model',
    });
    c.end(scope, { sessionId: 'S1' });
    await vi.waitFor(() => expect(written).toHaveBeenCalledTimes(1));
    expect(written.mock.calls[0][0].threadId).toBe(ack.threadId);
    expect((await store.get(ack.threadId!, { tenantId: scope.tenantId, userId: scope.userId }))?.messages).toHaveLength(2);
  });

  // a line the model never said is not labelled spoken when the conversation is opened again
  it('keep an answer shown on screen apart from one said aloud', async () => {
    const { c, store } = controller();
    const scope = scopeFromToken('priya');
    await c.session(scope, {});
    const ack = await c.logTranscript(scope, 'corr', {
      sessionId: 'S1',
      role: 'user',
      text: 'Brief me on Adkins Systems',
      source: 'realtime_model',
    });
    await c.logTranscript(scope, 'corr', { sessionId: 'S1', role: 'assistant', text: 'Adkins Systems is steady.', source: 'on_screen' });
    await c.logTranscript(scope, 'corr', { sessionId: 'S1', role: 'assistant', text: 'Anything else?', source: 'realtime_model' });
    const messages = (await store.get(ack.threadId!, { tenantId: scope.tenantId, userId: scope.userId }))?.messages ?? [];
    expect(messages.map((m) => m.unspoken ?? false)).toEqual([false, true, false]);
  });
});

describe('an answer shown and never said, read back', () => {
  it('stays unspoken in the dev database', async () => {
    const store = new ThreadStore(new SqliteThreadRepository(':memory:'));
    const thread = await store.ensure(priya, 's', undefined, 'Brief me on Adkins Systems', 'voice');
    await store.addVoice(thread.id, 'assistant', 'Adkins Systems is steady.', new Date(1000).toISOString(), true);
    await store.addVoice(thread.id, 'assistant', 'Anything else?', new Date(2000).toISOString());
    const messages = (await store.get(thread.id, priya))?.messages ?? [];
    expect(messages.map((m) => [m.via, m.unspoken ?? false])).toEqual([
      ['voice', true],
      ['voice', false],
    ]);
  });

  it('stays unspoken from their server, where it is a part of the message', () => {
    const row = {
      MessageId: 'm',
      Role: 'nudge',
      Channel: 'voice',
      WrittenText: 'hi',
      Outcome: null,
      DataAsOf: null,
      CreatedAt: new Date(0),
      AnswerJson: null,
    };
    expect(toThreadMessage({ ...row, UnspokenPart: 7 }).unspoken).toBe(true);
    expect(toThreadMessage({ ...row, UnspokenPart: null })).not.toHaveProperty('unspoken');
    expect(toThreadMessage(row)).not.toHaveProperty('unspoken');
  });
});

describe('conversations at other distributors', () => {
  it.each([
    ['in-memory', () => new InMemoryThreadRepository()],
    ['sqlite', () => new SqliteThreadRepository(':memory:')],
  ])('are counted per distributor, never this one or anyone else (%s)', async (_name, make) => {
    const repo = make();
    await repo.ensure({ tenantId: '1004', userId: 'u-ali' }, 's', undefined, 'a');
    await repo.ensure({ tenantId: '1004', userId: 'u-ali' }, 's', undefined, 'b');
    await repo.ensure({ tenantId: '1022', userId: 'u-ali' }, 's', undefined, 'c');
    await repo.ensure({ tenantId: '1020', userId: 'u-ali' }, 's', undefined, 'here');
    await repo.ensure({ tenantId: '1004', userId: 'u-izzy' }, 's', undefined, 'not his');
    expect(await repo.countElsewhere({ tenantId: '1020', userId: 'u-ali' })).toEqual([
      { tenantId: '1004', conversations: 2 },
      { tenantId: '1022', conversations: 1 },
    ]);
  });

  it('are named in the list, and only where the rep can switch to', async () => {
    const { elsewhereNote } = (await import(NOTE)) as { elsewhereNote: Note };
    const others = [
      { id: 1004, name: 'United Electric', accounts: 300 },
      { id: 1022, name: 'Demo Electric', accounts: 994 },
    ];
    expect(
      elsewhereNote(
        [
          { entityId: 1004, conversations: 2 },
          { entityId: 1022, conversations: 1 },
          { entityId: 1099, conversations: 5 },
        ],
        others,
      ),
    ).toBe('You also have 2 conversations at United Electric and 1 at Demo Electric. Switch distributor below to see them.');
    expect(elsewhereNote([{ entityId: 1022, conversations: 1 }], others)).toBe(
      'You also have 1 conversation at Demo Electric. Switch distributor below to see it.',
    );
    expect(elsewhereNote([], others)).toBeNull();
  });

  it('read a spoken line back as spoken', () => {
    const row = { MessageId: 'm', Role: 'rep', WrittenText: 'hi', Outcome: null, DataAsOf: null, CreatedAt: new Date(0), AnswerJson: null };
    expect(toThreadMessage({ ...row, Channel: 'voice' }).via).toBe('voice');
    expect(toThreadMessage({ ...row, Channel: 'text' })).not.toHaveProperty('via');
  });
});
