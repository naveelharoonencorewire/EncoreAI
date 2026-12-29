import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { VISIT_BRIEF_TOOL } from '@nudge/shared';
import type { VisitBrief } from '@nudge/shared';

// a brief asked for out loud says its short version, and the page goes on screen with that line, never to the spoken model

const speak = vi.fn(() => true);
let resolveCall: (r: unknown) => void = () => {};
const callTool = vi.fn(
  () =>
    new Promise((resolve) => {
      resolveCall = resolve;
    }),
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

const brief: VisitBrief = {
  account: 'Williams Collective',
  custId: 1,
  customerType: 'Government',
  playbook: null,
  job: null,
  header: [],
  sections: [{ id: 'lead', title: "What I'd lead with", lines: ['Lead with Lighting, to win back what fell away'] }],
  toFindOut: [],
  asOf: 'June 2025',
  partial: false,
};

const result = {
  callId: 'c1',
  ok: true,
  outcome: 'answered',
  spoken: "Here's your brief for Williams Collective. The full brief is on screen.",
  written: '## Williams Collective - visit brief',
  figures: [],
  asOf: 'June 2025',
  refused: false,
  brief,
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
    openai: { sendFunctionResult, close: vi.fn(), heardSettled: () => null, askAgain: () => false, lookupsPending: () => false },
    state: 'listening',
  });
  return { controller, sendFunctionResult, onLine };
}

async function briefCalled(controller: Record<string, unknown>): Promise<void> {
  const run = controller.runToolCall as (id: string, name: string, args: Record<string, unknown>) => Promise<void>;
  const pending = run.call(controller, 'c1', VISIT_BRIEF_TOOL, { customerName: 'Williams Collective' });
  resolveCall(result);
  await pending;
}

describe('a visit brief asked for out loud, on screen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { dispatchEvent: vi.fn(), setTimeout, clearTimeout });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('never hands the page to the spoken model', async () => {
    const { controller, sendFunctionResult } = await live();
    await briefCalled(controller);
    const sent = String(sendFunctionResult.mock.calls[0]?.[1] ?? '');
    expect(sent).toContain('The full brief is on screen');
    expect(sent).not.toContain('"brief"');
    expect(sent).not.toContain('to win back');
  });

  it('draws the page on the line shown when the model stays silent, and on no later line', async () => {
    const { controller, onLine } = await live();
    await briefCalled(controller);
    await vi.advanceTimersByTimeAsync(7000);
    const lines = onLine.mock.calls.map((c) => c[0] as { text: string; brief?: VisitBrief });
    const shown = lines.find((l) => l.text.includes('The full brief is on screen'));
    expect(shown?.brief).toEqual(brief);
    expect((controller as { pendingBrief?: VisitBrief }).pendingBrief).toBeUndefined();
  });
});
