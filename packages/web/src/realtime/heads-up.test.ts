import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HEADS_UP_SCHEDULE, headsUpKind, headsUpLine, RESEARCH_TOOL } from '@nudge/shared';
import { ResponseGate } from './response-gate';
import { connectOpenAiRealtime } from './openai-transport';
import type { OpenAiConnectArgs } from './openai-transport';

describe('the heads-up wording', () => {
  it('speaks of a web search when any running lookup is one, and of pulling it up otherwise', () => {
    expect(headsUpKind([RESEARCH_TOOL])).toBe('research');
    expect(headsUpKind(['GetRevenueSummary', RESEARCH_TOOL])).toBe('research');
    expect(headsUpKind(['GetRevenueSummary'])).toBe('account');
  });

  it('says the search is on the web, and rotates so two searches in a row sound different', () => {
    expect(headsUpLine('research', 0, 0)).toMatch(/web|online/i);
    expect(headsUpLine('research', 0, 1)).not.toBe(headsUpLine('research', 0, 0));
    expect(headsUpLine('research', 1, 0)).toMatch(/still/i);
    expect(headsUpLine('account', 0, 0)).not.toMatch(/web|online/i);
  });

  it('keeps every line short enough to say in one breath', () => {
    for (const kind of ['research', 'account'] as const) {
      for (let which = 0; which < HEADS_UP_SCHEDULE[kind].length; which += 1) {
        for (let turn = 0; turn < 3; turn += 1) expect(headsUpLine(kind, which, turn).split(' ').length).toBeLessThanOrEqual(12);
      }
    }
  });
});

describe('a heads-up in the response gate', () => {
  it('fills a silence, and is refused while a response runs or is waiting', () => {
    const create = vi.fn();
    const gate = new ResponseGate(create);
    const aside = vi.fn();
    expect(gate.tryAside(aside)).toBe(true);
    expect(aside).toHaveBeenCalledOnce();
    expect(gate.tryAside(vi.fn())).toBe(false);
    // the answer asked for while the heads-up plays waits for it, then goes
    gate.request();
    expect(create).not.toHaveBeenCalled();
    gate.finished();
    expect(create).toHaveBeenCalledOnce();
    expect(gate.tryAside(vi.fn())).toBe(false);
  });
});

let receive: (e: { data: string }) => void;
const send = vi.fn();
const track = { enabled: true, stop: vi.fn() };
const channel = {
  readyState: 'open',
  send,
  close: vi.fn(),
  set onmessage(value: typeof receive) {
    receive = value;
  },
};
class Peer {
  addTrack() {}
  createDataChannel() {
    return channel;
  }
  async createOffer() {
    return { sdp: 'offer' };
  }
  async setLocalDescription() {}
  async setRemoteDescription() {}
  close() {}
}
function args(): OpenAiConnectArgs {
  return {
    session: {
      clientSecret: 'test',
      realtimeUrl: '/test',
      sessionId: 'session',
      mode: 'openai',
      config: {},
    } as OpenAiConnectArgs['session'],
    stream: { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream,
    inputPreferences: { inputMode: 'hands-free', noiseReduction: 'near_field' },
    onFunctionCall: vi.fn(),
    onTranscript: vi.fn(),
    onAssistantDelta: vi.fn(),
    onModelSpeaking: vi.fn(),
    onModelDone: vi.fn(),
    onUserSpeechStarted: vi.fn(),
    onTurnFinished: vi.fn(),
    onError: vi.fn(),
    onDropped: vi.fn(),
  };
}
const event = (type: string, extra: Record<string, unknown> = {}) => receive({ data: JSON.stringify({ type, ...extra }) });
const sent = () => send.mock.calls.map(([raw]) => JSON.parse(raw));
const creates = () => sent().filter((x) => x.type === 'response.create');

// a lookup asked for and its response finished, so the line is quiet while the server works
function lookupRunning(): void {
  event('response.created', { response: {} });
  event('response.function_call_arguments.done', { call_id: 'c1', name: RESEARCH_TOOL, arguments: '{}' });
  event('response.done', { response: { status: 'completed' } });
}
// the events of a heads-up being said in full
function headsUpSaid(text: string): void {
  event('response.created', { response: { metadata: { nudge: 'heads_up' } } });
  event('response.output_item.added', { item: { id: 'aside1' } });
  event('response.output_audio.delta', { delta: 'x' });
  event('response.output_audio_transcript.delta', { delta: text });
  event('response.output_audio_transcript.done', { transcript: text });
  event('response.done', {
    response: {
      status: 'completed',
      usage: { input_tokens: 100, output_tokens: 20, total_tokens: 120, output_token_details: { audio_tokens: 20 } },
    },
  });
}

describe('a heads-up on the voice connection', () => {
  beforeEach(() => {
    send.mockReset();
    vi.stubGlobal('RTCPeerConnection', Peer);
    vi.stubGlobal('document', { createElement: () => ({ autoplay: false, srcObject: null }) });
    vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => 'answer' }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is asked for out of band, with nothing of the conversation, no tools and only the line', async () => {
    const a = args();
    const handle = await connectOpenAiRealtime(a);
    lookupRunning();
    const before = creates().length;
    expect(handle.sayAside('Still searching, almost there.')).toBe(true);
    const req = creates()[before];
    expect(req.response).toMatchObject({ conversation: 'none', input: [], tool_choice: 'none', metadata: { nudge: 'heads_up' } });
    expect(req.response.instructions).toContain('"Still searching, almost there."');
    handle.close();
  });

  it('reports its bill without reaching the transcript, words on screen or conversation state', async () => {
    const a = args();
    const handle = await connectOpenAiRealtime(a);
    lookupRunning();
    vi.mocked(a.onTurnFinished).mockClear();
    vi.mocked(a.onModelDone).mockClear();
    vi.mocked(a.onAssistantDelta).mockClear();
    handle.sayAside("I'm searching the web for that.");
    headsUpSaid("I'm searching the web for that.");
    expect(a.onTranscript).not.toHaveBeenCalled();
    expect(a.onAssistantDelta).not.toHaveBeenCalled();
    expect(a.onTurnFinished).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        purpose: 'heads_up',
        heard: null,
        said: null,
        usage: expect.objectContaining({ totalTokens: 120, outputAudioTokens: 20 }),
      }),
    );
    expect(a.onModelDone).not.toHaveBeenCalled();
    handle.close();
  });

  it('holds the answer that comes back mid heads-up until it is finished, then asks for it once', async () => {
    const a = args();
    const handle = await connectOpenAiRealtime(a);
    lookupRunning();
    handle.sayAside("I'm searching the web for that.");
    event('response.created', { response: { metadata: { nudge: 'heads_up' } } });
    const before = creates().length;
    handle.sendFunctionResult('c1', '{"spoken":"They opened a new site."}');
    expect(creates()).toHaveLength(before);
    event('response.done', { response: { status: 'completed' } });
    expect(creates()).toHaveLength(before + 1);
    expect(creates().at(-1).response).toBeUndefined();
    // and the answer itself is a real turn, said and kept as normal
    event('response.created', { response: {} });
    event('response.output_audio_transcript.done', { transcript: 'They opened a new site.' });
    expect(a.onTranscript).toHaveBeenCalledExactlyOnceWith('assistant', 'They opened a new site.');
    handle.close();
  });

  it('is refused while something else is being said, so it never queues in front of the answer', async () => {
    const handle = await connectOpenAiRealtime(args());
    event('response.created', { response: {} });
    expect(handle.sayAside('Pulling that up now.')).toBe(false);
    handle.close();
  });

  it('stops the microphone at once but waits for the cancelled response usage before closing', async () => {
    channel.close.mockClear();
    track.stop.mockClear();
    const a = args();
    const handle = await connectOpenAiRealtime(a);
    event('response.created', { response: {} });
    handle.close();
    expect(track.stop).toHaveBeenCalled();
    expect(sent().at(-1)).toEqual({ type: 'response.cancel' });
    expect(channel.close).not.toHaveBeenCalled();
    event('response.done', { response: { status: 'cancelled', usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } } });
    expect(a.onTurnFinished).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'cancelled', usage: expect.objectContaining({ totalTokens: 12 }) }),
    );
    expect(channel.close).toHaveBeenCalledOnce();
  });

  it('is cancelled on request while it plays, and a refused one frees the line for the answer', async () => {
    const handle = await connectOpenAiRealtime(args());
    lookupRunning();
    handle.sayAside('Pulling that up now.');
    event('response.created', { response: { metadata: { nudge: 'heads_up' } } });
    handle.cancelAside();
    expect(sent().at(-1)).toEqual({ type: 'response.cancel' });
    event('response.done', { response: { status: 'cancelled' } });
    // a heads-up refused before it began
    expect(handle.sayAside('Nearly there.')).toBe(true);
    event('error', { error: { message: 'something went wrong' } });
    const before = creates().length;
    handle.sendFunctionResult('c1', '{}');
    expect(creates()).toHaveLength(before + 1);
    handle.close();
  });
});

describe('when the heads-ups are due', () => {
  it('a web search at once and twice more through the wait, an account lookup only once it outlasts the quick answers', () => {
    const [first, second, third] = HEADS_UP_SCHEDULE.research;
    expect(first).toBe(0);
    expect(second).toBeGreaterThanOrEqual(8000);
    expect(third).toBeGreaterThan(second);
    expect(HEADS_UP_SCHEDULE.account[0]).toBeGreaterThanOrEqual(1500);
    expect(HEADS_UP_SCHEDULE.account).toHaveLength(2);
  });

  it('has wording for every heads-up in the schedule', () => {
    expect(headsUpLine('research', 2, 0)).toMatch(/almost|nearly/i);
    expect(headsUpLine('research', 2, 0)).not.toBe(headsUpLine('research', 1, 0));
  });
});
