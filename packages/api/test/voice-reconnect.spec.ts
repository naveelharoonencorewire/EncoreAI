import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// These cases exercise the retained Realtime transport explicitly.
vi.mock('../../web/src/voice-preferences', async (original) => {
  const prefs = await original<{ voicePreferences: () => Record<string, unknown> }>();
  return { ...prefs, voicePreferences: () => ({ ...prefs.voicePreferences(), model: 'gpt-realtime-2.1' }) };
});
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// a voice connection that drops mid-session left the strip saying Listening over a dead line, so the drop is noticed, tried again once, then handed to text

const CONTROLLER = pathToFileURL(resolve(__dirname, '../../web/src/realtime/voice-controller.ts')).href;
const TRANSPORT_URL = pathToFileURL(resolve(__dirname, '../../web/src/realtime/openai-transport.ts')).href;

let minted = 0;
const createSession = vi.fn(async () => {
  minted += 1;
  return {
    sessionId: `s${minted}`,
    mode: 'openai',
    clientSecret: 'secret',
    realtimeUrl: 'https://realtime.example/sdp',
    config: { tools: [] },
  };
});
const endSession = vi.fn();
type Connect = (args: Record<string, unknown>) => Promise<unknown>;
const outcomes: (() => Promise<unknown>)[] = [];
const connectOpenAiRealtime = vi.fn<Connect>(async () => (outcomes.shift() ?? (async () => handle()))());

vi.mock('../../web/src/realtime/speech', () => ({ speak: vi.fn(() => true), cancelSpeech: vi.fn(), speakable: (s: string) => s }));
vi.mock('../../web/src/realtime/openai-transport', () => ({ connectOpenAiRealtime }));
vi.mock('../../web/src/realtime/realtime-api', () => ({
  callTool: vi.fn(),
  createSession,
  endSession,
  logDiagnostics: vi.fn(),
  logTranscript: vi.fn(async () => null),
  reportTurn: vi.fn(),
  ToolCallFailed: class extends Error {},
}));

const handle = () => ({
  close: vi.fn(),
  sendFunctionResult: vi.fn(),
  sendUserText: vi.fn(),
  interrupt: vi.fn(),
  lookupsPending: () => false,
  heardSettled: () => null,
});
const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0));
};
const tracks = (): { stop: ReturnType<typeof vi.fn> }[] => [{ stop: vi.fn() }];
const dropped = (call: number): ((reason: string) => void) =>
  (connectOpenAiRealtime.mock.calls[call][0] as { onDropped: (reason: string) => void }).onDropped;

interface Controller {
  start(): Promise<void>;
  stop(): void;
  getState(): string;
}

async function live(): Promise<{ c: Controller; statuses: { state: string; hint: string }[] }> {
  const mod = await import(CONTROLLER);
  const statuses: { state: string; hint: string }[] = [];
  const c = new mod.VoiceController('tok', {
    onLine: vi.fn(),
    onStatus: (s: { state: string; hint: string }) => statuses.push(s),
    onPartial: vi.fn(),
    onAssistantPartial: vi.fn(),
  }) as Controller;
  await c.start();
  await settle();
  expect(c.getState()).toBe('listening');
  return { c, statuses };
}

describe('a voice connection that drops mid-session', () => {
  beforeEach(() => {
    minted = 0;
    outcomes.length = 0;
    createSession.mockClear();
    endSession.mockClear();
    connectOpenAiRealtime.mockClear();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: tracks, getAudioTracks: tracks }) } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is reconnected once on a new session, saying so while it does, and the old session is ended', async () => {
    const { c, statuses } = await live();
    const first = (await connectOpenAiRealtime.mock.results[0].value) as ReturnType<typeof handle>;
    dropped(0)('event channel closed');
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(endSession).toHaveBeenCalledWith('tok', 's1', 'connection_dropped');
    expect(c.getState()).toBe('connecting');
    expect(statuses.at(-1)?.hint).toMatch(/reconnecting/i);
    await settle();
    expect(createSession).toHaveBeenCalledTimes(2);
    expect(connectOpenAiRealtime).toHaveBeenCalledTimes(2);
    expect(c.getState()).toBe('listening');
  });

  it('falls back to text when the reconnect fails, with nothing left open', async () => {
    const { c } = await live();
    outcomes.push(async () => {
      throw new Error('realtime connect 500');
    });
    dropped(0)('connection failed');
    await settle();
    expect(connectOpenAiRealtime).toHaveBeenCalledTimes(2);
    expect(c.getState()).toBe('degraded_text');
    expect(endSession).toHaveBeenCalledWith('tok', 's2', 'fell_back_to_text');
  });

  it('falls back to text rather than looping when it drops again straight after reconnecting', async () => {
    const { c } = await live();
    dropped(0)('connection lost');
    await settle();
    expect(c.getState()).toBe('listening');
    dropped(1)('connection lost');
    await settle();
    expect(createSession).toHaveBeenCalledTimes(2);
    expect(c.getState()).toBe('degraded_text');
  });

  it('does not come back live when the rep stops it while it is reconnecting', async () => {
    const { c } = await live();
    dropped(0)('connection lost');
    c.stop();
    await settle();
    expect(c.getState()).toBe('idle');
    const second = connectOpenAiRealtime.mock.results[1];
    if (second) expect(((await second.value) as ReturnType<typeof handle>).close).toHaveBeenCalled();
  });

  it('keeps the rep muted across the reconnect, since they muted for the people around them', async () => {
    const { c } = await live();
    const muting = c as unknown as { setMuted(on: boolean): void; isMuted(): boolean };
    muting.setMuted(true);
    dropped(0)('connection lost');
    await settle();
    expect(c.getState()).toBe('listening');
    expect(muting.isMuted()).toBe(true);
  });

  it('holds a line typed while the channel is going, reconnects, and sends it on the new connection', async () => {
    const { c } = await live();
    const first = (await connectOpenAiRealtime.mock.results[0].value) as ReturnType<typeof handle>;
    first.sendUserText.mockReturnValue(false);
    await (c as unknown as { say(t: string): Promise<void> }).say('Which accounts have stopped buying');
    expect(c.getState()).toBe('connecting');
    await settle();
    expect(c.getState()).toBe('listening');
    const second = (await connectOpenAiRealtime.mock.results[1].value) as ReturnType<typeof handle>;
    expect(second.sendUserText).toHaveBeenCalledWith('Which accounts have stopped buying');
  });
});

interface FakeChannel {
  readyState: string;
  onmessage: unknown;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onclosing?: (() => void) | null;
  close: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
}
let channel: FakeChannel;
const peers: { connectionState: string; onconnectionstatechange: (() => void) | null }[] = [];

class FakePeer {
  ontrack: unknown = null;
  connectionState = 'connected';
  onconnectionstatechange: (() => void) | null = null;
  constructor() {
    peers.push(this);
  }
  addTrack = vi.fn();
  createDataChannel = (): FakeChannel => channel;
  createOffer = async () => ({ sdp: 'offer' });
  setLocalDescription = async () => undefined;
  setRemoteDescription = async () => undefined;
  close = vi.fn();
}

describe('the transport notices a drop', () => {
  const onDropped = vi.fn();
  async function connect(): Promise<{ close(): void }> {
    vi.doUnmock('../../web/src/realtime/openai-transport');
    const real = (await vi.importActual(TRANSPORT_URL)) as { connectOpenAiRealtime: (a: unknown) => Promise<{ close(): void }> };
    const noop = vi.fn();
    return real.connectOpenAiRealtime({
      session: {
        clientSecret: 'secret',
        realtimeUrl: 'https://realtime.example/sdp',
        sessionId: 's1',
        mode: 'openai',
        config: { tools: [] },
      },
      stream: { getTracks: () => [] },
      onFunctionCall: noop,
      onTranscript: noop,
      onAssistantDelta: noop,
      onModelSpeaking: noop,
      onModelDone: noop,
      onUserSpeechStarted: noop,
      onTurnFinished: noop,
      onError: noop,
      onDropped,
    });
  }

  beforeEach(() => {
    onDropped.mockClear();
    channel = { readyState: 'open', onmessage: null, onopen: null, onclose: null, close: vi.fn(), send: vi.fn() };
    vi.stubGlobal('RTCPeerConnection', FakePeer);
    vi.stubGlobal('document', { createElement: () => ({ autoplay: false, srcObject: null }) });
    vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => 'answer' }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('when the event channel closes without being asked to, once', async () => {
    await connect();
    channel.onclose?.();
    channel.onclose?.();
    expect(onDropped).toHaveBeenCalledTimes(1);
  });

  // a channel takes a while to finish closing, and a line typed in between is refused
  it('as soon as the event channel starts to close', async () => {
    await connect();
    channel.onclosing?.();
    expect(onDropped).toHaveBeenCalledTimes(1);
  });

  it('not when the session closes it', async () => {
    const h = await connect();
    h.close();
    channel.onclose?.();
    peers.at(-1)!.connectionState = 'failed';
    peers.at(-1)!.onconnectionstatechange?.();
    expect(onDropped).not.toHaveBeenCalled();
  });

  it('when the peer connection fails', async () => {
    await connect();
    peers.at(-1)!.connectionState = 'failed';
    peers.at(-1)!.onconnectionstatechange?.();
    expect(onDropped).toHaveBeenCalledTimes(1);
  });

  it('when it stays disconnected, but not for a moment that recovers', async () => {
    vi.useFakeTimers();
    await connect();
    peers.at(-1)!.connectionState = 'disconnected';
    peers.at(-1)!.onconnectionstatechange?.();
    await vi.advanceTimersByTimeAsync(2000);
    peers.at(-1)!.connectionState = 'connected';
    peers.at(-1)!.onconnectionstatechange?.();
    await vi.advanceTimersByTimeAsync(10000);
    expect(onDropped).not.toHaveBeenCalled();
    peers.at(-1)!.connectionState = 'disconnected';
    peers.at(-1)!.onconnectionstatechange?.();
    await vi.advanceTimersByTimeAsync(10000);
    expect(onDropped).toHaveBeenCalledTimes(1);
  });
});
