import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const device = vi.hoisted(() => ({ native: true }));
const engine = vi.hoisted(() => ({ speak: vi.fn(), stop: vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => device.native } }));
vi.mock('@capacitor-community/text-to-speech', () => ({ TextToSpeech: engine }));

import { cancelSpeech, speak } from './speech';

const flush = async () => {
  await vi.dynamicImportSettled();
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  device.native = true;
  engine.speak.mockReset().mockResolvedValue(undefined);
  engine.stop.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('window', { clearTimeout, clearInterval, setTimeout, setInterval, dispatchEvent: vi.fn() });
});
afterEach(async () => {
  cancelSpeech();
  await flush();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('speech cancellation', () => {
  it('does not start native speech cancelled while its preceding stop is pending', async () => {
    speak('Cancelled before it starts');
    cancelSpeech();
    await flush();
    expect(engine.speak).not.toHaveBeenCalled();
  });

  it('ignores completion of an old native utterance after cancellation', async () => {
    let finished: (() => void) | undefined;
    engine.speak.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finished = resolve;
        }),
    );
    const onEnd = vi.fn();
    expect(speak('Read this answer', onEnd)).toBe(true);
    await flush();
    expect(engine.speak).toHaveBeenCalledWith(expect.objectContaining({ category: 'ambient', text: 'Read this answer' }));
    cancelSpeech();
    finished?.();
    await flush();
    expect(onEnd).not.toHaveBeenCalled();
    expect(engine.stop).toHaveBeenCalled();
  });

  it('cancels the browser delay so a stopped answer cannot start speaking later', () => {
    device.native = false;
    const browserSpeak = vi.fn();
    vi.stubGlobal('window', {
      clearTimeout,
      clearInterval,
      setTimeout,
      setInterval,
      speechSynthesis: { getVoices: () => [], speak: browserSpeak, cancel: vi.fn() },
    });
    vi.stubGlobal(
      'SpeechSynthesisUtterance',
      class {
        text: string;
        constructor(text: string) {
          this.text = text;
        }
      },
    );
    expect(speak('Do not start later')).toBe(true);
    cancelSpeech();
    vi.advanceTimersByTime(100);
    expect(browserSpeak).not.toHaveBeenCalled();
  });
});
