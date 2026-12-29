import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

// These cases exercise the retained Realtime transport explicitly.
vi.mock('../../web/src/voice-preferences', async (original) => {
  const prefs = await original<{ voicePreferences: () => Record<string, unknown> }>();
  return { ...prefs, voicePreferences: () => ({ ...prefs.voicePreferences(), model: 'gpt-realtime-2.1' }) };
});
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { keptWithSources, splitBasis, splitSources } from '@nudge/shared';
import type { RealtimeTranscriptRequest } from '@nudge/shared';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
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

// a spoken research answer showed its sources while the session ran and lost them once the conversation was opened again or saved

const SIEMENS = { name: 'Siemens', url: 'https://www.siemens.com/q120' };
const SAID = 'The Siemens Q120 accepts 24 V DC input, according to Siemens.';

describe('the saved form of a spoken answer', () => {
  it('reads back as the same text, basis and links', () => {
    const kept = keptWithSources(SAID, [SIEMENS], 'Web research');
    const parsed = splitSources(kept);
    expect(parsed.sources).toEqual([SIEMENS]);
    expect(splitBasis(parsed.body)).toEqual({ body: SAID, basis: 'Web research' });
  });

  it('is the text alone when there is nothing to keep', () => {
    expect(keptWithSources(SAID, undefined, null)).toBe(SAID);
    expect(keptWithSources(SAID, [], '')).toBe(SAID);
  });

  it('keeps only a web link, and a name that cannot break its row', () => {
    const kept = keptWithSources(SAID, [
      { name: 'Run me', url: 'javascript:alert(1)' },
      { name: 'Two\nlines: and a colon', url: 'https://example.com/a' },
    ]);
    expect(splitSources(kept).sources).toEqual([{ name: 'Two lines and a colon', url: 'https://example.com/a' }]);
  });
});

function controller(log: ReturnType<typeof vi.fn>): { c: RealtimeController; store: ThreadStore } {
  const broker = { createSession: async () => ({ sessionId: 'S1', mode: 'fake', config: { tools: [], voice: null, language: null } }) };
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
    } as unknown as TelemetryService,
    { append: log } as unknown as TranscriptLog,
    new SpokenLedger(),
    new VoiceSessionTracker({ record: vi.fn() }),
    new GroundingMonitor(),
    { append: () => {} } as unknown as DiagnosticsLog,
    new VoiceThreads(store),
  );
  return { c, store };
}

describe('a spoken answer saved to the conversation', () => {
  it('keeps its sources and basis for the conversation, and the transcript log the words alone', async () => {
    const log = vi.fn();
    const { c, store } = controller(log);
    const scope = scopeFromToken('priya');
    await c.session(scope, {});
    const line = (body: Omit<RealtimeTranscriptRequest, 'sessionId'>) => c.logTranscript(scope, 'corr', { sessionId: 'S1', ...body });
    const ack = await line({ role: 'user', text: 'What input does the Siemens Q120 take?', source: 'realtime_model' });
    await line({ role: 'assistant', text: SAID, source: 'realtime_model', sources: [SIEMENS], basis: 'Web research' });
    const saved = (await store.get(ack.threadId!, { tenantId: scope.tenantId, userId: scope.userId }))?.messages ?? [];
    expect(splitSources(saved[1].text).sources).toEqual([SIEMENS]);
    expect(splitBasis(splitSources(saved[1].text).body)).toEqual({ body: SAID, basis: 'Web research' });
    expect(log.mock.calls.map((call) => (call[0] as { text: string }).text)).toEqual(['What input does the Siemens Q120 take?', SAID]);
  });
});

// the browser side, loaded at run time with its window modules stood in for, as the other voice controller tests do
const logTranscript = vi.fn(async () => null);
vi.mock('../../web/src/realtime/speech', () => ({ speak: vi.fn(() => true), cancelSpeech: vi.fn(), speakable: (s: string) => s }));
vi.mock('../../web/src/realtime/openai-transport', () => ({ connectOpenAiRealtime: vi.fn() }));
vi.mock('../../web/src/realtime/realtime-api', () => ({
  callTool: vi.fn(async () => ({
    callId: 'c1',
    ok: true,
    outcome: 'answered',
    spoken: SAID,
    written: `${SAID}\n\nBasis: Web research\n\nSources:\n- Siemens: https://www.siemens.com/q120`,
    figures: [],
    asOf: null,
    refused: false,
  })),
  createSession: vi.fn(),
  endSession: vi.fn(),
  logDiagnostics: vi.fn(),
  logTranscript,
  reportTurn: vi.fn(),
  ToolCallFailed: class extends Error {},
}));

const CONTROLLER = pathToFileURL(resolve(__dirname, '../../web/src/realtime/voice-controller.ts')).href;

describe('the browser sending a spoken answer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('dispatchEvent', vi.fn());
    logTranscript.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('sends the lookup sources and basis with the line it reads out', async () => {
    const mod = await import(CONTROLLER);
    const controllerOnPage = new mod.VoiceController('tok', {
      onLine: vi.fn(),
      onStatus: vi.fn(),
      onPartial: vi.fn(),
      onAssistantPartial: vi.fn(),
    });
    Object.assign(controllerOnPage, {
      session: { sessionId: 's1', mode: 'openai', clientSecret: 'x', config: { tools: [] } },
      mode: 'openai',
      openai: { sendFunctionResult: vi.fn(), close: vi.fn(), heardSettled: () => null, askAgain: () => true, lookupsPending: () => false },
      state: 'listening',
    });
    await (controllerOnPage.runToolCall as (id: string, name: string, args: Record<string, unknown>) => Promise<void>).call(
      controllerOnPage,
      'c1',
      'LookUpPublished',
      { subject: 'Siemens Q120' },
    );
    // the model stays silent even when asked again, so the answer is shown and logged as it was shown
    await vi.advanceTimersByTimeAsync(13000);
    const sent = logTranscript.mock.calls
      .map((call) => (call as unknown[])[1] as RealtimeTranscriptRequest)
      .filter((r) => r.role === 'assistant');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ text: SAID, sources: [SIEMENS], basis: 'Web research' });
  });
});
