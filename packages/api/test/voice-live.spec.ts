import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { HEADS_UP_SCHEDULE } from '@nudge/shared';

// GPT-Live holds the conversation and hands each question to the browser, which answers it through the typed pipeline and gives Live the spoken version

type Handlers = {
  onStarted: () => void;
  onHeard: (d: string) => void;
  onSaid: (d: string) => void;
  onDelegation: (id: string) => void;
  onClosed: (r: string) => void;
  onError: (m: string) => void;
};

let handlers: Handlers;
let liveVoice: string;
const sent: Record<string, unknown>[] = [];
const close = vi.fn(async (_reason?: string) => {});
const connectLive = vi.fn(async (_token: string, _stream: unknown, _conversation: unknown, h: Handlers) => {
  handlers = h;
  return {
    session: { sessionId: 'live-1', providerSessionId: 'live_provider', sdp: 'answer', model: 'gpt-live-1', voice: liveVoice },
    send: (e: Record<string, unknown>) => {
      sent.push(e);
      return true;
    },
    close,
  };
});
const sendMessage = vi.fn();
const getMessageProgress = vi.fn();
const createSession = vi.fn();
const endSession = vi.fn();

vi.mock('../../web/src/realtime/speech', () => ({ speak: vi.fn(() => true), cancelSpeech: vi.fn(), speakable: (s: string) => s }));
vi.mock('../../web/src/realtime/openai-transport', () => ({ connectOpenAiRealtime: vi.fn() }));
vi.mock('../../web/src/realtime/live-connection', async (actual) => ({ ...(await actual<Record<string, unknown>>()), connectLive }));
vi.mock('../../web/src/api', () => ({ sendMessage, getMessageProgress }));
vi.mock('../../web/src/microphone', () => ({
  requestMicrophone: vi.fn(async () => ({ getTracks: () => [], getAudioTracks: () => [] })),
  monitorMicrophone: vi.fn(() => () => undefined),
}));
vi.mock('../../web/src/realtime/realtime-api', () => ({
  callTool: vi.fn(),
  createSession,
  endSession,
  logDiagnostics: vi.fn(),
  logTranscript: vi.fn(async () => null),
  reportTurn: vi.fn(),
  ToolCallFailed: class extends Error {},
}));

const CONTROLLER = pathToFileURL(resolve(__dirname, '../../web/src/realtime/voice-controller.ts')).href;
const HEADS_UP = pathToFileURL(resolve(__dirname, '../../web/src/realtime/live-heads-up.ts')).href;

async function started() {
  const mod = await import(CONTROLLER);
  const onLine = vi.fn();
  const onStatus = vi.fn();
  const onThread = vi.fn();
  const controller = new mod.VoiceController(
    'tok',
    { onLine, onStatus, onPartial: vi.fn(), onAssistantPartial: vi.fn(), onThread },
    () => ({ conversationId: 'conv-1', threadId: 'thread-1' }),
  );
  await controller.start();
  handlers.onStarted();
  return { controller, onLine, onStatus, onThread };
}

const lastState = (onStatus: ReturnType<typeof vi.fn>): string => (onStatus.mock.calls.at(-1)?.[0] as { state: string }).state;
const chart = {
  kind: 'line',
  title: 'Monthly sales',
  measure: 'Sales',
  unit: 'money',
  period: 'January to February',
  source: 'Invoice ledger',
  asOf: '2026-02-28',
  partial: false,
  points: [
    { label: 'January', value: 300, display: '$300' },
    { label: 'February', value: 250, display: '$250' },
  ],
};

describe('GPT-Live voice', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('localStorage', {
      getItem: () => JSON.stringify({ model: 'gpt-realtime-2.1', inputMode: 'push-to-talk', noiseReduction: 'far_field' }),
    });
    sent.length = 0;
    liveVoice = 'marin';
    sendMessage.mockReset();
    getMessageProgress.mockReset();
    createSession.mockReset();
    connectLive.mockClear();
    endSession.mockClear();
    close.mockClear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('opens Live by default despite saved Realtime settings and listens hands-free', async () => {
    const { controller, onStatus } = await started();
    expect(connectLive).toHaveBeenCalledWith(
      'tok',
      expect.anything(),
      { conversationId: 'conv-1', threadId: 'thread-1' },
      expect.anything(),
    );
    expect(lastState(onStatus)).toBe('listening');
    expect(onStatus.mock.calls.at(-1)?.[0]).toMatchObject({ model: 'gpt-live-1', inputMode: 'hands-free' });
    controller.stop();
    expect(close).toHaveBeenCalledWith('user_stopped');
    expect(endSession).not.toHaveBeenCalled();
  });

  it('keeps the browser speech simulator when selected by an offline server', async () => {
    createSession.mockResolvedValue({ sessionId: 'sim-1', mode: 'fake', config: { tools: [] } });
    const mod = await import(CONTROLLER);
    const onStatus = vi.fn();
    const controller = new mod.VoiceController(
      'tok',
      { onLine: vi.fn(), onStatus, onPartial: vi.fn(), onAssistantPartial: vi.fn() },
      () => ({ threadId: 'thread-1' }),
      'gpt-realtime-2.1',
    );
    await controller.start();
    expect(connectLive).not.toHaveBeenCalled();
    expect(createSession).toHaveBeenCalledWith('tok', { threadId: 'thread-1', model: 'gpt-realtime-2.1' });
    expect(onStatus.mock.calls.at(-1)?.[0]).toMatchObject({ mode: 'fake', state: 'listening' });
    controller.stop();
  });

  it('answers a handed-off question through the typed pipeline and gives Live the spoken version', async () => {
    const { onLine, onThread } = await started();
    let answer: (r: unknown) => void = () => undefined;
    sendMessage.mockImplementation(() => new Promise((r) => (answer = r)));
    handlers.onHeard('how is palmatier ');
    handlers.onHeard('electric doing');
    handlers.onDelegation('item_1');
    expect(onLine).toHaveBeenCalledWith({ role: 'user', text: 'How is palmatier electric doing' });
    expect(sendMessage).toHaveBeenCalledWith(
      'tok',
      'conv-1',
      'thread-1',
      'how is palmatier electric doing',
      undefined,
      undefined,
      undefined,
      undefined,
      true,
      'live-1',
    );
    answer({
      threadId: 'thread-1',
      outcome: 'answered',
      answer: { spoken: 'Palmatier Electric is up 12 percent this year.', written: '## Palmatier Electric\n- Up 12% this year.' },
      clarificationQuestion: null,
      clarificationOptions: [],
      dataAsOf: '2026-11-01',
      correlationId: 'c1',
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(onThread).toHaveBeenCalledWith('thread-1');
    expect(onLine).toHaveBeenCalledWith(expect.objectContaining({ role: 'assistant', text: '## Palmatier Electric\n- Up 12% this year.' }));
    expect(sent).toContainEqual(
      expect.objectContaining({
        type: 'session.commentary.append',
        delegation_id: 'item_1',
        content: 'Palmatier Electric is up 12 percent this year.',
      }),
    );
    // Live saying the answer is not written again, however many pauses it takes, since the full answer is already on screen
    onLine.mockClear();
    handlers.onSaid('Palmatier Electric is up twelve percent');
    await vi.advanceTimersByTimeAsync(2000);
    handlers.onSaid(' over the last twelve months.');
    await vi.advanceTimersByTimeAsync(2000);
    expect(onLine).not.toHaveBeenCalled();
    // and once the rep speaks again, what Live says on its own is written as usual
    handlers.onHeard('great, that helps');
    handlers.onSaid('Anytime.');
    await vi.advanceTimersByTimeAsync(2000);
    expect(onLine).toHaveBeenCalledWith({ role: 'assistant', text: 'Anytime.' });
  });

  it('keeps a name the rep paused in the middle of in one line', async () => {
    const { onLine } = await started();
    handlers.onHeard('how is Ad');
    await vi.advanceTimersByTimeAsync(2000);
    handlers.onHeard('kins Systems doing');
    sendMessage.mockResolvedValue({ threadId: 't', answer: null, clarificationQuestion: null, clarificationOptions: [] });
    handlers.onDelegation('item_4');
    expect(onLine).toHaveBeenCalledTimes(1);
    expect(onLine).toHaveBeenCalledWith({ role: 'user', text: 'How is Adkins Systems doing' });
    expect(sendMessage).toHaveBeenCalledWith(
      'tok',
      'conv-1',
      'thread-1',
      'how is Adkins Systems doing',
      undefined,
      undefined,
      undefined,
      undefined,
      true,
      'live-1',
    );
  });

  it('writes down small talk Live answers on its own', async () => {
    const { onLine } = await started();
    handlers.onHeard('good morning');
    handlers.onSaid('Morning! What can I look up for you?');
    await vi.advanceTimersByTimeAsync(1600);
    expect(onLine).toHaveBeenCalledWith({ role: 'user', text: 'Good morning' });
    expect(onLine).toHaveBeenCalledWith({ role: 'assistant', text: 'Morning! What can I look up for you?' });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('asks the question back when the pipeline needs to know which account', async () => {
    await started();
    sendMessage.mockResolvedValue({
      threadId: 'thread-1',
      outcome: 'clarification',
      answer: null,
      clarificationQuestion: 'Which Palm account did you mean?',
      clarificationOptions: ['Palmatier Electric', 'Palmetto Electric'],
      dataAsOf: null,
      correlationId: 'c2',
    });
    handlers.onHeard('how is palm doing');
    handlers.onDelegation('item_2');
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toContainEqual(
      expect.objectContaining({
        delegation_id: 'item_2',
        content: 'Which Palm account did you mean? The choices are: Palmatier Electric; Palmetto Electric.',
      }),
    );
  });

  it('sends a yes to "Did you mean" to the pipeline as the option itself, even when Live does not hand it off', async () => {
    const { onLine } = await started();
    sendMessage.mockResolvedValueOnce({
      threadId: 'thread-1',
      answer: null,
      clarificationQuestion: 'Did you mean Adkins Systems (Retrofitter)?',
      clarificationOptions: ['Adkins Systems (Retrofitter)'],
      correlationId: 'c3',
    });
    handlers.onHeard('can you brief me on Atkin Systems');
    handlers.onDelegation('item_5');
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toContainEqual(
      expect.objectContaining({ delegation_id: 'item_5', content: 'Did you mean Adkins Systems (Retrofitter)?' }),
    );
    sendMessage.mockResolvedValueOnce({
      threadId: 'thread-1',
      answer: { spoken: 'Adkins Systems bought $173,691 over the last 12 months.', written: '## Adkins Systems' },
      clarificationQuestion: null,
      clarificationOptions: [],
      correlationId: 'c4',
    });
    // Live starts talking instead of handing the reply off, and the reply still reaches the pipeline
    handlers.onHeard('I already said that, yes');
    handlers.onSaid('Great!');
    expect(sendMessage).toHaveBeenLastCalledWith(
      'tok',
      'conv-1',
      'thread-1',
      'Adkins Systems (Retrofitter)',
      undefined,
      undefined,
      undefined,
      undefined,
      true,
      'live-1',
    );
    expect(sent).toContainEqual(expect.objectContaining({ type: 'session.instructions.append', delegation_id: null }));
    // Live handing it off late is answered from the same lookup, not a second one
    handlers.onDelegation('item_6');
    await vi.advanceTimersByTimeAsync(0);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sent).toContainEqual(
      expect.objectContaining({
        type: 'session.commentary.append',
        delegation_id: 'item_6',
        content: 'Adkins Systems bought $173,691 over the last 12 months.',
      }),
    );
    expect(sent.filter((e) => e.content === 'Adkins Systems bought $173,691 over the last 12 months.')).toHaveLength(1);
    expect(onLine).toHaveBeenCalledWith(expect.objectContaining({ role: 'assistant', text: '## Adkins Systems' }));
  });

  it('does not stream what Live is saying once the answer is on screen', async () => {
    const onAssistantPartial = vi.fn();
    const mod = await import(CONTROLLER);
    const controller = new mod.VoiceController(
      'tok',
      { onLine: vi.fn(), onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial },
      () => ({ conversationId: 'conv-1', threadId: 'thread-1' }),
    );
    await controller.start();
    handlers.onStarted();
    sendMessage.mockResolvedValue({
      threadId: 't',
      answer: { spoken: 'Up 4 percent.', written: 'Up 4%.' },
      clarificationQuestion: null,
      clarificationOptions: [],
    });
    handlers.onHeard('how is hatco');
    handlers.onDelegation('item_7');
    await vi.advanceTimersByTimeAsync(0);
    onAssistantPartial.mockClear();
    handlers.onSaid('Hatco is up 4 percent');
    expect(onAssistantPartial.mock.calls.filter(([t]) => t !== '')).toHaveLength(0);
  });

  it.each(['show me a visual', 'yes'])('displays a GPT Live chart for "%s" even without a timely delegation', async (words) => {
    const { onLine, controller } = await started();
    const offer = 'Would you like to see a visual of these results?';
    const shown = 'I’ve put the monthly sales chart on screen.';
    sendMessage
      .mockResolvedValueOnce({
        answer: { written: 'Monthly sales', spoken: words === 'yes' ? offer : 'Monthly sales.', availableChart: chart },
      })
      .mockResolvedValueOnce({ answer: { written: shown, spoken: shown, chart } });
    handlers.onHeard('show monthly sales');
    handlers.onDelegation('sales');
    await vi.advanceTimersByTimeAsync(0);
    expect(onLine).toHaveBeenCalledWith(expect.objectContaining({ role: 'assistant', availableChart: chart }));

    handlers.onHeard(words);
    handlers.onSaid('One moment.');
    handlers.onDelegation('chart');
    await vi.advanceTimersByTimeAsync(0);
    expect(sendMessage.mock.calls.map((call) => call[3])).toEqual(['show monthly sales', words]);
    expect(onLine).toHaveBeenCalledWith(expect.objectContaining({ role: 'assistant', chart }));
    expect(sent).toContainEqual(expect.objectContaining({ type: 'session.commentary.append', delegation_id: 'chart', content: shown }));
    controller.stop();
  });

  it('tells Live when the data could not be reached rather than leaving it silent', async () => {
    await started();
    sendMessage.mockRejectedValue(new Error('API 500'));
    handlers.onHeard('what are my top accounts');
    handlers.onDelegation('item_3');
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toContainEqual(
      expect.objectContaining({ delegation_id: 'item_3', content: expect.stringMatching(/couldn't reach your data/) }),
    );
  });

  it('shows an editable schedule draft for a spoken request even if Live does not delegate', async () => {
    const { onLine, controller } = await started();
    const asked = '[cough] Can you schedule a call with them';
    const shown = 'Here is a follow-up ready to add to your calendar. Nothing is booked until you save it.';
    const schedule = {
      id: 'draft',
      title: 'Follow-up with Williams Collective',
      date: '2099-05-12',
      time: '10:00',
      durationMinutes: 30,
      timeZone: 'America/Toronto',
      location: '',
      description: '',
    };
    sendMessage.mockResolvedValueOnce({ answer: { written: shown, spoken: shown, schedule } });
    handlers.onHeard(asked);
    await vi.advanceTimersByTimeAsync(5_000);
    // a sound Live marks in brackets is no word of the request
    expect(sendMessage.mock.calls.map((call) => call[3])).toEqual(['Can you schedule a call with them']);
    expect(onLine).toHaveBeenCalledWith(expect.objectContaining({ role: 'assistant', schedule }));
    expect(sent).toContainEqual(expect.objectContaining({ type: 'session.commentary.append', content: shown }));
    controller.stop();
  });

  it('puts the visit brief on the line of a spoken answer that carries one', async () => {
    const { onLine, controller } = await started();
    const asked = 'Prep me for my visit with Williams Collective';
    const shown = 'Here is your visit brief for Williams Collective.';
    const brief = { account: 'Williams Collective', sections: [] };
    sendMessage.mockResolvedValueOnce({ answer: { written: shown, spoken: shown, brief } });
    handlers.onHeard(asked);
    handlers.onDelegation('item_1');
    await vi.advanceTimersByTimeAsync(0);
    expect(onLine).toHaveBeenCalledWith(expect.objectContaining({ role: 'assistant', text: shown, brief }));
    controller.stop();
  });

  const slowSearch = HEADS_UP_SCHEDULE.research[1];
  const searchAnswer = { answer: { written: 'The results are here.', spoken: 'The results are here.' }, clarificationOptions: [] };

  async function startSearch() {
    liveVoice = 'cedar';
    let finish: (result: typeof searchAnswer) => void = () => undefined;
    sendMessage.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const { controller } = await started();
    handlers.onHeard('search the web for product specifications');
    handlers.onDelegation('search');
    return { controller, answer: () => finish(searchAnswer) };
  }

  it('plays one local heads-up on slow searches and stops it before sending the answer to Live', async () => {
    const { LiveHeadsUp } = await import(HEADS_UP);
    getMessageProgress.mockResolvedValue({ searchingWeb: true });
    let playing = false;
    const play = vi.spyOn(LiveHeadsUp.prototype, 'play').mockImplementation(() => (playing = true));
    vi.spyOn(LiveHeadsUp.prototype, 'stop').mockImplementation(() => {
      if (playing) sent.push({ type: 'test.clip.stopped' });
      playing = false;
    });
    const { controller, answer } = await startSearch();
    await vi.advanceTimersByTimeAsync(slowSearch - 1);
    expect(play).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(getMessageProgress).toHaveBeenCalledWith('tok', sendMessage.mock.calls[0]![4], expect.any(AbortSignal));
    expect(play).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent.map((event) => event.type)).toEqual(['test.clip.stopped', 'session.commentary.append']);
    handlers.onSaid('The results are here.');
    await vi.advanceTimersByTimeAsync(slowSearch * 2);
    expect(play).toHaveBeenCalledTimes(1);
    controller.stop();
  });

  it.each(['fast answer', 'no pending web search', 'late progress reply', 'user interruption', 'voice stopped'])(
    'skips playback after %s',
    async (scenario) => {
      const { LiveHeadsUp } = await import(HEADS_UP);
      let progress: (result: { searchingWeb: boolean }) => void = () => undefined;
      getMessageProgress.mockImplementation(() => new Promise((resolve) => (progress = resolve)));
      const play = vi.spyOn(LiveHeadsUp.prototype, 'play').mockReturnValue(true);
      const { controller, answer } = await startSearch();
      if (scenario === 'fast answer') answer();
      await vi.advanceTimersByTimeAsync(slowSearch);
      if (scenario === 'late progress reply') answer();
      if (scenario === 'user interruption') handlers.onHeard('Actually, check the newer one');
      if (scenario === 'voice stopped') controller.stop();
      await vi.advanceTimersByTimeAsync(0);
      progress({ searchingWeb: scenario !== 'no pending web search' });
      await vi.advanceTimersByTimeAsync(0);
      expect(play).not.toHaveBeenCalled();
      controller.stop();
    },
  );
});
