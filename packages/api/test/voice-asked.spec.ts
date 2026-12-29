import { describe, it, expect, vi, beforeEach } from 'vitest';

// These cases exercise the retained Realtime transport explicitly.
vi.mock('../../web/src/voice-preferences', async (original) => {
  const prefs = await original<{ voicePreferences: () => Record<string, unknown> }>();
  return { ...prefs, voicePreferences: () => ({ ...prefs.voicePreferences(), model: 'gpt-realtime-2.1' }) };
});
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// on voice the rep's words reach the server only if the model copies them across, and without them a question about May comes back about June

const speak = vi.fn(() => true);
const callTool = vi.fn(() =>
  Promise.resolve({ callId: 'c1', ok: true, outcome: 'answered', spoken: 'x', written: 'x', figures: [], asOf: null, refused: false }),
);

vi.mock('../../web/src/realtime/speech', () => ({ speak, cancelSpeech: vi.fn(), speakable: (s: string) => s }));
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

async function live(): Promise<Record<string, unknown>> {
  const mod = await import(CONTROLLER);
  const controller = new mod.VoiceController('tok', {
    onLine: vi.fn(),
    onStatus: vi.fn(),
    onPartial: vi.fn(),
    onAssistantPartial: vi.fn(),
  });
  Object.assign(controller, {
    session: { sessionId: 's1', mode: 'openai', clientSecret: 'x', config: { tools: [] } },
    mode: 'openai',
    openai: { sendFunctionResult: vi.fn(), close: vi.fn(), heardSettled: () => null, lookupsPending: () => false },
    state: 'listening',
  });
  return controller as Record<string, unknown>;
}

const run = (c: Record<string, unknown>, args: Record<string, unknown>): Promise<void> =>
  (c.runToolCall as (id: string, name: string, a: Record<string, unknown>) => Promise<void>).call(c, 'c1', 'GetPeriodSales', args);

// callTool takes the token and the request, and the arguments the server reads sit inside the request
const sent = (): { asked?: string | null; heard?: string | null } =>
  ((callTool.mock.calls[0] as unknown[])[1] as { arguments: { asked?: string | null; heard?: string | null } }).arguments;

describe('the question reaching the period tool on voice', () => {
  beforeEach(() => {
    callTool.mockClear();
  });

  it('is what the model copied across, when it copied something', async () => {
    const c = await live();
    Object.assign(c, { lastHeard: 'what were their sales last quarter' });
    await run(c, { customerName: 'Williams Collective', asked: 'what were their sales in May' });
    expect(sent().asked).toBe('what were their sales in May');
  });

  // the whole point: the model is the one part of this that drifts, and a missing question silently loses the period
  it('falls back to what the rep was heard to say, when the model copied nothing', async () => {
    const c = await live();
    Object.assign(c, { lastHeard: 'what were their sales in May' });
    await run(c, { customerName: 'Williams Collective' });
    expect(sent().asked).toBe('what were their sales in May');
  });

  it('falls back when the model sent an empty question rather than none', async () => {
    const c = await live();
    Object.assign(c, { lastHeard: 'what were their sales in May' });
    await run(c, { customerName: 'Williams Collective', asked: '   ' });
    expect(sent().asked).toBe('what were their sales in May');
  });

  it('sends nothing rather than something wrong when neither is available', async () => {
    const c = await live();
    await run(c, { customerName: 'Williams Collective' });
    expect(sent().asked ?? null).toBeNull();
  });
  // the model's copy can be reworded, so the rep's own words go beside it for every check the server reads them for
  it('sends what the rep was heard to say beside the copy the model made', async () => {
    const c = await live();
    Object.assign(c, { lastHeard: 'compare varco slash mac to je richrds' });
    await run(c, { customerName: 'Varco Mac', asked: 'compare Varco Mac and JE Richards' });
    expect(sent().asked).toBe('compare Varco Mac and JE Richards');
    expect(sent().heard).toBe('compare varco slash mac to je richrds');
  });

  // the call can arrive before its own transcript, and then every words check reads the question before
  it('waits for the words of this turn when they have not arrived yet', async () => {
    const c = await live();
    Object.assign(c, { lastHeard: 'the question before' });
    let arrive: () => void = () => undefined;
    const pending = new Promise<void>((done) => {
      arrive = () => {
        Object.assign(c, { lastHeard: 'which of my accounts stopped buying' });
        done();
      };
    });
    Object.assign(c, { openai: { sendFunctionResult: vi.fn(), close: vi.fn(), heardSettled: () => pending, lookupsPending: () => false } });
    const running = run(c, { customerName: 'Williams Collective' });
    expect(callTool).not.toHaveBeenCalled();
    arrive();
    await running;
    expect(sent().heard).toBe('which of my accounts stopped buying');
  });
});
