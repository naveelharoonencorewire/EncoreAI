import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PermissionScope, RealtimeReaderResponse } from '@nudge/shared';
import { FakeRealtimeBroker, OpenAiRealtimeBroker, READER_INSTRUCTIONS, READER_MODEL_DEFAULT } from '../src/realtime/realtime.broker';

// read aloud speaks in the conversation's voice through a reader session, tried twice, and the browser voice reads only on a server offline on purpose

const speak = vi.fn(() => true);
vi.mock('../../web/src/realtime/speech', () => ({
  speak,
  cancelSpeech: vi.fn(),
  speakable: (s: string) => s.replace(/^#+\s*/gm, '').trim(),
}));

const READER = pathToFileURL(resolve(__dirname, '../../web/src/realtime/reader.ts')).href;

const SCOPE: PermissionScope = { tenantId: '1', userId: 'u1', displayName: 'Rep', roles: ['rep'], custIds: [], allowedCategories: [] };

describe('the reader session the server mints', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks for the reader model in the session voice with no tools and nothing listened to', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ value: 'ek_1' }) }));
    vi.stubGlobal('fetch', fetchMock);
    const broker = new OpenAiRealtimeBroker({ apiKey: 'k', model: 'gpt-realtime-2.1', voice: 'echo', language: 'en', speed: 1.15 });
    const reader = await broker.createReader(SCOPE);
    expect(reader).toEqual({ mode: 'openai', clientSecret: 'ek_1', realtimeUrl: 'https://api.openai.com/v1/realtime/calls' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }];
    expect(url).toBe('https://api.openai.com/v1/realtime/client_secrets');
    const session = (JSON.parse(init.body) as { session: Record<string, unknown> }).session;
    expect(session.model).toBe(READER_MODEL_DEFAULT);
    expect(session.instructions).toBe(READER_INSTRUCTIONS);
    expect(session.tools).toBeUndefined();
    expect(session.audio).toEqual({ input: { turn_detection: null }, output: { voice: 'echo', speed: 1.15 } });
    expect(JSON.stringify(session)).not.toContain('u1');
  });

  it('takes the reader model from its setting', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ value: 'ek_1' }) }));
    vi.stubGlobal('fetch', fetchMock);
    await new OpenAiRealtimeBroker({
      apiKey: 'k',
      model: 'm',
      voice: 'marin',
      language: 'en',
      speed: 1,
      readerModel: 'gpt-realtime-2.1',
    }).createReader(SCOPE);
    const init = (fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1];
    expect((JSON.parse(init.body) as { session: { model: string } }).session.model).toBe('gpt-realtime-2.1');
  });

  it('is a fake with no key offline', async () => {
    expect(await new FakeRealtimeBroker().createReader(SCOPE)).toEqual({ mode: 'fake', clientSecret: null, realtimeUrl: null });
  });
});

interface FakeChannel {
  onmessage: ((e: { data: string }) => void) | null;
  onopen: (() => void) | null;
  close: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
}

let channel: FakeChannel;
let peers: FakePeer[];

class FakePeer {
  ontrack: unknown = null;
  transceivers: Array<[string, unknown]> = [];
  addTrack = vi.fn();
  close = vi.fn();
  constructor() {
    peers.push(this);
  }
  addTransceiver = (kind: string, init: unknown): void => {
    this.transceivers.push([kind, init]);
  };
  createDataChannel = (): FakeChannel => channel;
  createOffer = async () => ({ sdp: 'offer' });
  setLocalDescription = async () => undefined;
  setRemoteDescription = async () => {
    queueMicrotask(() => channel.onopen?.());
  };
}

const event = (e: Record<string, unknown>): void => channel.onmessage?.({ data: JSON.stringify(e) });
const openai = async (): Promise<RealtimeReaderResponse> => ({
  mode: 'openai',
  clientSecret: 'ek_1',
  realtimeUrl: 'https://realtime.example/calls',
});

describe('read aloud in the page', () => {
  beforeEach(() => {
    speak.mockClear();
    peers = [];
    channel = { onmessage: null, onopen: null, close: vi.fn(), send: vi.fn() };
    vi.stubGlobal('RTCPeerConnection', FakePeer);
    vi.stubGlobal('document', { createElement: () => ({ autoplay: false, srcObject: null }) });
    vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => 'answer' }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the answer to a receive-only reader and leaves the browser voice silent', async () => {
    const { readAloud } = await import(READER);
    const reading = readAloud('u1', '## GREENHECK\nTotal orders: 27,619', openai);
    await vi.waitFor(() => expect(channel.send).toHaveBeenCalledTimes(2));
    event({ type: 'output_audio_buffer.started' });
    expect(await reading).toBe('voice');
    expect(peers[0].transceivers).toEqual([['audio', { direction: 'recvonly' }]]);
    expect(peers[0].addTrack).not.toHaveBeenCalled();
    const item = JSON.parse(channel.send.mock.calls[0][0] as string) as { item: { content: Array<{ text: string }> } };
    expect(item.item.content[0].text).toBe('GREENHECK\nTotal orders: 27,619');
    expect(JSON.parse(channel.send.mock.calls[1][0] as string)).toEqual({ type: 'response.create' });
    expect(speak).not.toHaveBeenCalled();
  });

  it('closes the line once the reading has played out', async () => {
    const { readAloud } = await import(READER);
    const reading = readAloud('u1', 'Total orders: 27,619', openai);
    await vi.waitFor(() => expect(channel.send).toHaveBeenCalledTimes(2));
    event({ type: 'output_audio_buffer.started' });
    await reading;
    event({ type: 'output_audio_buffer.stopped' });
    expect(peers[0].close).toHaveBeenCalled();
  });

  it('falls back to the browser voice offline', async () => {
    const { readAloud } = await import(READER);
    const fake = async (): Promise<RealtimeReaderResponse> => ({ mode: 'fake', clientSecret: null, realtimeUrl: null });
    expect(await readAloud('u1', 'Total orders: 27,619', fake)).toBe('browser');
    expect(speak).toHaveBeenCalledWith('Total orders: 27,619');
  });

  it('tries the reader twice when it cannot be had, then leaves the answer on screen and never uses the browser voice', async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });
    const { readAloud, READ_ALOUD_FAILED } = await import(READER);
    const failing = vi.fn(async (): Promise<RealtimeReaderResponse> => {
      throw new Error('reader 500');
    });
    expect(await readAloud('u1', 'Total orders: 27,619', failing)).toBe('failed');
    expect(failing).toHaveBeenCalledTimes(2);
    expect(speak).not.toHaveBeenCalled();
    expect((dispatchEvent.mock.calls[0][0] as CustomEvent).detail).toBe(READ_ALOUD_FAILED);
  });

  it('leaves the answer on screen when the connection is refused twice', async () => {
    vi.stubGlobal('window', { dispatchEvent: vi.fn() });
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 400, text: async () => 'bad offer' }));
    const { readAloud } = await import(READER);
    expect(await readAloud('u1', 'Total orders: 27,619', openai)).toBe('failed');
    expect(peers).toHaveLength(2);
    expect(peers.every((p) => p.close.mock.calls.length > 0)).toBe(true);
    expect(speak).not.toHaveBeenCalled();
  });

  it('reads it on the second try when the first reader errors before speaking', async () => {
    const { readAloud } = await import(READER);
    const reading = readAloud('u1', 'Total orders: 27,619', openai);
    await vi.waitFor(() => expect(channel.send).toHaveBeenCalledTimes(2));
    event({ type: 'error', error: { message: 'no' } });
    await vi.waitFor(() => expect(channel.send).toHaveBeenCalledTimes(4));
    event({ type: 'output_audio_buffer.started' });
    expect(await reading).toBe('voice');
    expect(speak).not.toHaveBeenCalled();
  });

  it('stops the first reading when another answer is read', async () => {
    const { readAloud } = await import(READER);
    const first = readAloud('u1', 'Total orders: 27,619', openai);
    await vi.waitFor(() => expect(channel.send).toHaveBeenCalledTimes(2));
    event({ type: 'output_audio_buffer.started' });
    await first;
    const firstChannel = channel;
    channel = { onmessage: null, onopen: null, close: vi.fn(), send: vi.fn() };
    const second = readAloud('u1', 'Average order value: $680', openai);
    expect(firstChannel.close).toHaveBeenCalled();
    await vi.waitFor(() => expect(channel.send).toHaveBeenCalledTimes(2));
    event({ type: 'output_audio_buffer.started' });
    expect(await second).toBe('voice');
  });
});
