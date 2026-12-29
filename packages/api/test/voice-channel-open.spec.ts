import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// the session reads as listening once connected, so a line typed then is refused and lost if the event channel is still opening

const TRANSPORT = pathToFileURL(resolve(__dirname, '../../web/src/realtime/openai-transport.ts')).href;

interface FakeChannel {
  readyState: string;
  onmessage: unknown;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  close: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
}

let channel: FakeChannel;
const peerClosed = vi.fn();

class FakePeer {
  ontrack: unknown = null;
  addTrack = vi.fn();
  createDataChannel = (): FakeChannel => channel;
  createOffer = async () => ({ sdp: 'offer' });
  setLocalDescription = async () => undefined;
  setRemoteDescription = async () => undefined;
  close = peerClosed;
}

const callbacks = () => ({
  onFunctionCall: vi.fn(),
  onTranscript: vi.fn(),
  onAssistantDelta: vi.fn(),
  onModelSpeaking: vi.fn(),
  onModelDone: vi.fn(),
  onUserSpeechStarted: vi.fn(),
  onTurnFinished: vi.fn(),
  onError: vi.fn(),
});

const session = {
  clientSecret: 'secret',
  realtimeUrl: 'https://realtime.example/sdp',
  sessionId: 's1',
  mode: 'openai',
  config: { tools: [] },
};

function stream(): { stream: unknown; tracks: { stop: ReturnType<typeof vi.fn> }[] } {
  const tracks = [{ stop: vi.fn() }];
  return { stream: { getTracks: () => tracks }, tracks };
}

describe('the transport is connected only once its event channel is open', () => {
  beforeEach(() => {
    peerClosed.mockClear();
    channel = { readyState: 'connecting', onmessage: null, onopen: null, onclose: null, close: vi.fn(), send: vi.fn() };
    vi.stubGlobal('RTCPeerConnection', FakePeer);
    vi.stubGlobal('document', { createElement: () => ({ autoplay: false, srcObject: null }) });
    vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => 'answer' }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('waits for the channel to open, so a line typed at once is sent rather than refused', async () => {
    const { connectOpenAiRealtime } = await import(TRANSPORT);
    let handle: { sendUserText(t: string): boolean } | null = null;
    const connecting = connectOpenAiRealtime({ session, stream: stream().stream, ...callbacks() }).then((h: typeof handle) => (handle = h));
    await new Promise((r) => setTimeout(r, 10));
    expect(handle).toBeNull();
    channel.readyState = 'open';
    channel.onopen?.();
    await connecting;
    expect(handle!.sendUserText('Which accounts have stopped buying')).toBe(true);
    expect(channel.send).toHaveBeenCalledWith(expect.stringContaining('Which accounts have stopped buying'));
  });

  it('connects at once when the channel is already open', async () => {
    channel.readyState = 'open';
    const { connectOpenAiRealtime } = await import(TRANSPORT);
    await expect(connectOpenAiRealtime({ session, stream: stream().stream, ...callbacks() })).resolves.toBeTruthy();
  });

  it('fails, and releases the microphone, when the channel never opens', async () => {
    vi.useFakeTimers();
    const { connectOpenAiRealtime } = await import(TRANSPORT);
    const { stream: s, tracks } = stream();
    const connecting = connectOpenAiRealtime({ session, stream: s, ...callbacks() });
    const failed = expect(connecting).rejects.toThrow(/channel/);
    await vi.advanceTimersByTimeAsync(20000);
    await failed;
    for (const t of tracks) expect(t.stop).toHaveBeenCalledTimes(1);
    expect(peerClosed).toHaveBeenCalledTimes(1);
  });

  it('fails when the channel closes before it opens', async () => {
    const { connectOpenAiRealtime } = await import(TRANSPORT);
    const connecting = connectOpenAiRealtime({ session, stream: stream().stream, ...callbacks() });
    await new Promise((r) => setTimeout(r, 10));
    channel.readyState = 'closed';
    channel.onclose?.();
    await expect(connecting).rejects.toThrow(/channel/);
  });
});
