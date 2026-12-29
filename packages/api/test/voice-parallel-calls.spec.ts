import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// a spoken question can make two lookups in one response, and asking for the answer after the first has the model say half and then say it all again

const TRANSPORT = pathToFileURL(resolve(__dirname, '../../web/src/realtime/openai-transport.ts')).href;

interface FakeChannel {
  readyState: string;
  onmessage: ((e: { data: string }) => void) | null;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  close: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
}

let channel: FakeChannel;

class FakePeer {
  ontrack: unknown = null;
  addTrack = vi.fn();
  createDataChannel = (): FakeChannel => channel;
  createOffer = async () => ({ sdp: 'offer' });
  setLocalDescription = async () => undefined;
  setRemoteDescription = async () => undefined;
  close = vi.fn();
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

interface Handle {
  sendFunctionResult(callId: string, output: string): void;
}

async function connect(): Promise<Handle> {
  const { connectOpenAiRealtime } = await import(TRANSPORT);
  return connectOpenAiRealtime({ session, stream: { getTracks: () => [] }, ...callbacks() });
}

const event = (e: Record<string, unknown>): void => channel.onmessage?.({ data: JSON.stringify(e) });
const called = (callId: string, name: string): void =>
  event({ type: 'response.function_call_arguments.done', call_id: callId, name, arguments: '{}' });
const creates = (): number => channel.send.mock.calls.filter(([s]) => JSON.parse(String(s)).type === 'response.create').length;

describe('two lookups in one response are answered once, with both results', () => {
  beforeEach(() => {
    channel = { readyState: 'open', onmessage: null, onopen: null, onclose: null, close: vi.fn(), send: vi.fn() };
    vi.stubGlobal('RTCPeerConnection', FakePeer);
    vi.stubGlobal('document', { createElement: () => ({ autoplay: false, srcObject: null }) });
    vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => 'answer' }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('waits for the second result when the first comes back alone', async () => {
    const handle = await connect();
    event({ type: 'response.created' });
    called('c1', 'GetRevenueSummary');
    called('c2', 'GetCustomerItems');
    event({ type: 'response.done', response: { status: 'completed' } });
    handle.sendFunctionResult('c2', '{"spoken":"items"}');
    expect(creates()).toBe(0);
    handle.sendFunctionResult('c1', '{"spoken":"sales"}');
    expect(creates()).toBe(1);
  });

  it('withdraws an answer asked for before the response had named its second lookup', async () => {
    const handle = await connect();
    event({ type: 'response.created' });
    called('c1', 'GetRevenueSummary');
    handle.sendFunctionResult('c1', '{"spoken":"sales"}');
    called('c2', 'GetCustomerItems');
    event({ type: 'response.done', response: { status: 'completed' } });
    expect(creates()).toBe(0);
    handle.sendFunctionResult('c2', '{"spoken":"items"}');
    expect(creates()).toBe(1);
  });

  it('still answers a single lookup as soon as its result is in', async () => {
    const handle = await connect();
    event({ type: 'response.created' });
    called('c1', 'GetCustomerItems');
    event({ type: 'response.done', response: { status: 'completed' } });
    handle.sendFunctionResult('c1', '{"spoken":"items"}');
    expect(creates()).toBe(1);
  });
});
