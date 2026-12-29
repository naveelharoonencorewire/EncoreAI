import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// a reply the rep talks over is still posted for the grounding check, and on screen it reads as cut off, so it never looks like a broken sentence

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

const session = {
  clientSecret: 'secret',
  realtimeUrl: 'https://realtime.example/sdp',
  sessionId: 's1',
  mode: 'openai',
  config: { tools: [] },
};

const event = (e: Record<string, unknown>): void => channel.onmessage?.({ data: JSON.stringify(e) });

async function said(deltas: string[], status: string, transcript?: string): Promise<Array<[string, string]>> {
  const onTranscript = vi.fn();
  const { connectOpenAiRealtime } = await import(TRANSPORT);
  await connectOpenAiRealtime({
    session,
    stream: { getTracks: () => [] },
    onFunctionCall: vi.fn(),
    onTranscript,
    onAssistantDelta: vi.fn(),
    onModelSpeaking: vi.fn(),
    onModelDone: vi.fn(),
    onUserSpeechStarted: vi.fn(),
    onTurnFinished: vi.fn(),
    onError: vi.fn(),
  });
  event({ type: 'response.created' });
  event({ type: 'response.output_item.added', item: { id: 'i1' } });
  for (const delta of deltas) event({ type: 'response.output_audio_transcript.delta', delta });
  if (transcript) event({ type: 'response.output_audio_transcript.done', transcript });
  event({ type: 'response.done', response: { status } });
  return onTranscript.mock.calls as Array<[string, string]>;
}

describe('a reply cut off when the rep speaks', () => {
  beforeEach(() => {
    channel = { readyState: 'open', onmessage: null, onopen: null, onclose: null, close: vi.fn(), send: vi.fn() };
    vi.stubGlobal('RTCPeerConnection', FakePeer);
    vi.stubGlobal('document', { createElement: () => ({ autoplay: false, srcObject: null }) });
    vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => 'answer' }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is posted with what was said and marked as cut off', async () => {
    const calls = await said(['Which account is it? ', "I don't have a"], 'cancelled');
    expect(calls).toEqual([['assistant', "Which account is it? I don't have a..."]]);
  });

  it('leaves a whole reply as it was said', async () => {
    const calls = await said(['Which account do you mean?'], 'completed', 'Which account do you mean?');
    expect(calls).toEqual([['assistant', 'Which account do you mean?']]);
  });
});
