import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// These cases exercise the retained Realtime transport explicitly.
vi.mock('../../web/src/voice-preferences', async (original) => {
  const prefs = await original<{ voicePreferences: () => Record<string, unknown> }>();
  return { ...prefs, voicePreferences: () => ({ ...prefs.voicePreferences(), model: 'gpt-realtime-2.1' }) };
});
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// a stop while the microphone prompt or the handshake is still pending has nothing to close, so what arrives afterwards stays open

const CONTROLLER = pathToFileURL(resolve(__dirname, '../../web/src/realtime/voice-controller.ts')).href;
const REALTIME_API = pathToFileURL(resolve(__dirname, '../../web/src/realtime/realtime-api.ts')).href;

// kept runnable in the API's Node-only TypeScript project
interface ContextTransport {
  onTranscript(role: 'assistant' | 'user', text: string): void;
  onDropped(reason: string): void;
  onFunctionCall(call: { callId: string; name: string; args: Record<string, unknown>; turnId: string; exchangeId: string }): void;
}

const session = {
  clientSecret: 'secret',
  realtimeUrl: 'https://realtime.example/sdp',
  sessionId: 's1',
  mode: 'openai',
  config: { tools: [] },
};

const speak = vi.fn(() => true);
let resolveConnect: (h: unknown) => void = () => {};
const connectOpenAiRealtime = vi.fn(
  () =>
    new Promise((r) => {
      resolveConnect = r;
    }),
);
let resolveMedia: (s: unknown) => void = () => {};
const createSession = vi.fn(async () => session);
const endSession = vi.fn();
const callTool = vi.fn();

vi.mock('../../web/src/realtime/speech', () => ({ speak, cancelSpeech: vi.fn(), speakable: (s: string) => s }));
vi.mock('../../web/src/realtime/openai-transport', () => ({ connectOpenAiRealtime }));
vi.mock('../../web/src/realtime/realtime-api', () => ({
  callTool,
  createSession,
  endSession,
  logDiagnostics: vi.fn(),
  logTranscript: vi.fn(async () => null),
  reportTurn: vi.fn(),
  ToolCallFailed: class extends Error {},
}));

function fakeStream(): { stream: unknown; tracks: Array<{ stop: ReturnType<typeof vi.fn> }> } {
  const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
  return { stream: { getTracks: () => tracks }, tracks };
}

const settle = async (): Promise<void> => {
  await new Promise((r) => setTimeout(r, 0));
};

describe('push-to-talk capture during startup and reconnects', () => {
  beforeEach(() => {
    connectOpenAiRealtime.mockClear();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => (key === 'nudge.voice-preferences' ? JSON.stringify({ inputMode: 'push-to-talk' }) : null),
    });
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: () =>
          new Promise((resolve) => {
            resolveMedia = resolve;
          }),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('disables capture before the WebRTC handshake and releases it if startup is cancelled', async () => {
    const mod = await import(CONTROLLER);
    const c = new mod.VoiceController('tok', { onLine: vi.fn(), onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial: vi.fn() });
    const starting = c.start();
    await settle();
    const track = { enabled: true, stop: vi.fn() };
    resolveMedia({ getTracks: () => [track], getAudioTracks: () => [track] });
    await settle();
    expect(track.enabled).toBe(false);
    c.stop('app_backgrounded');
    const close = vi.fn();
    resolveConnect({ close });
    await starting;
    expect(track.stop).toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it('keeps mute from opening a push-to-talk track and forwards cancellation to the transport', async () => {
    const mod = await import(CONTROLLER);
    const onStatus = vi.fn();
    const c = new mod.VoiceController('tok', { onLine: vi.fn(), onStatus, onPartial: vi.fn(), onAssistantPartial: vi.fn() });
    const starting = c.start();
    await settle();
    const track = { enabled: true, stop: vi.fn() };
    resolveMedia({ getTracks: () => [track], getAudioTracks: () => [track] });
    await settle();
    const handle = { close: vi.fn(), beginPushToTalk: vi.fn(() => true), endPushToTalk: vi.fn(), interrupt: vi.fn() };
    resolveConnect(handle);
    await starting;
    c.setMuted(false);
    c.listenOnce();
    expect(track.enabled).toBe(false);
    c.beginPushToTalk();
    expect(handle.beginPushToTalk).toHaveBeenCalledOnce();
    expect(onStatus.mock.lastCall?.[0].holding).toBe(true);
    c.endPushToTalk(true);
    expect(handle.endPushToTalk).toHaveBeenCalledWith(true);
    expect(onStatus.mock.lastCall?.[0].holding).toBe(false);
    c.stop();
  });
});

describe('the controller releases a microphone that arrives after stop', () => {
  beforeEach(() => {
    connectOpenAiRealtime.mockClear();
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: () =>
          new Promise((r) => {
            resolveMedia = r;
          }),
      },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stops the tracks when permission is granted after the session was stopped', async () => {
    const mod = await import(CONTROLLER);
    const c = new mod.VoiceController('tok', { onLine: vi.fn(), onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial: vi.fn() });
    const starting = c.start();
    await settle();
    c.stop();
    const { stream, tracks } = fakeStream();
    resolveMedia(stream);
    await starting;
    for (const t of tracks) expect(t.stop).toHaveBeenCalledTimes(1);
    expect(connectOpenAiRealtime).not.toHaveBeenCalled();
  });

  // stop is offered while the session is still being minted, and nothing after that wait once looked to see it had been pressed
  it('ends a session minted after the session was stopped, and never asks for the microphone', async () => {
    const api = (await import(REALTIME_API)) as unknown as {
      createSession: ReturnType<typeof vi.fn>;
      endSession: ReturnType<typeof vi.fn>;
    };
    let mint: (s: unknown) => void = () => {};
    api.createSession.mockImplementationOnce(
      () =>
        new Promise((r) => {
          mint = r;
        }),
    );
    api.endSession.mockClear();
    const getUserMedia = vi.fn();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    const mod = await import(CONTROLLER);
    const c = new mod.VoiceController('tok', { onLine: vi.fn(), onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial: vi.fn() });
    const starting = c.start();
    await settle();
    c.stop();
    mint({ ...session, sessionId: 'late' });
    await starting;
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(connectOpenAiRealtime).not.toHaveBeenCalled();
    expect(api.endSession).toHaveBeenCalledWith('tok', 'late', 'user_stopped');
    expect(c.getState()).toBe('idle');
  });

  it('closes a connection that comes up after the session was stopped', async () => {
    const mod = await import(CONTROLLER);
    const c = new mod.VoiceController('tok', { onLine: vi.fn(), onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial: vi.fn() });
    const starting = c.start();
    await settle();
    const media = fakeStream();
    resolveMedia(media.stream);
    // the handshake is in flight when the rep stops
    await settle();
    expect(connectOpenAiRealtime).toHaveBeenCalledTimes(1);
    c.stop();
    for (const track of media.tracks) expect(track.stop).toHaveBeenCalledTimes(1);
    const handle = { close: vi.fn(), sendFunctionResult: vi.fn(), interrupt: vi.fn(), lookupsPending: () => false };
    resolveConnect(handle);
    await starting;
    expect(handle.close).toHaveBeenCalledTimes(1);
    expect(c.getState()).toBe('idle');
  });
});

describe('backgrounding during the session request', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('ends the late session without requesting a microphone or restarting voice', async () => {
    let resolveSession: (value: typeof session) => void = () => {};
    createSession.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSession = resolve;
        }),
    );
    const getUserMedia = vi.fn();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    const mod = await import(CONTROLLER);
    const c = new mod.VoiceController('tok', { onLine: vi.fn(), onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial: vi.fn() });
    const starting = c.start();
    c.stop('app_backgrounded');
    resolveSession(session);
    await starting;
    expect(c.getState()).toBe('idle');
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(endSession).toHaveBeenCalledWith('tok', session.sessionId, 'user_stopped');
  });
});

describe('the conversation used when voice starts and reconnects', () => {
  beforeEach(() => {
    createSession.mockClear();
    connectOpenAiRealtime.mockClear();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => fakeStream().stream } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads the current chat and thread each time, and ignores a thread result after leaving that chat', async () => {
    const mod = await import(CONTROLLER);
    let conversation = { conversationId: 'chat', threadId: 'from-text' };
    const onThread = vi.fn((threadId: string) => {
      conversation = { ...conversation, threadId };
    });
    const c = new mod.VoiceController(
      'tok',
      {
        onLine: vi.fn(),
        onStatus: vi.fn(),
        onPartial: vi.fn(),
        onAssistantPartial: vi.fn(),
        onThread,
      },
      () => conversation,
    );
    const handle = {
      close: vi.fn(),
      sendFunctionResult: vi.fn(),
      interrupt: vi.fn(),
      lookupsPending: () => false,
      heardSettled: () => null,
    };
    try {
      const starting = c.start();
      await settle();
      resolveConnect(handle);
      await starting;
      expect(createSession).toHaveBeenLastCalledWith('tok', { conversationId: 'chat', threadId: 'from-text', model: 'gpt-realtime-2.1' });
      const transport = (connectOpenAiRealtime.mock.calls[0] as unknown as [ContextTransport])[0];
      callTool.mockResolvedValueOnce({
        callId: 'c1',
        outcome: 'answered',
        ok: true,
        threadId: 'from-voice',
        spoken: 'Reply',
        written: 'Reply',
        figures: [],
        asOf: null,
        refused: false,
      });
      transport.onFunctionCall({ callId: 'c1', name: 'AskNudge', args: { asked: 'Their sales?' }, turnId: 't1', exchangeId: 'e1' });
      await settle();
      expect(onThread).toHaveBeenLastCalledWith('from-voice');
      transport.onDropped('network changed');
      await settle();
      expect(createSession).toHaveBeenLastCalledWith('tok', { conversationId: 'chat', threadId: 'from-voice', model: 'gpt-realtime-2.1' });
      resolveConnect(handle);
      await settle();
      const reconnect = (connectOpenAiRealtime.mock.calls[1] as unknown as [ContextTransport])[0];
      let finish: (value: unknown) => void = () => {};
      callTool.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      reconnect.onFunctionCall({ callId: 'c2', name: 'AskNudge', args: { asked: 'Their orders?' }, turnId: 't2', exchangeId: 'e2' });
      await settle();
      c.stop();
      conversation = { conversationId: 'new-chat', threadId: 'different-thread' };
      finish({ callId: 'c2', threadId: 'old-thread' });
      await settle();
      expect(onThread).toHaveBeenCalledTimes(1);
      const again = c.start();
      await settle();
      expect(createSession).toHaveBeenLastCalledWith('tok', { ...conversation, model: 'gpt-realtime-2.1' });
      resolveConnect(handle);
      await again;
    } finally {
      c.stop();
    }
  });
});

describe('a transport error once the session is live', () => {
  beforeEach(() => {
    connectOpenAiRealtime.mockClear();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => fakeStream().stream } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('closes the connection and the microphone with it, rather than leaving them live under the error', async () => {
    const mod = await import(CONTROLLER);
    const c = new mod.VoiceController('tok', { onLine: vi.fn(), onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial: vi.fn() });
    const starting = c.start();
    await settle();
    await settle();
    expect(connectOpenAiRealtime).toHaveBeenCalledTimes(1);
    const handle = { close: vi.fn(), sendFunctionResult: vi.fn(), interrupt: vi.fn(), lookupsPending: () => false };
    resolveConnect(handle);
    await starting;
    expect(c.getState()).toBe('listening');
    const args = (connectOpenAiRealtime.mock.calls[0] as unknown as [{ onError: (m: string) => void }])[0];
    args.onError('server_error');
    expect(handle.close).toHaveBeenCalledTimes(1);
    expect(c.getState()).toBe('error');
  });

  it('ignores queued transport callbacks after background cleanup', async () => {
    const mod = await import(CONTROLLER);
    const onLine = vi.fn();
    const onAssistantPartial = vi.fn();
    const c = new mod.VoiceController('tok', { onLine, onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial });
    const starting = c.start();
    await settle();
    resolveConnect({ close: vi.fn(), sendFunctionResult: vi.fn(), interrupt: vi.fn(), lookupsPending: () => false });
    await starting;
    const transport = (
      connectOpenAiRealtime.mock.calls[0] as unknown as [
        {
          onTranscript: (role: string, text: string) => void;
          onAssistantDelta: (text: string) => void;
          onDropped: (reason: string) => void;
          onModelSpeaking: () => void;
        },
      ]
    )[0];
    c.stop('app_backgrounded');
    onAssistantPartial.mockClear();
    transport.onTranscript('assistant', 'A reply from the old session');
    transport.onAssistantDelta('An old partial');
    transport.onModelSpeaking();
    transport.onDropped('old connection');
    expect(onLine).not.toHaveBeenCalled();
    expect(onAssistantPartial).not.toHaveBeenCalled();
    expect(c.getState()).toBe('idle');
  });
});

describe('the first word of a live answer', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('cancels the silence fallback before the model finishes its answer', async () => {
    vi.useFakeTimers();
    speak.mockClear();
    connectOpenAiRealtime.mockClear();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => fakeStream().stream } });
    callTool.mockResolvedValueOnce({
      callId: 'c1',
      ok: true,
      outcome: 'answered',
      spoken: 'Williams Collective placed 459 orders.',
      written: 'Orders: 459',
      figures: ['Total orders: 459'],
      asOf: 'June 2025',
      refused: false,
    });
    const mod = await import(CONTROLLER);
    const onAssistantPartial = vi.fn();
    const c = new mod.VoiceController('tok', { onLine: vi.fn(), onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial });
    const starting = c.start();
    await vi.advanceTimersByTimeAsync(0);
    const sendFunctionResult = vi.fn();
    resolveConnect({ close: vi.fn(), sendFunctionResult, interrupt: vi.fn(), lookupsPending: () => false, heardSettled: () => null });
    await starting;
    const transport = (
      connectOpenAiRealtime.mock.calls[0] as unknown as [
        {
          onFunctionCall: (call: {
            callId: string;
            name: string;
            args: Record<string, unknown>;
            turnId: string;
            exchangeId: string;
          }) => void;
          onAssistantDelta: (text: string) => void;
        },
      ]
    )[0];
    try {
      transport.onFunctionCall({
        callId: 'c1',
        name: 'GetRevenueSummary',
        args: { customerName: 'Williams Collective' },
        turnId: 'turn1',
        exchangeId: 'exchange1',
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(sendFunctionResult).toHaveBeenCalledOnce();
      // no finished transcript arrives, so the first partial alone has to cancel the fallback audio
      transport.onAssistantDelta('Williams');
      await vi.advanceTimersByTimeAsync(7000);
      expect(onAssistantPartial).toHaveBeenCalledWith('Williams');
      expect(speak).not.toHaveBeenCalled();
    } finally {
      c.stop();
    }
  });
});

describe('table sources on a live voice answer', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('shows source references with the spoken transcript and keeps them out of the model output', async () => {
    connectOpenAiRealtime.mockClear();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => fakeStream().stream } });
    const location = { threadId: 'thread', messageId: 'message' };
    const sources = [
      {
        id: 'source',
        title: 'Revenue',
        table: 'NudgeRevenueTable',
        asOf: '2026-01-31',
        capturedAt: '2026-02-01T00:00:00Z',
        rowCount: 1,
        location,
      },
    ];
    callTool.mockResolvedValueOnce({
      callId: 's1',
      ok: true,
      outcome: 'answered',
      spoken: 'Sales were $100.',
      written: 'Sales: $100',
      figures: ['Sales: $100'],
      asOf: '2026-01-31',
      refused: false,
      tableSources: sources,
      sourceLocation: location,
    });
    const mod = await import(CONTROLLER);
    const onLine = vi.fn(),
      sendFunctionResult = vi.fn();
    const c = new mod.VoiceController('tok', { onLine, onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial: vi.fn() });
    try {
      const starting = c.start();
      await settle();
      resolveConnect({ close: vi.fn(), sendFunctionResult, interrupt: vi.fn(), lookupsPending: () => false, heardSettled: () => null });
      await starting;
      const transport = (connectOpenAiRealtime.mock.calls[0] as unknown as [ContextTransport])[0];
      transport.onFunctionCall({
        callId: 's1',
        name: 'GetRevenueSummary',
        args: { customerName: 'Williams Collective' },
        turnId: 't1',
        exchangeId: 'e1',
      });
      await settle();
      expect(sendFunctionResult).toHaveBeenCalledOnce();
      const modelOutput = JSON.parse(sendFunctionResult.mock.calls[0][1]);
      expect(modelOutput).not.toHaveProperty('tableSources');
      expect(modelOutput).not.toHaveProperty('sourceLocation');
      transport.onTranscript('assistant', 'Sales were $100.');
      expect(onLine).toHaveBeenLastCalledWith(expect.objectContaining({ tableSources: sources, sourceLocation: location }));
    } finally {
      c.stop();
    }
  });
});
