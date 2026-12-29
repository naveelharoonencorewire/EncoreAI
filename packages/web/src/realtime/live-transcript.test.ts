import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  handlers: null as null | {
    onStarted: () => void;
    onHeard: (d: string) => void;
    onSaid: (d: string) => void;
    onDelegation: (id: string) => void;
  },
  close: vi.fn<(reason?: string) => Promise<void>>(async () => {}),
  send: vi.fn(() => true),
  sendMessage: vi.fn(),
  saveLiveTranscript: vi.fn(async () => {}),
}));
vi.mock('../voice-preferences', () => ({
  voicePreferences: () => ({ inputMode: 'hands-free', noiseReduction: 'near_field', model: 'gpt-live-1' }),
}));
vi.mock('../microphone', () => ({ requestMicrophone: async () => ({ getTracks: () => [] }), monitorMicrophone: () => () => {} }));
vi.mock('./speech', () => ({ speak: vi.fn(() => true), cancelSpeech: vi.fn(), speakable: (s: string) => s }));
vi.mock('./voice-chime', () => ({
  VoiceChime: class {
    prepare() {}
    ready() {}
    finish() {}
  },
}));
vi.mock('./live-connection', () => ({
  fitForLive: (s: string) => s,
  connectLive: vi.fn(async (_token: string, _stream: unknown, _conversation: unknown, h: NonNullable<typeof mocks.handlers>) => {
    mocks.handlers = h;
    return { session: { sessionId: 'live-1', model: 'gpt-live-1', voice: 'cedar' }, send: mocks.send, close: mocks.close };
  }),
}));
vi.mock('./realtime-api', () => ({
  callTool: vi.fn(),
  createSession: vi.fn(),
  endSession: vi.fn(),
  logDiagnostics: vi.fn(),
  logTranscript: vi.fn(async () => null),
  reportTurn: vi.fn(),
  ToolCallFailed: class extends Error {},
}));
vi.mock('../api', () => ({ sendMessage: mocks.sendMessage, saveLiveTranscript: mocks.saveLiveTranscript, voiceHeaders: () => ({}) }));

import { VoiceController } from './voice-controller';
import type { VoiceLine } from './voice-controller';

// the voice answer's bubble shows what Nudge actually says, with the full report kept on the same line, and noise never splits it

const SAID_SETTLES_MS = 1_600;
const HEARD_SETTLES_MS = 4_100;
const PURCHASE_QUESTION =
  'So, um, for customer two zero nine two four five zero three how much number twelve T H H N wire did they buy this year';
const WRITTEN = 'Acme is up 8% this quarter at $120,400, led by fasteners.\n\n- Margin held at 31%.';

function answered(messageId: string, written = WRITTEN) {
  return {
    threadId: 'th-1',
    messageId,
    outcome: 'answered',
    answer: { written, spoken: 'Acme is up eight percent.', factualClaims: [], suggestedTalkingPoints: [] },
    clarificationQuestion: null,
    clarificationOptions: [],
    dataAsOf: null,
    spans: [],
    correlationId: `c-${messageId}`,
  };
}

async function startLive() {
  const cb = {
    onLine: vi.fn<(l: VoiceLine) => void>(),
    onStatus: vi.fn(),
    onPartial: vi.fn<(t: string) => void>(),
    onAssistantPartial: vi.fn<(t: string) => void>(),
    onSaid: vi.fn<(key: string, transcript: string) => void>(),
    onUnsaid: vi.fn<(key: string) => void>(),
    onThread: vi.fn(),
  };
  const c = new VoiceController('tok', cb, () => ({ conversationId: 'chat', threadId: 'th-1' }));
  await c.start();
  mocks.handlers!.onStarted();
  return { c, cb };
}

const heard = (t: string) => mocks.handlers!.onHeard(t);
const said = (t: string) => mocks.handlers!.onSaid(t);

async function ask(question: string, response: unknown, delegation = 'd-1'): Promise<void> {
  mocks.sendMessage.mockResolvedValueOnce(response);
  heard(question);
  mocks.handlers!.onDelegation(delegation);
  await vi.advanceTimersByTimeAsync(0);
}

const lines = (cb: Awaited<ReturnType<typeof startLive>>['cb'], role: 'user' | 'assistant') =>
  cb.onLine.mock.calls.map(([l]) => l).filter((l) => l.role === role);

describe('a GPT-Live answer shows what Nudge actually says', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.handlers = null;
    mocks.send.mockClear();
    mocks.sendMessage.mockReset();
    mocks.saveLiveTranscript.mockReset();
    mocks.saveLiveTranscript.mockResolvedValue(undefined);
    vi.stubGlobal('window', {
      setTimeout: (go: () => void, ms: number) => setTimeout(go, ms),
      clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal(
      'CustomEvent',
      class {
        constructor(
          readonly type: string,
          readonly init?: { detail?: unknown },
        ) {}
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('delegates only the purchase question after Live has answered a greeting and a capabilities question', async () => {
    const { cb } = await startLive();
    heard('Hi Nudge');
    said('Hi! What can I help you with?');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    heard('So what can you do');
    said('I cover your book of business. Ask me about your accounts, their orders, sales, margins, and products.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    expect(mocks.sendMessage).not.toHaveBeenCalled();

    heard(PURCHASE_QUESTION);
    said("I'll pull that up now.");
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    mocks.sendMessage.mockResolvedValueOnce(answered('m-item', 'Williams Collective bought 2,500 feet of THHN12BLK.'));
    mocks.handlers!.onDelegation('purchase');
    await vi.advanceTimersByTimeAsync(0);

    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
    const question = 'So, um, for customer 20924503 how much number twelve THHN wire did they buy this year';
    expect(mocks.sendMessage.mock.calls[0].slice(2, 4)).toEqual(['th-1', question]);
    expect(lines(cb, 'user').map((line) => line.text)).toEqual(['Hi Nudge', 'So what can you do', question]);
    expect(lines(cb, 'assistant').at(-1)?.text).toContain('THHN12BLK');
  });

  it('keeps account number and item fragments across long pauses and acknowledgements', async () => {
    await startLive();
    const account = 'for customer two zero nine two';
    const rest = 'four five zero three';
    const item = 'how much number twelve T H H N wire did they buy this year';
    heard(account);
    await vi.advanceTimersByTimeAsync(HEARD_SETTLES_MS);
    said('Mm-hmm.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    heard(rest);
    await vi.advanceTimersByTimeAsync(HEARD_SETTLES_MS);
    await ask(item, answered('m-item'));

    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
    expect(mocks.sendMessage.mock.calls[0][3]).toBe('for customer 20924503 how much number twelve THHN wire did they buy this year');
  });

  it('does not drop an opening fragment after Live merely acknowledges it', async () => {
    await startLive();
    heard('what can you do');
    said('Go on.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    await ask('for Williams Collective', answered('m-account'));

    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
    expect(mocks.sendMessage.mock.calls[0][3]).toBe('what can you do for Williams Collective');
  });

  it('hands an account confirmation to the same thread once, even when Live delegates it too', async () => {
    await startLive();
    await ask('brief me on williams', {
      ...answered('m-options'),
      outcome: 'clarify',
      answer: null,
      clarificationQuestion: 'Did you mean Williams Collective?',
      clarificationOptions: ['Williams Collective'],
    });
    said('Did you mean Williams Collective?');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    mocks.sendMessage.mockResolvedValueOnce(answered('m-account'));
    heard('yes');
    await vi.advanceTimersByTimeAsync(HEARD_SETTLES_MS);
    mocks.handlers!.onDelegation('confirmation');
    await vi.advanceTimersByTimeAsync(0);

    expect(mocks.sendMessage).toHaveBeenCalledTimes(2);
    expect(mocks.sendMessage.mock.calls[1].slice(2, 4)).toEqual(['th-1', 'Williams Collective']);
  });

  it('does not reuse the previous lookup when Live delegates without new words after a direct greeting', async () => {
    await startLive();
    await ask('brief me on Williams Collective', answered('m-account'));
    said('Here are the figures.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    heard('Hi Nudge');
    said('Hi again!');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);

    // the handoff first waits for words that may still be on their way
    mocks.handlers!.onDelegation('late-delegation');
    await vi.advanceTimersByTimeAsync(2_500);
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ delegation_id: 'late-delegation', content: expect.stringContaining("didn't catch that") }),
    );
  });

  it('puts the spoken words in the answer bubble and saves them once Nudge goes quiet', async () => {
    const { cb } = await startLive();
    await ask('brief me on acme', answered('m-1'));
    const [answer] = lines(cb, 'assistant');
    expect(answer).toMatchObject({ text: WRITTEN, messageId: 'm-1', liveKey: expect.any(String) });

    said('Acme is up ');
    said('eight percent.');
    expect(cb.onSaid).toHaveBeenLastCalledWith(answer.liveKey, 'Acme is up eight percent.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);

    expect(mocks.saveLiveTranscript).toHaveBeenCalledTimes(1);
    expect(mocks.saveLiveTranscript).toHaveBeenCalledWith('tok', 'th-1', 'm-1', 'Acme is up eight percent.');
    // one bubble: nothing written out a second time as a separate spoken line
    expect(lines(cb, 'assistant')).toHaveLength(1);
    expect(cb.onAssistantPartial.mock.calls.flat().filter(Boolean)).toEqual([]);
  });

  it('writes spoken account IDs as digits and sends the spoken calendar year to the ledger', async () => {
    const { cb } = await startLive();
    await ask('How much did customer zero two eight eight sixty four hundred buy in twenty twenty six?', answered('m-1'));
    expect(lines(cb, 'user')[0]?.text).toBe('How much did customer 02886400 buy in 2026?');
    expect(mocks.sendMessage.mock.calls[0]?.[3]).toBe('How much did customer 02886400 buy in 2026?');

    said('Customer zero two eight eight six four zero zero bought seven hundred units.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    const raw = 'Customer zero two eight eight six four zero zero bought seven hundred units.';
    expect(cb.onSaid).toHaveBeenLastCalledWith(expect.any(String), raw);
    expect(mocks.saveLiveTranscript).toHaveBeenCalledWith('tok', 'th-1', 'm-1', raw);
  });

  it('normalises a comma-separated account number in a question with the account first', async () => {
    const { cb } = await startLive();
    await ask('For customer zero, two, eight, eight, six, four, zero, zero how much did they buy this year?', answered('m-1'));
    const question = 'For customer 02886400 how much did they buy this year?';
    expect(lines(cb, 'user')[0]?.text).toBe(question);
    expect(mocks.sendMessage.mock.calls[0]?.[3]).toBe(question);
  });

  it('keeps the whole answer in one bubble when Live pauses between sentences', async () => {
    const { cb } = await startLive();
    await ask('brief me on acme', answered('m-1'));
    const [answer] = lines(cb, 'assistant');

    said('1VISION AVIATION, buying App Supply, had purchases of $1,561. ');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS * 2);
    said('That is down 12% on last year. ');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS * 3);
    said('The rest is on screen.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);

    const whole = '1VISION AVIATION, buying App Supply, had purchases of $1,561. That is down 12% on last year. The rest is on screen.';
    expect(cb.onSaid).toHaveBeenLastCalledWith(answer.liveKey, whole);
    expect(lines(cb, 'assistant')).toHaveLength(1);
    expect(cb.onAssistantPartial.mock.calls.flat().filter(Boolean)).toEqual([]);
    expect(mocks.saveLiveTranscript).toHaveBeenLastCalledWith('tok', 'th-1', 'm-1', whole);
  });

  it('keeps one bubble when the rep coughs or Live writes noise mid-answer', async () => {
    const { cb } = await startLive();
    await ask('brief me on acme', answered('m-1'));
    const [answer] = lines(cb, 'assistant');

    said('Acme is up ');
    heard('[coughing]');
    said('eight percent ');
    heard('Cough.');
    said('this quarter. ');
    heard('Thank you.');
    said('Margin held.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);

    expect(lines(cb, 'user').map((l) => l.text)).toEqual(['Brief me on acme']);
    expect(lines(cb, 'assistant')).toHaveLength(1);
    expect(cb.onSaid).toHaveBeenLastCalledWith(answer.liveKey, 'Acme is up eight percent this quarter. Margin held.');
    expect(mocks.saveLiveTranscript).toHaveBeenCalledTimes(1);
    expect(mocks.saveLiveTranscript).toHaveBeenCalledWith('tok', 'th-1', 'm-1', 'Acme is up eight percent this quarter. Margin held.');
    expect(cb.onAssistantPartial.mock.calls.flat().filter(Boolean)).toEqual([]);
    for (const noise of ['[coughing]', 'Cough.', 'Thank you.']) expect(cb.onPartial).not.toHaveBeenCalledWith(noise);
  });

  it('ends the answer where the rep really cuts in, and their reply is not added to it', async () => {
    const { cb } = await startLive();
    await ask('brief me on acme', answered('m-1'));
    const [answer] = lines(cb, 'assistant');

    // Live goes quiet while the rep talks, then replies
    said('Acme is up ');
    heard('wait, ');
    await vi.advanceTimersByTimeAsync(1_000);
    heard('how about beta');
    await vi.advanceTimersByTimeAsync(800);
    said('Sure, give me a second.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);

    expect(mocks.saveLiveTranscript).toHaveBeenCalledWith('tok', 'th-1', 'm-1', 'Acme is up');
    expect(cb.onSaid.mock.calls.every(([key, text]) => key === answer.liveKey && !text.includes('Sure'))).toBe(true);
    expect(lines(cb, 'user').map((l) => l.text)).toEqual(['Brief me on acme', 'Wait, how about beta']);
  });

  // a word from the rep, or Live's own voice heard back on a phone, that Live talks straight through leaves the bubble whole
  it('keeps the whole answer when Live talks straight on through words the rep says', async () => {
    const { cb } = await startLive();
    await ask('tell me about them', answered('m-1'));
    const [answer] = lines(cb, 'assistant');

    said("Sure. So that's 3 PHASE ELECTRICAL SERVICES. ");
    await vi.advanceTimersByTimeAsync(300);
    said("They're a contractor buying ELECT, WIRE, GEAR. ");
    heard('right, okay');
    await vi.advanceTimersByTimeAsync(400);
    said('This account has purchases of 103,192 over the ');
    await vi.advanceTimersByTimeAsync(300);
    said('last 12 months.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);

    const whole =
      "Sure. So that's 3 PHASE ELECTRICAL SERVICES. They're a contractor buying ELECT, WIRE, GEAR. This account has purchases of 103,192 over the last 12 months.";
    expect(cb.onSaid).toHaveBeenLastCalledWith(answer.liveKey, whole);
    expect(mocks.saveLiveTranscript).toHaveBeenLastCalledWith('tok', 'th-1', 'm-1', whole);
    expect(lines(cb, 'assistant')).toHaveLength(1);
  });

  // a yes to an offer Live ended on is read from Live's saved words, so the yes waits for them to be saved
  it('waits for the words when Live hands a question off before they arrive, and does not give the last answer again', async () => {
    await startLive();
    await ask('Stop Can you tell me the biggest opportunity for uh First Gen Realty', answered('m-1', 'Right you are.'));
    said('Right you are. Ask me any time you need a read on an account.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    mocks.sendMessage.mockResolvedValueOnce(answered('m-2'));
    mocks.send.mockClear();

    mocks.handlers!.onDelegation('d-2');
    await vi.advanceTimersByTimeAsync(300);
    heard('Can you tell me the biggest opportunity for uh First Gen Realty');
    await vi.advanceTimersByTimeAsync(1_000);

    expect(mocks.sendMessage).toHaveBeenCalledTimes(2);
    expect(mocks.sendMessage.mock.calls[1]?.[3]).toBe('Can you tell me the biggest opportunity for uh First Gen Realty');
    expect(mocks.send).not.toHaveBeenCalledWith(
      expect.objectContaining({ delegation_id: 'd-2', content: expect.stringContaining('Right you are') }),
    );

    // the words are spent on that question, so the next one is asked alone
    await ask('Can you tell me the biggest opportunity for First Gen Realty', answered('m-3'), 'd-3');
    expect(mocks.sendMessage.mock.calls[2]?.[3]).toBe('Can you tell me the biggest opportunity for First Gen Realty');
  });

  it('ends the last answer when Live hands the next question off ahead of its words, so what Live says next stays out of it', async () => {
    const { cb } = await startLive();
    await ask("What were Mercury Marine's sales last year", answered('m-1'));
    said('Mercury Marine is up eight percent.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    mocks.sendMessage.mockResolvedValueOnce(answered('m-2'));

    mocks.handlers!.onDelegation('d-2');
    await vi.advanceTimersByTimeAsync(200);
    said(" I'll look that up.");
    await vi.advanceTimersByTimeAsync(800);
    heard("What were Brunswick Boat Group's sales last year");
    await vi.advanceTimersByTimeAsync(1_000);

    expect(mocks.sendMessage.mock.calls[1]?.[3]).toBe("What were Brunswick Boat Group's sales last year");
    const [first] = lines(cb, 'assistant');
    const firstSaid = cb.onSaid.mock.calls.filter(([key]) => key === first.liveKey).map(([, text]) => text);
    expect(firstSaid.at(-1)).toBe('Mercury Marine is up eight percent.');
    expect(mocks.saveLiveTranscript).not.toHaveBeenCalledWith('tok', 'th-1', 'm-1', expect.stringContaining('look that up'));
  });

  it('sends the next question only after the words Live said for the last answer are saved', async () => {
    await startLive();
    await ask('how much thhn did they buy', answered('m-1'));
    said('They bought $4,190. Would you like me to check the other codes?');
    let saved!: () => void;
    mocks.saveLiveTranscript.mockImplementationOnce(() => new Promise<void>((done) => (saved = done)));
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    await ask('Yes', answered('m-2'), 'd-2');
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
    saved();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.sendMessage).toHaveBeenCalledTimes(2);
    expect(mocks.sendMessage.mock.calls[1]?.[3]).toBe('Yes');
  });

  it('keeps what was said when voice is stopped mid-answer', async () => {
    const { c } = await startLive();
    await ask('brief me on acme', answered('m-1'));
    said('Acme is up ');
    c.stop();
    expect(mocks.saveLiveTranscript).toHaveBeenCalledWith('tok', 'th-1', 'm-1', 'Acme is up');
  });

  it('gives a follow-up its own bubble in the same thread, and leaves the first answer as it was', async () => {
    const { cb } = await startLive();
    await ask('brief me on acme', answered('m-1'));
    said('Acme is up eight percent.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);

    await ask('and what about last year', answered('m-2', 'Last year Acme was flat at $111,200.'), 'd-2');
    expect(mocks.sendMessage).toHaveBeenCalledTimes(2);
    expect(mocks.sendMessage.mock.calls[1][2]).toBe('th-1');
    expect(mocks.sendMessage.mock.calls[1][3]).toBe('and what about last year');

    const [first, second] = lines(cb, 'assistant');
    expect(second.liveKey).not.toBe(first.liveKey);
    const firstCalls = cb.onSaid.mock.calls.filter(([key]) => key === first.liveKey).length;
    said('Last year was flat.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);

    expect(cb.onSaid).toHaveBeenLastCalledWith(second.liveKey, 'Last year was flat.');
    expect(cb.onSaid.mock.calls.filter(([key]) => key === first.liveKey)).toHaveLength(firstCalls);
    expect(mocks.saveLiveTranscript.mock.calls.map((call) => call.slice(2))).toEqual([
      ['m-1', 'Acme is up eight percent.'],
      ['m-2', 'Last year was flat.'],
    ]);
  });

  it('does not put the acknowledgement said during the lookup into the answer', async () => {
    const { cb } = await startLive();
    let reply: (v: unknown) => void = () => {};
    mocks.sendMessage.mockReturnValueOnce(new Promise((r) => (reply = r)));
    heard('brief me on acme');
    mocks.handlers!.onDelegation('d-1');
    said('One moment while I look.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    reply(answered('m-1'));
    await vi.advanceTimersByTimeAsync(0);

    const [answer] = lines(cb, 'assistant');
    said('Acme is up eight percent.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    expect(cb.onSaid).toHaveBeenLastCalledWith(answer.liveKey, 'Acme is up eight percent.');
    expect(mocks.saveLiveTranscript).toHaveBeenCalledWith('tok', 'th-1', 'm-1', 'Acme is up eight percent.');
  });

  it('falls back to the written answer, and saves nothing, when Live never says it', async () => {
    const { cb } = await startLive();
    await ask('brief me on acme', answered('m-1'));
    const [answer] = lines(cb, 'assistant');
    await vi.advanceTimersByTimeAsync(7_000);
    expect(cb.onUnsaid).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(cb.onUnsaid).toHaveBeenCalledWith(answer.liveKey);
    expect(cb.onSaid).not.toHaveBeenCalled();
    expect(mocks.saveLiveTranscript).not.toHaveBeenCalled();
  });

  it('never falls back once Live has started saying the answer, however long it runs', async () => {
    const { cb } = await startLive();
    await ask('brief me on acme', answered('m-1'));
    await vi.advanceTimersByTimeAsync(1_000);
    said('Acme is up eight percent. ');
    await vi.advanceTimersByTimeAsync(20_000);
    said('Margin held.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    expect(cb.onUnsaid).not.toHaveBeenCalled();
  });

  it('falls back when voice is stopped before Live says a word', async () => {
    const { c, cb } = await startLive();
    await ask('brief me on acme', answered('m-1'));
    const [answer] = lines(cb, 'assistant');
    c.stop();
    expect(cb.onUnsaid).toHaveBeenCalledWith(answer.liveKey);
  });

  it('keeps a question back as it is, with its choices, and not as a transcript', async () => {
    const { cb } = await startLive();
    await ask('brief me on three gal industrial', {
      threadId: 'th-1',
      messageId: 'm-1',
      outcome: 'clarify',
      answer: null,
      clarificationQuestion: 'Did you mean 3 GALS INDUSTRIAL?',
      clarificationOptions: ['3 GALS INDUSTRIAL', '3 GUYS SUPPLY'],
      dataAsOf: null,
      spans: [],
      correlationId: 'c-1',
    });
    said('Did you mean 3 Gals Industrial?');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);

    const [question] = lines(cb, 'assistant');
    expect(question.options).toEqual(['3 GALS INDUSTRIAL', '3 GUYS SUPPLY']);
    expect(question.liveKey).toBeUndefined();
    expect(cb.onSaid).not.toHaveBeenCalled();
    expect(mocks.saveLiveTranscript).not.toHaveBeenCalled();
  });

  it('still shows the words when they cannot be saved', async () => {
    const { cb } = await startLive();
    mocks.saveLiveTranscript.mockRejectedValueOnce(new Error('API 500'));
    await ask('brief me on acme', answered('m-1'));
    const [answer] = lines(cb, 'assistant');
    said('Acme is up eight percent.');
    await vi.advanceTimersByTimeAsync(SAID_SETTLES_MS);
    expect(cb.onSaid).toHaveBeenLastCalledWith(answer.liveKey, 'Acme is up eight percent.');
  });
});
