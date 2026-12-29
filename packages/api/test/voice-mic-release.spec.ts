import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// closing the peer connection does not stop the tracks it was fed, so the microphone stays live after a session ends or fails to open

const TRANSPORT = pathToFileURL(resolve(__dirname, '../../web/src/realtime/openai-transport.ts')).href;

interface FakeTrack {
  stop: ReturnType<typeof vi.fn>;
}

function fakeStream(): { stream: unknown; tracks: FakeTrack[] } {
  const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
  return { stream: { getTracks: () => tracks }, tracks };
}

const peerClosed = vi.fn();

// the browser pieces the transport touches at call time, stood in for so the lifecycle can be driven from a test
class FakePeer {
  ontrack: unknown = null;
  addTrack = vi.fn();
  createDataChannel = () => ({ onmessage: null, readyState: 'open', close: vi.fn(), send: vi.fn() });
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

describe('the transport releases the microphone', () => {
  beforeEach(() => {
    peerClosed.mockClear();
    vi.stubGlobal('RTCPeerConnection', FakePeer);
    vi.stubGlobal('document', { createElement: () => ({ autoplay: false, srcObject: null }) });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stops every track when the handle is closed', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => 'answer' }));
    const { connectOpenAiRealtime } = await import(TRANSPORT);
    const { stream, tracks } = fakeStream();
    const handle = await connectOpenAiRealtime({ session, stream, ...callbacks() });
    for (const t of tracks) expect(t.stop).not.toHaveBeenCalled();
    handle.close();
    for (const t of tracks) expect(t.stop).toHaveBeenCalledTimes(1);
    expect(peerClosed).toHaveBeenCalledTimes(1);
  });

  it('stops every track and closes the peer when the handshake is refused', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 401, text: async () => 'no' }));
    const { connectOpenAiRealtime } = await import(TRANSPORT);
    const { stream, tracks } = fakeStream();
    await expect(connectOpenAiRealtime({ session, stream, ...callbacks() })).rejects.toThrow('realtime connect 401');
    for (const t of tracks) expect(t.stop).toHaveBeenCalledTimes(1);
    expect(peerClosed).toHaveBeenCalledTimes(1);
  });

  it('stops every track when the handshake throws before the offer is answered', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('network gone');
    });
    const { connectOpenAiRealtime } = await import(TRANSPORT);
    const { stream, tracks } = fakeStream();
    await expect(connectOpenAiRealtime({ session, stream, ...callbacks() })).rejects.toThrow('network gone');
    for (const t of tracks) expect(t.stop).toHaveBeenCalledTimes(1);
  });
});
