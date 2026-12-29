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
  endSession: vi.fn(),
  sendMessage: vi.fn(),
}));
vi.mock('../voice-preferences', () => ({
  voicePreferences: () => ({ inputMode: 'hands-free', noiseReduction: 'near_field', model: 'gpt-live-1' }),
}));
vi.mock('../microphone', () => ({ requestMicrophone: async () => ({ getTracks: () => [] }), monitorMicrophone: () => () => {} }));
vi.mock('./speech', () => ({ speak: vi.fn(() => true), cancelSpeech: vi.fn(), speakable: (s: string) => s }));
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
  endSession: mocks.endSession,
  logDiagnostics: vi.fn(),
  logTranscript: vi.fn(async () => null),
  reportTurn: vi.fn(),
  ToolCallFailed: class extends Error {},
}));
vi.mock('../api', () => ({ sendMessage: mocks.sendMessage, getMessageProgress: async () => null, voiceHeaders: () => ({}) }));

import { LIVE_IDLE_NOTICE, LIVE_IDLE_STOP_MS, VoiceController } from './voice-controller';

const HEARD_SETTLES_MS = 5_000;
const dispatched = vi.fn();
const cuePitch = vi.fn();
const closeAudio = vi.fn(async () => {});

async function startLive(ready = true): Promise<VoiceController> {
  const c = new VoiceController('tok', { onLine: vi.fn(), onStatus: vi.fn(), onPartial: vi.fn(), onAssistantPartial: vi.fn() });
  await c.start();
  expect(mocks.handlers).not.toBeNull();
  if (ready) mocks.handlers!.onStarted();
  return c;
}

const stoppedIdle = (): boolean => mocks.close.mock.calls.some(([reason]) => reason === 'live_idle');

describe('GPT-Live stops itself after a quiet spell, since every connected second is billed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.handlers = null;
    mocks.close.mockClear();
    mocks.endSession.mockClear();
    mocks.sendMessage.mockReset();
    dispatched.mockClear();
    cuePitch.mockClear();
    closeAudio.mockClear();
    vi.stubGlobal(
      'AudioContext',
      class {
        readonly state = 'running';
        readonly currentTime = 0;
        readonly close = closeAudio;
        async resume() {}
        createGain() {
          return {
            gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
            connect: vi.fn(),
            disconnect: vi.fn(),
          };
        }
        createOscillator() {
          return {
            frequency: { setValueAtTime: cuePitch },
            connect: (gain: unknown) => gain,
            disconnect: vi.fn(),
            start: vi.fn(),
            onended: null as (() => void) | null,
            stop() {
              this.onended?.();
            },
          };
        }
      },
    );
    vi.stubGlobal('window', {
      setTimeout: (go: () => void, ms: number) => setTimeout(go, ms),
      clearTimeout: (t: ReturnType<typeof setTimeout>) => clearTimeout(t),
      dispatchEvent: dispatched,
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

  it('closes an untouched session after a minute with its own end reason, and tells the rep why', async () => {
    await startLive();
    await vi.advanceTimersByTimeAsync(LIVE_IDLE_STOP_MS - 1);
    expect(stoppedIdle()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(stoppedIdle()).toBe(true);
    expect(cuePitch.mock.calls.map(([pitch]) => pitch)).toEqual([523.25, 659.25, 659.25, 523.25]);
    expect(dispatched.mock.calls.map(([e]) => (e as { init?: { detail?: unknown } }).init?.detail)).toContain(LIVE_IDLE_NOTICE);
  });

  it('restarts the clock when the rep speaks or Nudge answers', async () => {
    await startLive();
    await vi.advanceTimersByTimeAsync(LIVE_IDLE_STOP_MS / 2);
    mocks.handlers!.onHeard('how is acme doing this quarter');
    await vi.advanceTimersByTimeAsync(HEARD_SETTLES_MS);
    await vi.advanceTimersByTimeAsync(LIVE_IDLE_STOP_MS - HEARD_SETTLES_MS);
    expect(stoppedIdle()).toBe(false);
    mocks.handlers!.onSaid('Acme is up eight percent.');
    await vi.advanceTimersByTimeAsync(LIVE_IDLE_STOP_MS - 1);
    expect(stoppedIdle()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(stoppedIdle()).toBe(true);
  });

  it('does not let background noise transcribed as a stock phrase keep the session open', async () => {
    await startLive();
    await vi.advanceTimersByTimeAsync(LIVE_IDLE_STOP_MS - 10_000);
    mocks.handlers!.onHeard('Thank you.');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stoppedIdle()).toBe(true);
  });

  it('holds the session open while a lookup is still running, then counts from its answer', async () => {
    let answer: (v: unknown) => void = () => {};
    mocks.sendMessage.mockImplementation(() => new Promise((r) => (answer = r)));
    await startLive();
    mocks.handlers!.onHeard('brief me on acme');
    mocks.handlers!.onDelegation('d1');
    await vi.advanceTimersByTimeAsync(LIVE_IDLE_STOP_MS + 60_000);
    expect(stoppedIdle()).toBe(false);
    answer({ correlationId: 'q1', clarificationOptions: [], answer: { spoken: 'Acme is steady.', written: 'Acme is steady.' } });
    await vi.advanceTimersByTimeAsync(LIVE_IDLE_STOP_MS - 1);
    expect(stoppedIdle()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(stoppedIdle()).toBe(true);
  });

  it('a rep who stops voice themselves is not stopped again later', async () => {
    const c = await startLive(false);
    expect(cuePitch).not.toHaveBeenCalled();
    mocks.handlers!.onStarted();
    mocks.handlers!.onStarted();
    expect(cuePitch.mock.calls.map(([pitch]) => pitch)).toEqual([523.25, 659.25]);
    c.stop();
    c.stop();
    await vi.advanceTimersByTimeAsync(LIVE_IDLE_STOP_MS * 2);
    expect(cuePitch.mock.calls.map(([pitch]) => pitch)).toEqual([523.25, 659.25, 659.25, 523.25]);
    expect(closeAudio).toHaveBeenCalledTimes(1);
    expect(stoppedIdle()).toBe(false);
    expect(dispatched.mock.calls.map(([e]) => (e as { init?: { detail?: unknown } }).init?.detail)).not.toContain(LIVE_IDLE_NOTICE);
  });

  it('plays neither cue when stopped before GPT Live is ready', async () => {
    const c = await startLive(false);
    c.stop();
    mocks.handlers!.onStarted();
    expect(cuePitch).not.toHaveBeenCalled();
    expect(closeAudio).toHaveBeenCalledTimes(1);
  });
});
