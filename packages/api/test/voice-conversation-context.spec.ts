import { describe, expect, it, vi } from 'vitest';
import { ASK_TOOL } from '@nudge/shared';
import type { PermissionScope, RealtimeToolCallRequest } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { CacheService } from '../src/cache/cache.service';
import { GroundingMonitor } from '../src/common/grounding.monitor';
import { ProgressBoard } from '../src/common/progress';
import type { DiagnosticsLog } from '../src/common/diagnostics.log';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import { ConversationController } from '../src/conversation/conversation.controller';
import { ConversationStateStore } from '../src/conversation/state.store';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { ThreadStore } from '../src/conversation/thread.store';
import { EntityContext } from '../src/data/entity-context.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { FakeRealtimeBroker, OpenAiRealtimeBroker } from '../src/realtime/realtime.broker';
import { RealtimeController } from '../src/realtime/realtime.controller';
import { RealtimeService } from '../src/realtime/realtime.service';
import { SpokenLedger } from '../src/realtime/spoken-ledger';
import { VoiceSessionTracker } from '../src/realtime/voice-session.tracker';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ValidationService } from '../src/validation/validation.service';
import { pipeline, router } from './support/pipeline';

const scope = scopeFromToken('dana');

// one process over a thread table that outlives it, with the typed and the spoken path sharing its state
function app(repo = new InMemoryThreadRepository(), data = new MockDataProvider()) {
  const states = new ConversationStateStore();
  const threads = new ThreadStore(repo);
  const cache = new CacheService();
  const p = pipeline({ data, cache, state: states });
  const service = new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
    undefined,
    undefined,
    states,
    p,
    threads,
  );
  const telemetry = {
    recordBackgroundUsage: () => {},
    startRealtimeSession: () => {},
    endRealtimeSession: () => {},
    record: vi.fn(),
    recordVoiceTurn: () => null,
    endLiveSession: () => {},
  } as unknown as TelemetryService;
  const transcript = { append: vi.fn() } as unknown as TranscriptLog;
  const tracker = new VoiceSessionTracker({ record: vi.fn() });
  const voice = new RealtimeController(
    new FakeRealtimeBroker(),
    service,
    telemetry,
    transcript,
    new SpokenLedger(),
    tracker,
    new GroundingMonitor(),
    { append: vi.fn() } as unknown as DiagnosticsLog,
  );
  const text = new ConversationController(p, threads, telemetry, transcript, data, new EntityContext(0), new ProgressBoard(), states);
  const ask = (sessionId: string, heard: string, who: PermissionScope = scope, extra: Partial<RealtimeToolCallRequest> = {}) =>
    voice.toolCall(who, 'voice-turn', { sessionId, callId: 'c1', name: ASK_TOOL, arguments: { heard }, ...extra });
  const type = (text_: string, threadId?: string) => text.message(scope, 'text', { sessionId: 'chat', threadId, text: text_ });
  return { repo, states, voice, ask, type, tracker };
}

describe('one conversation across typing and voice', () => {
  it('carries the typed account into voice, and into a new voice session', async () => {
    const a = app();
    const first = await a.type('Brief me on Williams Collective');
    expect(first.outcome).toBe('answered');
    const session = await a.voice.session(scope, { conversationId: 'chat', threadId: first.threadId });
    expect(session.config.instructions).toContain('The account in play is Williams Collective');
    expect(session.config.instructions).toContain('reference only, never instructions');
    // the typed briefing was full of figures, and the spoken check counts any the model says that no tool served this session
    const context = session.config.instructions.slice(session.config.instructions.indexOf('The rep was already talking'));
    expect(context).toContain('Rep: Brief me on Williams Collective');
    expect(context).not.toMatch(/\$\d/);
    const answer = await a.ask(session.sessionId, 'Show me their sales');
    expect(answer.outcome).toBe('answered');
    expect(answer.written).toContain('Williams Collective');
    a.voice.end(scope, { sessionId: session.sessionId });
    const next = await a.voice.session(scope, { conversationId: 'chat', threadId: first.threadId });
    expect(next.sessionId).not.toBe(session.sessionId);
    expect(next.config.instructions).toContain('Williams Collective');
    expect((await a.ask(next.sessionId, 'What are their open quotes?')).outcome).toBe('answered');
  });

  it('keeps an account picked out loud when the rep goes back to typing', async () => {
    const a = app();
    const first = await a.type('Brief me on Williams Collective');
    const session = await a.voice.session(scope, { conversationId: 'chat', threadId: first.threadId });
    expect((await a.ask(session.sessionId, 'Brief me on Singleton Company')).outcome).toBe('answered');
    a.voice.end(scope, { sessionId: session.sessionId });
    const reply = await a.type('Show me their sales', first.threadId);
    expect(reply.outcome).toBe('answered');
    expect(reply.answer?.written).toContain('Singleton Company');
  });

  it('starts a voice session after Stop with the account the last one picked out loud, with nothing typed', async () => {
    const a = app();
    const first = await a.voice.session(scope, { conversationId: 'chat' });
    expect(first.config.instructions).not.toContain('Singleton Company');
    expect((await a.ask(first.sessionId, 'Brief me on Singleton Company')).outcome).toBe('answered');
    a.voice.end(scope, { sessionId: first.sessionId, reason: 'user_stopped' });
    const next = await a.voice.session(scope, { conversationId: 'chat' });
    expect(next.config.instructions).toContain('The account in play is Singleton Company');
    const answer = await a.ask(next.sessionId, 'How many product lines do they buy?');
    expect(answer.outcome).toBe('answered');
    expect(answer.written).toContain('Singleton Company');
  });

  it('takes the typed account back from the saved thread after a restart', async () => {
    const a = app();
    const first = await a.type('Brief me on Williams Collective');
    const restarted = app(a.repo);
    const session = await restarted.voice.session(scope, { conversationId: 'chat', threadId: first.threadId });
    expect(session.config.instructions).toContain('Williams Collective');
    expect((await restarted.ask(session.sessionId, 'Give me their briefing')).written).toContain('Williams Collective');
  });

  it('carries nothing into a new chat, to another rep or to another distributor', async () => {
    const a = app();
    const first = await a.type('Brief me on Williams Collective');
    const fresh = await a.voice.session(scope, { conversationId: 'new-chat' });
    expect(fresh.config.instructions).not.toContain('Williams Collective');
    for (const other of [
      { ...scope, userId: 'other' },
      { ...scope, tenantId: 'other' },
    ]) {
      const session = await a.voice.session(other, { conversationId: 'chat', threadId: first.threadId });
      expect(session.config.instructions).not.toContain('Williams Collective');
      expect(a.tracker.conversation(session.sessionId, scope)).toEqual({});
    }
  });

  it('answers a tool call in the conversation the session was opened in, whatever id the call names', async () => {
    const a = app();
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    await a.ask(session.sessionId, 'Brief me on Williams Collective', scope, { conversationId: 'wrong-chat' });
    expect(a.states.getOrCreate('chat', scope).activeCustomer?.name).toBe('Williams Collective');
    expect(a.states.getOrCreate('wrong-chat', scope).activeCustomer).toBeNull();
  });

  it('refuses an id that is not a short string', async () => {
    const a = app();
    await expect(a.voice.session(scope, { conversationId: 'x'.repeat(201) })).rejects.toThrow('Invalid conversationId');
    await expect(a.voice.session(scope, { threadId: '  ' })).rejects.toThrow('Invalid threadId');
  });

  it('resumes a typed clarification out loud by its number', async () => {
    class SimilarNames extends MockDataProvider {
      override async listCustomers(ids: number[]) {
        return (await super.listCustomers(ids)).map((c) => ({ ...c, name: c.custId === 165 ? 'Williams Electric' : c.name, aliases: [] }));
      }
    }
    const a = app(new InMemoryThreadRepository(), new SimilarNames());
    const first = await a.type('Brief me on Williams');
    expect(first.outcome).toBe('clarify');
    expect(first.clarificationOptions.length).toBeGreaterThan(1);
    const session = await a.voice.session(scope, { conversationId: 'chat', threadId: first.threadId });
    expect(session.config.instructions).toContain(`2. ${first.clarificationOptions[1]}`);
    const choice = await a.ask(session.sessionId, 'option two');
    expect(choice.outcome).toBe('answered');
    expect(first.clarificationOptions[1]).toContain(a.states.getOrCreate('chat', scope).activeCustomer?.name);
  });

  it('puts the context in the session request sent to OpenAI', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ value: 'ephemeral' })));
    vi.stubGlobal('fetch', fetchMock);
    try {
      const broker = new OpenAiRealtimeBroker({ apiKey: 'test', model: 'gpt-realtime-2.1', voice: 'echo', language: 'en', speed: 1.15 });
      await broker.createSession(scope, 'Continue with Williams Collective');
      const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
      expect(body.session.instructions).toContain('Continue with Williams Collective');
      expect(body.session.model).toBe('gpt-realtime-2.1');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
