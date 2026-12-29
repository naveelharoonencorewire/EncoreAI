import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberOpenThread, rememberedThread } from './open-thread';

let held: Map<string, string>;

beforeEach(() => {
  held = new Map();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => held.set(key, value),
    removeItem: (key: string) => held.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('the open conversation kept across a reload', () => {
  it('reads back the conversation that was open', () => {
    expect(rememberedThread()).toBeNull();
    rememberOpenThread('t-1');
    expect(rememberedThread()).toBe('t-1');
    rememberOpenThread('t-2');
    expect(rememberedThread()).toBe('t-2');
  });

  it('forgets it when a new conversation starts or the rep signs out', () => {
    rememberOpenThread('t-1');
    rememberOpenThread(undefined);
    expect(rememberedThread()).toBeNull();
  });

  it('keeps it in the tab only, so it is never written to storage that outlives the tab', () => {
    const local = { setItem: vi.fn(), getItem: vi.fn(), removeItem: vi.fn() };
    vi.stubGlobal('localStorage', local);
    rememberOpenThread('t-1');
    expect(local.setItem).not.toHaveBeenCalled();
    expect([...held.values()]).toEqual(['t-1']);
  });

  it('carries on without it when the browser refuses storage', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    });
    expect(() => rememberOpenThread('t-1')).not.toThrow();
    expect(() => rememberOpenThread(undefined)).not.toThrow();
    expect(rememberedThread()).toBeNull();
  });
});
