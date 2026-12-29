import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { voicePreferences } from './voice-preferences';

let local: Map<string, string>;

beforeEach(() => {
  local = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => local.set(key, value),
  });
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
});

afterEach(() => vi.unstubAllGlobals());

describe('voice model preference', () => {
  it('starts on GPT Live', () => {
    expect(voicePreferences().model).toBe('gpt-live-1');
  });

  it.each(['gpt-realtime-2.1', 'gpt-realtime', 'gpt-live-1', 'unknown'])('ignores the old saved model %s', (model) => {
    local.set('nudge.voice-preferences', JSON.stringify({ model }));
    expect(voicePreferences().model).toBe('gpt-live-1');
  });

  it('uses GPT Live when saved preferences are malformed or storage is unavailable', () => {
    local.set('nudge.voice-preferences', '{');
    expect(voicePreferences().model).toBe('gpt-live-1');
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
    });
    expect(voicePreferences().model).toBe('gpt-live-1');
  });
});
