import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// These cases exercise the retained Realtime transport explicitly.
vi.mock('../../web/src/voice-preferences', async (original) => {
  const prefs = await original<{ voicePreferences: () => Record<string, unknown> }>();
  return { ...prefs, voicePreferences: () => ({ ...prefs.voicePreferences(), model: 'gpt-realtime-2.1' }) };
});
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SLOW_SEARCH_MS } from '@nudge/shared';

// a spoken search says nothing for a minute, so the status the page draws its waiting line from has to carry what is being searched

let resolveCall: (r: unknown) => void = () => {};
const callTool = vi.fn(
  () =>
    new Promise((resolve) => {
      resolveCall = resolve;
    }),
);

vi.mock('../../web/src/realtime/speech', () => ({ speak: vi.fn(() => true), cancelSpeech: vi.fn(), speakable: (s: string) => s }));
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

const result = {
  callId: 'c1',
  ok: true,
  outcome: 'answered',
  spoken: 'Siemens announced a new plant.',
  written: '## Siemens\n- Siemens announced a new plant.',
  figures: [],
  asOf: null,
  refused: false,
};

type Status = { state: string; lookingUp?: string | null; lookingSlow?: boolean };

async function live(): Promise<{ controller: Record<string, unknown>; onStatus: ReturnType<typeof vi.fn> }> {
  const mod = await import(CONTROLLER);
  const onStatus = vi.fn();
  const controller = new mod.VoiceController('tok', { onLine: vi.fn(), onStatus, onPartial: vi.fn(), onAssistantPartial: vi.fn() });
  Object.assign(controller, {
    session: { sessionId: 's1', mode: 'openai', clientSecret: 'x', config: { tools: [] } },
    mode: 'openai',
    openai: {
      sendFunctionResult: vi.fn(),
      close: vi.fn(),
      heardSettled: () => null,
      lookupsPending: () => false,
      sayAside: () => true,
      cancelAside: vi.fn(),
    },
    state: 'listening',
  });
  return { controller, onStatus };
}

const latest = (onStatus: ReturnType<typeof vi.fn>): Status => onStatus.mock.calls.at(-1)?.[0] as Status;

describe('a spoken search while it runs', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    callTool.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('carries what is being searched, then that the wait is normal, then nothing once answered', async () => {
    const { controller, onStatus } = await live();
    const pending = (controller.runToolCall as (id: string, name: string, args: Record<string, unknown>) => Promise<void>).call(
      controller,
      'c1',
      'LookUpPublished',
      { subject: 'Siemens' },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(latest(onStatus)).toMatchObject({
      state: 'tool_running',
      lookingUp: 'Searching published sources on Siemens',
      lookingSlow: false,
    });
    await vi.advanceTimersByTimeAsync(SLOW_SEARCH_MS);
    expect(latest(onStatus)).toMatchObject({ lookingUp: 'Searching published sources on Siemens', lookingSlow: true });
    resolveCall(result);
    await pending;
    expect(latest(onStatus).lookingUp ?? null).toBeNull();
  });

  it('carries nothing for a quick lookup', async () => {
    const { controller, onStatus } = await live();
    const pending = (controller.runToolCall as (id: string, name: string, args: Record<string, unknown>) => Promise<void>).call(
      controller,
      'c1',
      'GetCustomerBriefing',
      { customerName: 'Williams Collective' },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(latest(onStatus)).toMatchObject({ state: 'tool_running', lookingUp: null });
    resolveCall(result);
    await pending;
  });
});
