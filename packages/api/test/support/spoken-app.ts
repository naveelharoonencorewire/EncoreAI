import { vi } from 'vitest';
import { ASK_TOOL } from '@nudge/shared';
import type { PermissionScope, RealtimeToolCallRequest } from '@nudge/shared';
import { AnswerGenerationService } from '../../src/answer/answer-generation.service';
import { CacheService } from '../../src/cache/cache.service';
import { GroundingMonitor } from '../../src/common/grounding.monitor';
import { ProgressBoard } from '../../src/common/progress';
import type { DiagnosticsLog } from '../../src/common/diagnostics.log';
import type { TelemetryService } from '../../src/common/telemetry.service';
import type { TranscriptLog } from '../../src/common/transcript.log';
import { ConversationController } from '../../src/conversation/conversation.controller';
import { ConversationStateStore } from '../../src/conversation/state.store';
import type { ThreadRepository } from '../../src/conversation/thread.repository';
import { ThreadStore } from '../../src/conversation/thread.store';
import { EntityContext } from '../../src/data/entity-context.service';
import { MockDataProvider } from '../../src/data/mock-data.provider';
import { FakeLlmProvider } from '../../src/llm/fake-llm.provider';
import { FakeRealtimeBroker } from '../../src/realtime/realtime.broker';
import { RealtimeController } from '../../src/realtime/realtime.controller';
import { RealtimeService } from '../../src/realtime/realtime.service';
import { SpokenLedger } from '../../src/realtime/spoken-ledger';
import { VoiceSessionTracker } from '../../src/realtime/voice-session.tracker';
import { VoiceThreads } from '../../src/realtime/voice-threads';
import { EntityResolutionService } from '../../src/resolution/entity-resolution.service';
import { ValidationService } from '../../src/validation/validation.service';
import { pipeline, router } from './pipeline';

// one process over a thread table that outlives it, saving the spoken lines as the running server does, with typing beside it in the same conversation
export function spokenApp(repo: ThreadRepository, scope: PermissionScope) {
  const data = new MockDataProvider();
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
    withLiveWork: (_session: string, _scope: unknown, _correlation: string, work: () => Promise<unknown>) => work(),
  } as unknown as TelemetryService;
  const transcript = { append: vi.fn() } as unknown as TranscriptLog;
  const voice = new RealtimeController(
    new FakeRealtimeBroker(),
    service,
    telemetry,
    transcript,
    new SpokenLedger(),
    new VoiceSessionTracker({ record: vi.fn() }),
    new GroundingMonitor(),
    { append: vi.fn() } as unknown as DiagnosticsLog,
    new VoiceThreads(threads),
  );
  const text = new ConversationController(p, threads, telemetry, transcript, data, new EntityContext(0), new ProgressBoard(), states);
  const call = (sessionId: string, words: string, who: PermissionScope = scope, callId = 'c1') =>
    voice.toolCall(who, 'voice-turn', { sessionId, callId, name: ASK_TOOL, arguments: { heard: words } } as RealtimeToolCallRequest);
  const line = (sessionId: string, role: 'user' | 'assistant', words: string, who: PermissionScope = scope) =>
    voice.logTranscript(who, 'line', { sessionId, role, text: words, source: 'realtime_model' });
  // the order the browser posts in: the rep's words, the lookup they led to, then what the model said over it
  const say = async (sessionId: string, words: string, reply: string | null = 'Here it is.', who: PermissionScope = scope) => {
    const heard = await line(sessionId, 'user', words, who);
    const result = await call(sessionId, words, who);
    const said = reply ? await line(sessionId, 'assistant', reply, who) : null;
    return { result, threadId: said?.threadId ?? heard.threadId };
  };
  const type = (words: string, threadId?: string) => text.message(scope, 'text', { sessionId: 'chat', threadId, text: words });
  return { states, threads, voice, text, call, line, say, type, telemetry };
}
