import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// These cases exercise the retained Realtime transport explicitly.
vi.mock('../../web/src/voice-preferences', async (original) => {
  const prefs = await original<{ voicePreferences: () => Record<string, unknown> }>();
  return { ...prefs, voicePreferences: () => ({ ...prefs.voicePreferences(), model: 'gpt-realtime-2.1' }) };
});
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// the warning about a connection left open means a start landed on a live one, so an ordinary stop closing its own must not raise it

vi.mock('../../web/src/realtime/speech', () => ({ speak: vi.fn(() => true), cancelSpeech: vi.fn(), speakable: (s: string) => s }));
vi.mock('../../web/src/realtime/openai-transport', () => ({ connectOpenAiRealtime: vi.fn() }));
vi.mock('../../web/src/realtime/realtime-api', () => ({
  callTool: vi.fn(),
  createSession: vi.fn(() => new Promise(() => undefined)),
  endSession: vi.fn(),
  logDiagnostics: vi.fn(),
  logTranscript: vi.fn(async () => null),
  reportTurn: vi.fn(),
  ToolCallFailed: class extends Error {},
}));

const CONTROLLER = pathToFileURL(resolve(__dirname, '../../web/src/realtime/voice-controller.ts')).href;
const LEFT_OPEN = /closing a connection that was still open/;

async function withConnection(
  state: string,
): Promise<{ controller: { start(): Promise<void>; stop(): void }; close: ReturnType<typeof vi.fn> }> {
  const mod = await import(CONTROLLER);
  const controller = new mod.VoiceController('tok', {
    onLine: vi.fn(),
    onStatus: vi.fn(),
    onPartial: vi.fn(),
    onAssistantPartial: vi.fn(),
  });
  const close = vi.fn();
  Object.assign(controller, {
    session: { sessionId: 's1', mode: 'openai', clientSecret: 'x', config: { tools: [] } },
    mode: 'openai',
    openai: {
      sendUserText: vi.fn(),
      sendFunctionResult: vi.fn(),
      interrupt: vi.fn(),
      lookupsPending: () => false,
      close,
      heardSettled: () => null,
    },
    state,
  });
  return { controller, close };
}

const warned = (spy: ReturnType<typeof vi.spyOn>): boolean =>
  spy.mock.calls.some((args: unknown[]) => args.some((a) => LEFT_OPEN.test(String(a))));

describe('the warning about a connection left open', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    warn.mockRestore();
  });

  it('stays quiet when the rep stops a live session', async () => {
    const { controller, close } = await withConnection('listening');
    controller.stop();
    expect(close).toHaveBeenCalledTimes(1);
    expect(warned(warn)).toBe(false);
  });

  it('is raised when a start finds the last connection still open', async () => {
    const { controller, close } = await withConnection('error');
    void controller.start();
    expect(close).toHaveBeenCalledTimes(1);
    expect(warned(warn)).toBe(true);
  });
});
