import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// These cases exercise the retained Realtime transport explicitly.
vi.mock('../../web/src/voice-preferences', async (original) => {
  const prefs = await original<{ voicePreferences: () => Record<string, unknown> }>();
  return { ...prefs, voicePreferences: () => ({ ...prefs.voicePreferences(), model: 'gpt-realtime-2.1' }) };
});
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// the other parts of a compound question are for the screen, so the spoken model must never be handed them to read out

const speak = vi.fn(() => true);
const cancelSpeech = vi.fn();
let resolveCall: (r: unknown) => void = () => {};
const callTool = vi.fn(
  () =>
    new Promise((resolve) => {
      resolveCall = resolve;
    }),
);

vi.mock('../../web/src/realtime/speech', () => ({ speak, cancelSpeech, speakable: (s: string) => s }));
vi.mock('../../web/src/realtime/openai-transport', () => ({ connectOpenAiRealtime: vi.fn() }));
vi.mock('../../web/src/realtime/realtime-api', () => ({
  callTool,
  createSession: vi.fn(),
  endSession: vi.fn(),
  logDiagnostics: vi.fn(),
  logTranscript: vi.fn(async () => null),
  reportTurn: vi.fn(),
  ToolCallFailed: class extends Error {},
}));

const CONTROLLER = pathToFileURL(resolve(__dirname, '../../web/src/realtime/voice-controller.ts')).href;

const OTHER_PARTS = '## Williams Collective - top items by sales\n- Plumbing Supplies (4325394) - Sales $30,641';

const result = {
  callId: 'c1',
  ok: true,
  outcome: 'answered',
  spoken: 'Plumbing Supplies is $600,000. The rest of what you asked is on your screen.',
  written: '## Williams Collective - their largest product groups\n- Plumbing Supplies - Sales $600,000',
  figures: ['Plumbing Supplies - Sales $600,000'],
  asOf: 'June 2025',
  refused: false,
  onScreen: OTHER_PARTS,
};

async function live(): Promise<{
  controller: Record<string, unknown>;
  sendFunctionResult: ReturnType<typeof vi.fn>;
  onLine: ReturnType<typeof vi.fn>;
}> {
  const mod = await import(CONTROLLER);
  const onLine = vi.fn();
  const controller = new mod.VoiceController('tok', { onLine, onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial: vi.fn() });
  const sendFunctionResult = vi.fn();
  Object.assign(controller, {
    session: { sessionId: 's1', mode: 'openai', clientSecret: 'x', config: { tools: [] } },
    mode: 'openai',
    openai: { sendFunctionResult, close: vi.fn(), heardSettled: () => null, askAgain: () => true, lookupsPending: () => false },
    state: 'listening',
  });
  return { controller, sendFunctionResult, onLine };
}

describe('the other parts of a spoken compound question', () => {
  const dispatchEvent = vi.fn();
  beforeEach(() => {
    vi.useFakeTimers();
    callTool.mockClear();
    speak.mockClear();
    dispatchEvent.mockClear();
    vi.stubGlobal('window', { dispatchEvent });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('are never handed to the spoken model', async () => {
    const { controller, sendFunctionResult } = await live();
    const pending = (controller.runToolCall as (id: string, name: string, args: Record<string, unknown>) => Promise<void>).call(
      controller,
      'c1',
      'GetProductGroupPerformance',
      { customerName: 'Williams Collective' },
    );
    resolveCall(result);
    await pending;
    const sent = String(sendFunctionResult.mock.calls[0]?.[1] ?? '');
    expect(sent).toContain('Plumbing Supplies is $600,000');
    expect(sent).not.toContain('onScreen');
    expect(sent).not.toContain('top items by sales');
  });

  it('are shown under the spoken answer once it is said', async () => {
    const { controller, onLine } = await live();
    const pending = (controller.runToolCall as (id: string, name: string, args: Record<string, unknown>) => Promise<void>).call(
      controller,
      'c1',
      'GetProductGroupPerformance',
      { customerName: 'Williams Collective' },
    );
    resolveCall(result);
    await pending;
    // the model stays silent here even when asked again, so the answer is shown on screen
    await vi.advanceTimersByTimeAsync(13000);
    const texts = onLine.mock.calls.map((c) => (c[0] as { text: string }).text);
    const said = texts.findIndex((t) => t.includes('Plumbing Supplies is $600,000'));
    expect(said).toBeGreaterThanOrEqual(0);
    expect(texts[said + 1]).toBe(OTHER_PARTS);
    expect(speak).not.toHaveBeenCalled();
    expect((dispatchEvent.mock.calls[0][0] as CustomEvent).detail).toBe("That answer didn't come through out loud, so it's on screen.");
    // neither the answer shown in place of speech nor the other parts were said, so neither is labelled spoken
    expect(onLine.mock.calls[said][0]).toMatchObject({ unspoken: true });
    expect(onLine.mock.calls[said + 1][0]).toMatchObject({ unspoken: true });
  });

  it('stops rather than starting the browser simulator when a live session comes back with no secret', async () => {
    const api = (await import(pathToFileURL(resolve(__dirname, '../../web/src/realtime/realtime-api.ts')).href)) as unknown as {
      createSession: ReturnType<typeof vi.fn>;
    };
    api.createSession.mockResolvedValueOnce({
      sessionId: 's2',
      mode: 'openai',
      clientSecret: null,
      realtimeUrl: null,
      config: { tools: [] },
    });
    const { controller } = await live();
    Object.assign(controller, { state: 'idle', session: null, openai: null });
    const startFake = vi.fn();
    Object.assign(controller, { startFake });
    await (controller.start as () => Promise<void>).call(controller);
    expect(startFake).not.toHaveBeenCalled();
    expect((dispatchEvent.mock.calls[0][0] as CustomEvent).detail).toBe(
      "Voice isn't available right now. You can type your question instead.",
    );
    expect(controller.state).toBe('degraded_text');
  });

  it('asks the model for the answer again before showing it', async () => {
    const { controller, onLine } = await live();
    const askAgain = vi.fn(() => true);
    (controller.openai as Record<string, unknown>).askAgain = askAgain;
    const pending = (controller.runToolCall as (id: string, name: string, args: Record<string, unknown>) => Promise<void>).call(
      controller,
      'c1',
      'GetProductGroupPerformance',
      { customerName: 'Williams Collective' },
    );
    resolveCall(result);
    await pending;
    await vi.advanceTimersByTimeAsync(7000);
    expect(askAgain).toHaveBeenCalledTimes(1);
    expect(onLine.mock.calls.map((c) => (c[0] as { text: string }).text)).not.toContain(result.spoken);
    // the model speaks on the second asking, so nothing is shown in its place
    (controller.modelFoundItsVoice as () => void).call(controller);
    await vi.advanceTimersByTimeAsync(7000);
    expect(onLine.mock.calls.map((c) => (c[0] as { text: string }).text)).not.toContain(result.spoken);
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  it('shows the answer of every lookup in the response when the model says none of them', async () => {
    const { controller, onLine } = await live();
    const run = controller.runToolCall as (id: string, name: string, args: Record<string, unknown>) => Promise<void>;
    const first = run.call(controller, 'c1', 'GetPortfolio', { view: 'type_mix' });
    resolveCall({ ...result, spoken: 'You have 4 accounts of that type.', onScreen: undefined });
    await first;
    const second = run.call(controller, 'c2', 'GetCustomerBriefing', { customerName: 'Williams Collective' });
    resolveCall({ ...result, callId: 'c2', onScreen: undefined });
    await second;
    await vi.advanceTimersByTimeAsync(13000);
    const shown = onLine.mock.calls.map((c) => (c[0] as { text: string }).text).find((t) => t.includes('4 accounts'));
    expect(shown).toContain('Plumbing Supplies is $600,000');
  });

  it('does not ask again while another lookup of the response is still running', async () => {
    const { controller } = await live();
    const askAgain = vi.fn(() => true);
    let pending = true;
    Object.assign(controller.openai as Record<string, unknown>, { askAgain, lookupsPending: () => pending });
    const run = controller.runToolCall as (id: string, name: string, args: Record<string, unknown>) => Promise<void>;
    const first = run.call(controller, 'c1', 'GetPortfolio', { view: 'type_mix' });
    resolveCall({ ...result, onScreen: undefined });
    await first;
    await vi.advanceTimersByTimeAsync(7000);
    expect(askAgain).not.toHaveBeenCalled();
    pending = false;
    const second = run.call(controller, 'c2', 'GetCustomerBriefing', { customerName: 'Williams Collective' });
    resolveCall({ ...result, callId: 'c2', onScreen: undefined });
    await second;
    await vi.advanceTimersByTimeAsync(7000);
    expect(askAgain).toHaveBeenCalledTimes(1);
  });

  it('are kept when a second lookup in the same response has none of its own', async () => {
    const { controller, onLine } = await live();
    const run = controller.runToolCall as (id: string, name: string, args: Record<string, unknown>) => Promise<void>;
    const first = run.call(controller, 'c1', 'GetProductGroupPerformance', { customerName: 'Williams Collective' });
    resolveCall(result);
    await first;
    const second = run.call(controller, 'c2', 'GetPortfolio', { view: 'type_mix' });
    resolveCall({ ...result, callId: 'c2', spoken: 'Government is your largest customer type.', onScreen: undefined });
    await second;
    await vi.advanceTimersByTimeAsync(13000);
    const texts = onLine.mock.calls.map((c) => (c[0] as { text: string }).text);
    expect(texts).toContain(OTHER_PARTS);
  });
});
