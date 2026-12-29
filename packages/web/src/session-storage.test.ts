import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const device = vi.hoisted(() => ({ native: false }));
const secure = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), remove: vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => device.native } }));
vi.mock('@aparajita/capacitor-secure-storage', () => ({ SecureStorage: secure, KeychainAccess: { whenUnlockedThisDeviceOnly: 1 } }));

import { readSessionToken, removeSessionToken, saveSessionToken } from './session-storage';

let local: Map<string, string>;
let localWrite: ReturnType<typeof vi.fn>;

beforeEach(() => {
  device.native = false;
  local = new Map();
  localWrite = vi.fn((key: string, value: string) => local.set(key, value));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: localWrite,
    removeItem: (key: string) => local.delete(key),
  });
  secure.get.mockReset();
  secure.set.mockReset();
  secure.remove.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe('session persistence', () => {
  it('preserves existing browser sessions and expires them locally', async () => {
    await saveSessionToken({ token: 'browser-token', expiresAt: 1000 });
    expect(local.get('nudge.token')).toBe('browser-token');
    expect(await readSessionToken(999)).toBe('browser-token');
    expect(await readSessionToken(1000)).toBeNull();
    await removeSessionToken();
    expect(local.size).toBe(0);
    expect(secure.set).not.toHaveBeenCalled();
  });

  it('writes native credentials as one device-only encrypted item without iCloud synchronization', async () => {
    device.native = true;
    await saveSessionToken({ token: 'native-token', expiresAt: 1000 });
    expect(secure.set).toHaveBeenCalledWith('nudge.session', { token: 'native-token', expiresAt: 1000 }, false, false, 1);
    expect(localWrite).not.toHaveBeenCalled();
    secure.get.mockResolvedValue({ token: 'native-token', expiresAt: 1000 });
    expect(await readSessionToken(999)).toBe('native-token');
    expect(await readSessionToken(1000)).toBeNull();
    await removeSessionToken();
    expect(secure.remove).toHaveBeenCalledWith('nudge.session', false);
  });

  it('does not fall back to plaintext when native secure storage fails', async () => {
    device.native = true;
    local.set('nudge.token', 'plaintext-token');
    local.set('nudge.token.expires', '1000');
    secure.get.mockRejectedValue(new Error('keychain locked'));
    secure.set.mockRejectedValue(new Error('keychain locked'));
    secure.remove.mockRejectedValue(new Error('keychain locked'));
    await expect(readSessionToken(1)).rejects.toThrow('secure sign-in storage');
    await expect(saveSessionToken({ token: 'new-token', expiresAt: 1000 })).rejects.toThrow('secure sign-in storage');
    await expect(removeSessionToken()).rejects.toThrow('secure sign-in storage');
    expect(localWrite).not.toHaveBeenCalled();
  });

  it('rejects malformed native records and permits browser sessions when local storage is blocked', async () => {
    device.native = true;
    secure.get.mockResolvedValue({ token: 'token', expiresAt: '1000' });
    expect(await readSessionToken(1)).toBeNull();
    device.native = false;
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(await readSessionToken()).toBeNull();
    await expect(saveSessionToken({ token: 'memory-only', expiresAt: 1000 })).resolves.toBeUndefined();
  });

  it('serializes a native compare-and-delete with a new session saved while the read is pending', async () => {
    device.native = true;
    let held: { token: string; expiresAt: number } | null = { token: 'old', expiresAt: 1000 };
    let finishRead: ((value: unknown) => void) | undefined;
    let readStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      readStarted = resolve;
    });
    secure.get.mockImplementationOnce(() => {
      readStarted?.();
      return new Promise<unknown>((resolve) => {
        finishRead = resolve;
      });
    });
    secure.get.mockImplementation(() => Promise.resolve(held));
    secure.remove.mockImplementation(async () => {
      held = null;
    });
    secure.set.mockImplementation(async (_key, value) => {
      held = value;
    });
    const invalidation = removeSessionToken('old');
    await started;
    const replacement = saveSessionToken({ token: 'new', expiresAt: 2000 });
    expect(secure.set).not.toHaveBeenCalled();
    finishRead?.(held);
    await Promise.all([invalidation, replacement]);
    expect(await readSessionToken(1000)).toBe('new');
  });

  it('waits for an in-flight native replacement before conditionally invalidating an older token', async () => {
    device.native = true;
    let held: { token: string; expiresAt: number } | null = { token: 'old', expiresAt: 1000 };
    let finishWrite: (() => void) | undefined;
    let writeStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      writeStarted = resolve;
    });
    secure.get.mockImplementation(() => Promise.resolve(held));
    secure.set.mockImplementationOnce((_key, value) => {
      writeStarted?.();
      return new Promise<void>((resolve) => {
        finishWrite = () => {
          held = value;
          resolve();
        };
      });
    });
    const replacement = saveSessionToken({ token: 'new', expiresAt: 2000 });
    await started;
    const invalidation = removeSessionToken('old');
    expect(secure.get).not.toHaveBeenCalled();
    finishWrite?.();
    await Promise.all([replacement, invalidation]);
    expect(secure.remove).not.toHaveBeenCalled();
    expect(await readSessionToken(1000)).toBe('new');
  });
});
