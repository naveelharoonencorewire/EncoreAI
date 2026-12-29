import { describe, it, expect, vi } from 'vitest';

// These cases exercise the retained Realtime transport explicitly.
vi.mock('../../web/src/voice-preferences', async (original) => {
  const prefs = await original<{ voicePreferences: () => Record<string, unknown> }>();
  return { ...prefs, voicePreferences: () => ({ ...prefs.voicePreferences(), model: 'gpt-realtime-2.1' }) };
});
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// the listening hint invites typing during a live session, so what the rep types has to reach the spoken model, or it vanishes

vi.mock('../../web/src/realtime/speech', () => ({ speak: vi.fn(() => true), cancelSpeech: vi.fn(), speakable: (s: string) => s }));
vi.mock('../../web/src/realtime/openai-transport', () => ({ connectOpenAiRealtime: vi.fn() }));
vi.mock('../../web/src/realtime/realtime-api', () => ({
  callTool: vi.fn(),
  createSession: vi.fn(),
  endSession: vi.fn(),
  logDiagnostics: vi.fn(),
  logTranscript: vi.fn(async () => null),
  reportTurn: vi.fn(),
  ToolCallFailed: class extends Error {},
}));

const CONTROLLER = pathToFileURL(resolve(__dirname, '../../web/src/realtime/voice-controller.ts')).href;

async function live(): Promise<{
  controller: Record<string, unknown>;
  sendUserText: ReturnType<typeof vi.fn>;
  onLine: ReturnType<typeof vi.fn>;
}> {
  const mod = await import(CONTROLLER);
  const onLine = vi.fn();
  const controller = new mod.VoiceController('tok', { onLine, onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial: vi.fn() });
  const sendUserText = vi.fn(() => true);
  Object.assign(controller, {
    session: { sessionId: 's1', mode: 'openai', clientSecret: 'x', config: { tools: [] } },
    mode: 'openai',
    openai: {
      sendUserText,
      sendFunctionResult: vi.fn(),
      interrupt: vi.fn(),
      lookupsPending: () => false,
      close: vi.fn(),
      heardSettled: () => null,
    },
    state: 'listening',
  });
  return { controller, sendUserText, onLine };
}

describe('typing during a live voice session', () => {
  it('sends the words to the spoken model and shows them as the rep said them', async () => {
    const { controller, sendUserText, onLine } = await live();
    await (controller.say as (t: string) => Promise<void>).call(controller, '  What were Williams Collective sales last year?  ');
    expect(sendUserText).toHaveBeenCalledWith('What were Williams Collective sales last year?');
    expect(onLine).toHaveBeenCalledWith(expect.objectContaining({ role: 'user', text: 'What were Williams Collective sales last year?' }));
    // the typed words stand as what was heard, so the tool call carries them as the rep's own
    expect(controller.lastHeard).toBe('What were Williams Collective sales last year?');
  });

  it('never sends the words the browser recognised, which the model already hears as audio', async () => {
    const { controller, sendUserText } = await live();
    await (controller.say as (t: string, s: string) => Promise<void>).call(controller, 'what were their sales', 'speech_recognition');
    expect(sendUserText).not.toHaveBeenCalled();
  });

  it('sends nothing for an empty line', async () => {
    const { controller, sendUserText } = await live();
    await (controller.say as (t: string) => Promise<void>).call(controller, '   ');
    expect(sendUserText).not.toHaveBeenCalled();
  });
});
