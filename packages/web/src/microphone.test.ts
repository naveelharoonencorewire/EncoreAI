import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { microphoneChoice, microphoneState, monitorMicrophone, requestMicrophone, selectMicrophone } from './microphone';

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal(
    'CustomEvent',
    class extends Event {
      constructor(name: string) {
        super(name);
      }
    },
  );
  selectMicrophone('');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('shared microphone selection', () => {
  it('requests the chosen device with voice processing enabled', async () => {
    const getUserMedia = vi.fn().mockResolvedValue({});
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    selectMicrophone('usb-mic');
    await requestMicrophone();
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { deviceId: { exact: 'usb-mic' }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  });
  it('falls back once for an unplugged device and clears its saved selection', async () => {
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('Missing'), { name: 'NotFoundError' }))
      .mockResolvedValue({});
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    selectMicrophone('unplugged');
    await requestMicrophone();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[1][0].audio).not.toHaveProperty('deviceId');
    expect(microphoneChoice()).toBe('');
  });
  it('does not retry or change selection when permission is refused', async () => {
    const refused = Object.assign(new Error('Blocked'), { name: 'NotAllowedError' });
    const getUserMedia = vi.fn().mockRejectedValue(refused);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    selectMicrophone('private-mic');
    await expect(requestMicrophone()).rejects.toBe(refused);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(microphoneChoice()).toBe('private-mic');
  });
  it('meters the existing stream, shows mute as silence and releases its analyser', () => {
    vi.useFakeTimers();
    const track = Object.assign(new EventTarget(), { label: 'USB headset', enabled: true });
    const close = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal(
      'AudioContext',
      class {
        close = close;
        resume = vi.fn().mockResolvedValue(undefined);
        createAnalyser = () => ({ fftSize: 256, getByteTimeDomainData: (values: Uint8Array) => values.fill(160) });
        createMediaStreamSource = () => ({ connect: vi.fn() });
      },
    );
    const ended = vi.fn();
    const stop = monitorMicrophone({ getAudioTracks: () => [track] } as unknown as MediaStream, ended);
    vi.advanceTimersByTime(120);
    expect(microphoneState()).toEqual({ active: true, label: 'USB headset', level: 1 });
    track.enabled = false;
    vi.advanceTimersByTime(120);
    expect(microphoneState().level).toBe(0);
    track.dispatchEvent(new Event('ended'));
    expect(ended).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(microphoneState().active).toBe(false);
    stop();
    expect(close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
