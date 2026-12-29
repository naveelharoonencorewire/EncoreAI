import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// These cases exercise the retained Realtime transport explicitly.
vi.mock('../../web/src/voice-preferences', async (original) => {
  const prefs = await original<{ voicePreferences: () => Record<string, unknown> }>();
  return { ...prefs, voicePreferences: () => ({ ...prefs.voicePreferences(), model: 'gpt-realtime-2.1' }) };
});
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// a tool result landing after the session stopped must not be handed to whatever connection exists and read out seconds later

// the browser modules touch the window at call time, so the controller is loaded with those stood in for, off a path the typecheck does not follow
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

interface Handle {
  sendFunctionResult: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  heardSettled: () => Promise<void> | null;
  askAgain: ReturnType<typeof vi.fn>;
  lookupsPending: () => boolean;
}

const handle = (heard: Promise<void> | null = null): Handle => ({
  sendFunctionResult: vi.fn(),
  close: vi.fn(),
  heardSettled: () => heard,
  askAgain: vi.fn(() => true),
  lookupsPending: () => false,
});

const result = {
  callId: 'c1',
  ok: true,
  outcome: 'answered',
  spoken: 'Williams Collective placed 459 orders.',
  written: 'Orders: 459',
  figures: ['Total orders: 459'],
  asOf: 'June 2025',
  refused: false,
};

async function live(
  heard: Promise<void> | null = null,
): Promise<{ controller: Record<string, unknown>; openai: Handle; onLine: ReturnType<typeof vi.fn> }> {
  const mod = await import(CONTROLLER);
  const onLine = vi.fn();
  const controller = new mod.VoiceController('tok', { onLine, onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial: vi.fn() });
  const openai = handle(heard);
  // the shape the controller is in after a session was minted and the realtime connection came up
  Object.assign(controller, {
    session: { sessionId: 's1', mode: 'openai', clientSecret: 'x', config: { tools: [] } },
    mode: 'openai',
    openai,
    state: 'listening',
  });
  return { controller, openai, onLine };
}

const run = (c: Record<string, unknown>): Promise<void> =>
  (c.runToolCall as (id: string, name: string, args: Record<string, unknown>) => Promise<void>).call(c, 'c1', 'GetRevenueSummary', {
    customerName: 'Williams Collective',
  });

describe('a tool result that arrives after the session ended', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    speak.mockClear();
    callTool.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reaches the connection and arms the silence fallback while the session is live', async () => {
    const { controller, openai } = await live();
    const pending = run(controller);
    resolveCall(result);
    await pending;
    expect(openai.sendFunctionResult).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(7000);
    expect(openai.askAgain).toHaveBeenCalledTimes(1);
    expect(speak).not.toHaveBeenCalled();
  });

  it('is dropped after stop, so nothing is sent and nothing is read out', async () => {
    const { controller, openai, onLine } = await live();
    const pending = run(controller);
    (controller.stop as () => void).call(controller);
    resolveCall(result);
    await pending;
    expect(openai.sendFunctionResult).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(7000);
    expect(speak).not.toHaveBeenCalled();
    expect(onLine).not.toHaveBeenCalled();
  });

  it('never reaches a replacement connection opened after the stop', async () => {
    const { controller, openai } = await live();
    const pending = run(controller);
    (controller.stop as () => void).call(controller);
    // the next start stands a new connection up, which the old result must not be handed to
    const replacement = handle();
    Object.assign(controller, {
      session: { sessionId: 's2', mode: 'openai', clientSecret: 'y', config: { tools: [] } },
      openai: replacement,
      state: 'listening',
    });
    resolveCall(result);
    await pending;
    expect(openai.sendFunctionResult).not.toHaveBeenCalled();
    expect(replacement.sendFunctionResult).not.toHaveBeenCalled();
  });
});

describe('a tool call still waiting for the words it was asked in', () => {
  let settle: () => void = () => {};
  const waiting = (): Promise<void> =>
    new Promise<void>((resolve) => {
      settle = resolve;
    });

  beforeEach(() => {
    callTool.mockClear();
  });

  it('is sent under its own session once the words arrive', async () => {
    const { controller } = await live(waiting());
    const pending = run(controller);
    settle();
    await vi.waitFor(() => expect(callTool).toHaveBeenCalledTimes(1));
    expect((callTool.mock.calls[0] as unknown[])[1]).toMatchObject({ sessionId: 's1' });
    resolveCall(result);
    await pending;
  });

  it('is never sent once the session stopped and another started during the wait', async () => {
    const { controller, openai } = await live(waiting());
    const pending = run(controller);
    (controller.stop as () => void).call(controller);
    const replacement = handle();
    Object.assign(controller, {
      session: { sessionId: 's2', mode: 'openai', clientSecret: 'y', config: { tools: [] } },
      openai: replacement,
      state: 'listening',
    });
    settle();
    // a call that was sent waits on its reply, so the reply is given and the assertions below decide
    await new Promise((r) => setTimeout(r, 0));
    resolveCall(result);
    await pending;
    expect(callTool).not.toHaveBeenCalled();
    expect(openai.sendFunctionResult).not.toHaveBeenCalled();
    expect(replacement.sendFunctionResult).not.toHaveBeenCalled();
  });

  it('is never sent after a plain stop either, so the stop costs no lookup', async () => {
    const { controller } = await live(waiting());
    const pending = run(controller);
    (controller.stop as () => void).call(controller);
    settle();
    // a call that was sent waits on its reply, so the reply is given and the assertions below decide
    await new Promise((r) => setTimeout(r, 0));
    resolveCall(result);
    await pending;
    expect(callTool).not.toHaveBeenCalled();
  });
});
