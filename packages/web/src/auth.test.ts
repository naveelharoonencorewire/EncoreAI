import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const device = vi.hoisted(() => ({ native: false, held: null as unknown }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => device.native } }));
vi.mock('@aparajita/capacitor-secure-storage', () => ({
  KeychainAccess: { whenUnlockedThisDeviceOnly: 1 },
  SecureStorage: {
    get: async () => device.held,
    set: async (_key: string, value: unknown) => {
      device.held = value;
    },
    remove: async () => {
      device.held = null;
    },
  },
}));
vi.mock('./api-url', () => ({ apiUrl: (path: string) => path }));

import { resumeSession, storedToken } from './auth';
import { saveSessionToken } from './session-storage';

beforeEach(() => {
  device.held = null;
  const local = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => local.set(key, value),
    removeItem: (key: string) => local.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe.each([false, true])('session refusal on native=%s', (native) => {
  it.each([401, 403])('keeps a newer persisted login when old validation returns %s late', async (status) => {
    device.native = native;
    const expiresAt = Date.now() + 60_000;
    await saveSessionToken({ token: 'old', expiresAt });
    let refuse: ((response: Response) => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            refuse = resolve;
          }),
      ),
    );
    const checkingOld = resumeSession('old');
    await saveSessionToken({ token: 'new', expiresAt });
    refuse?.(new Response('', { status }));
    expect(await checkingOld).toBeNull();
    expect(await storedToken()).toBe('new');
  });

  it('removes a refused token when it is still the persisted session', async () => {
    device.native = native;
    await saveSessionToken({ token: 'old', expiresAt: Date.now() + 60_000 });
    vi.stubGlobal('fetch', async () => new Response('', { status: 401 }));
    expect(await resumeSession('old')).toBeNull();
    expect(await storedToken()).toBeNull();
  });
});
