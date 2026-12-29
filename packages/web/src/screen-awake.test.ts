import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const device = vi.hoisted(() => ({ native: false }));
const keep = vi.hoisted(() => ({ keepAwake: vi.fn(), allowSleep: vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => device.native } }));
vi.mock('@capacitor-community/keep-awake', () => ({ KeepAwake: keep }));

import { keepScreenAwake } from './screen-awake';

interface Sentinel {
  released: boolean;
  release: ReturnType<typeof vi.fn>;
}

let page: { visibilityState: string; listeners: Map<string, Set<() => void>> };
let sentinels: Sentinel[];
let request: ReturnType<typeof vi.fn>;

function sentinel(): Sentinel {
  const s: Sentinel = {
    released: false,
    release: vi.fn(async () => {
      s.released = true;
    }),
  };
  sentinels.push(s);
  return s;
}

function show(state: 'visible' | 'hidden'): void {
  page.visibilityState = state;
  for (const listener of page.listeners.get('visibilitychange') ?? []) listener();
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  device.native = false;
  sentinels = [];
  request = vi.fn(async () => sentinel());
  page = { visibilityState: 'visible', listeners: new Map() };
  vi.stubGlobal('navigator', { wakeLock: { request } });
  vi.stubGlobal('document', {
    get visibilityState() {
      return page.visibilityState;
    },
    addEventListener: (type: string, listener: () => void) => {
      if (!page.listeners.has(type)) page.listeners.set(type, new Set());
      page.listeners.get(type)?.add(listener);
    },
    removeEventListener: (type: string, listener: () => void) => page.listeners.get(type)?.delete(listener),
  });
  keep.keepAwake.mockReset().mockResolvedValue(undefined);
  keep.allowSleep.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());

describe('the screen kept awake while voice is live', () => {
  it('holds a screen wake lock and lets it go when voice stops', async () => {
    const release = keepScreenAwake();
    await settle();
    expect(request).toHaveBeenCalledWith('screen');
    expect(sentinels).toHaveLength(1);
    release();
    await settle();
    expect(sentinels[0].release).toHaveBeenCalledTimes(1);
    expect(page.listeners.get('visibilitychange')?.size ?? 0).toBe(0);
  });

  it('asks again when the page comes back, since the browser lets the lock go while it is hidden', async () => {
    const release = keepScreenAwake();
    await settle();
    sentinels[0].released = true;
    show('hidden');
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
    show('visible');
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
    release();
    show('hidden');
    show('visible');
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not ask twice while the lock it holds is still held', async () => {
    keepScreenAwake();
    await settle();
    show('visible');
    await settle();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('lets go of a lock that arrives after voice already stopped', async () => {
    let grant: (s: Sentinel) => void = () => {};
    request.mockImplementation(() => new Promise<Sentinel>((resolve) => (grant = resolve)));
    const release = keepScreenAwake();
    release();
    grant(sentinel());
    await settle();
    expect(sentinels[0].release).toHaveBeenCalledTimes(1);
  });

  it('never fails voice when the lock is refused or the browser has none', async () => {
    request.mockRejectedValue(new Error('NotAllowedError'));
    expect(() => keepScreenAwake()()).not.toThrow();
    await settle();
    vi.stubGlobal('navigator', {});
    const release = keepScreenAwake();
    await settle();
    expect(() => release()).not.toThrow();
  });

  it('asks nothing of a page that is hidden when voice starts', async () => {
    page.visibilityState = 'hidden';
    keepScreenAwake();
    await settle();
    expect(request).not.toHaveBeenCalled();
  });

  it('keeps the app awake through its plugin on a phone, and lets it sleep again after', async () => {
    device.native = true;
    const release = keepScreenAwake();
    await settle();
    expect(keep.keepAwake).toHaveBeenCalledTimes(1);
    release();
    await settle();
    expect(keep.allowSleep).toHaveBeenCalledTimes(1);
  });

  it('never fails voice when the plugin refuses', async () => {
    device.native = true;
    keep.keepAwake.mockRejectedValue(new Error('unavailable'));
    keep.allowSleep.mockRejectedValue(new Error('unavailable'));
    const release = keepScreenAwake();
    await settle();
    expect(() => release()).not.toThrow();
    await settle();
  });

  it('leaves the plugin alone in a browser', async () => {
    keepScreenAwake()();
    await settle();
    expect(keep.keepAwake).not.toHaveBeenCalled();
    expect(keep.allowSleep).not.toHaveBeenCalled();
  });
});
