import { describe, it, expect, vi } from 'vitest';
import type { RealtimeToolCallResult } from '@nudge/shared';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import type { ThreadRepository } from '../src/conversation/thread.repository';
import { SqliteThreadRepository } from '../src/conversation/sqlite-thread.repository';
import { SqlServerThreadRepository } from '../src/conversation/sqlserver-thread.repository';
import type { AppSqlPool } from '../src/data/app-sql-pool';
import { ThreadStore } from '../src/conversation/thread.store';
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

// a restart forgets every open voice session while the browser's call to the model goes on, so the next line or lookup has to find its conversation again

const RESULT: RealtimeToolCallResult = {
  callId: 'k1',
  ok: true,
  outcome: 'answered',
  spoken: 'Sales were $600,000.',
  written: 'Sales were $600,000.',
  figures: ['Sales: $600,000'],
  asOf: null,
  refused: false,
};

// one server process over a thread table that outlives it
function server(store: ThreadStore) {
  const broker = { createSession: async () => ({ sessionId: 'S1', mode: 'fake', config: { tools: [], voice: null, language: null } }) };
  const ran = vi.fn(async (_scope: unknown, _req: unknown) => ({ result: RESULT, spans: [], custId: null }));
  const restored = vi.fn(async (_scope: unknown, _conversation: unknown) => '');
  const c = new RealtimeController(
    broker as unknown as RealtimeBroker,
    {
      noteUtterance: () => false,
      forgetSession: () => {},
      executeToolCall: ran,
      conversationContext: restored,
      stateToKeep: () => null,
    } as unknown as RealtimeService,
    {
      recordBackgroundUsage: () => {},
      startRealtimeSession: () => {},
      endRealtimeSession: () => {},
      record: () => {},
      recordVoiceTurn: () => null,
    } as unknown as TelemetryService,
    { append: () => {} } as unknown as TranscriptLog,
    new SpokenLedger(),
    new VoiceSessionTracker({ record: () => {} }),
    new GroundingMonitor(),
    { append: () => {} } as unknown as DiagnosticsLog,
    new VoiceThreads(store),
  );
  return { c, ran, restored };
}

const said = (text: string) => ({ sessionId: 'S1', role: 'user' as const, text, source: 'realtime_model' as const });

describe.each([
  ['in-memory', (): ThreadRepository => new InMemoryThreadRepository()],
  ['sqlite', (): ThreadRepository => new SqliteThreadRepository(':memory:')],
])('a voice session still open across a restart (%s)', (_name, make) => {
  async function before() {
    const store = new ThreadStore(make());
    const priya = scopeFromToken('priya');
    const first = server(store);
    await first.c.session(priya, { conversationId: 'tab' });
    const ack = await first.c.logTranscript(priya, 'corr', said('Brief me on Adkins Systems'));
    return { store, priya, threadId: ack.threadId! };
  }

  it('writes on into its own conversation once the rep is shown to own it', async () => {
    const { store, priya, threadId } = await before();
    const after = server(store);
    const ack = await after.c.logTranscript(priya, 'corr', { ...said('And their margin?'), conversationId: 'tab', threadId });
    expect(ack.threadId).toBe(threadId);
    const thread = await store.get(threadId, { tenantId: priya.tenantId, userId: priya.userId });
    expect(thread?.messages.map((m) => m.text)).toEqual(['Brief me on Adkins Systems', 'And their margin?']);
    expect(after.restored).toHaveBeenCalledWith(priya, { conversationId: 'tab', threadId });
  });

  it('answers a lookup in that conversation, and takes it back once when the line and the lookup come together', async () => {
    const { store, priya, threadId } = await before();
    const after = server(store);
    await Promise.all([
      after.c.logTranscript(priya, 'corr', { ...said('And their margin?'), conversationId: 'tab', threadId }),
      after.c.toolCall(priya, 'corr', {
        sessionId: 'S1',
        callId: 'k1',
        name: 'GetRevenueSummary',
        arguments: {},
        conversationId: 'tab',
        threadId,
      }),
    ]);
    expect(after.restored).toHaveBeenCalledTimes(1);
    expect(after.ran.mock.calls[0][1]).toMatchObject({ conversationId: 'tab', threadId });
  });

  it("never takes back another rep's conversation, whatever the call names", async () => {
    const { store, priya, threadId } = await before();
    const after = server(store);
    const marcus = scopeFromToken('marcus');
    const ack = await after.c.logTranscript(marcus, 'corr', { ...said('injected'), conversationId: 'tab', threadId });
    expect(ack.threadId).toBeNull();
    await after.c.toolCall(marcus, 'corr', {
      sessionId: 'S1',
      callId: 'k1',
      name: 'GetRevenueSummary',
      arguments: {},
      conversationId: 'tab',
      threadId,
    });
    expect(after.ran.mock.calls[0][1]).toMatchObject({ conversationId: undefined, threadId: undefined });
    expect(after.restored).not.toHaveBeenCalled();
    const thread = await store.get(threadId, { tenantId: priya.tenantId, userId: priya.userId });
    expect(thread?.messages.map((m) => m.text)).toEqual(['Brief me on Adkins Systems']);
  });

  it('keeps a session it still knows in the conversation it opened, whatever a later call names', async () => {
    const { store, priya, threadId } = await before();
    const other = await store.ensure({ tenantId: priya.tenantId, userId: priya.userId }, 'tab2', undefined, 'Top items at Hollis');
    const same = server(store);
    await same.c.session(priya, { conversationId: 'tab' });
    const first = await same.c.logTranscript(priya, 'corr', said('Brief me on Adkins Systems'));
    const ack = await same.c.logTranscript(priya, 'corr', { ...said('And their margin?'), threadId: other.id });
    expect(ack.threadId).toBe(first.threadId);
    expect(ack.threadId).not.toBe(other.id);
    expect(threadId).toBeTruthy();
  });

  it('carries on as before when the call names no conversation, or one with an id it cannot use', async () => {
    const { store, priya } = await before();
    const after = server(store);
    expect((await after.c.logTranscript(priya, 'corr', said('And their margin?'))).threadId).toBeNull();
    expect((await after.c.logTranscript(priya, 'corr', { ...said('And their margin?'), threadId: 'x'.repeat(500) })).threadId).toBeNull();
    expect(after.restored).not.toHaveBeenCalled();
  });
});

describe('who owns a thread, on their server', () => {
  function fake(rows: unknown[]) {
    const inputs: Record<string, unknown> = {};
    const queries: string[] = [];
    const request = {
      input(name: string, _type: unknown, value: unknown) {
        inputs[name] = value;
        return request;
      },
      async query(text: string) {
        queries.push(text);
        return { recordset: rows };
      },
    };
    const pool = { connect: async () => ({ request: () => request }) } as unknown as AppSqlPool;
    return { repo: new SqlServerThreadRepository(pool), inputs, queries };
  }
  const owner = { tenantId: '1004', userId: 'u-ali' };
  const id = '112FB965-2A0C-4490-8F10-86181B149AF6';

  it('asks for the thread under this user at this distributor only', async () => {
    const { repo, inputs, queries } = fake([{ Found: 1 }]);
    expect(await repo.owns(id, owner)).toBe(true);
    expect(inputs).toEqual({ threadId: id, userId: 'u-ali', tenantId: '1004' });
    expect(queries[0]).toMatch(/WHERE ThreadId = @threadId AND UserId = @userId AND TenantId = @tenantId/);
  });

  it('says no when no row comes back', async () => {
    expect(await fake([]).repo.owns(id.toLowerCase(), owner)).toBe(false);
  });

  it('says no to an id that is no uniqueidentifier without asking the database', async () => {
    const { repo, queries } = fake([{ Found: 1 }]);
    expect(await repo.owns('tab-1', owner)).toBe(false);
    expect(queries).toHaveLength(0);
  });
});
