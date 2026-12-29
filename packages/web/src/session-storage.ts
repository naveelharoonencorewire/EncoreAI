import { Capacitor } from '@capacitor/core';
import { KeychainAccess, SecureStorage } from '@aparajita/capacitor-secure-storage';

const TOKEN_KEY = 'nudge.token';
const EXPIRY_KEY = 'nudge.token.expires';
const SESSION_KEY = 'nudge.session';
let pending: Promise<void> = Promise.resolve();

// the native bridge is asynchronous, so comparison and deletion share the writes' queue and an old server response cannot erase a newer session
function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation);
  pending = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

interface StoredSession {
  token: string;
  expiresAt: number;
}

function storageFailure(action: 'access' | 'save' | 'remove'): Error {
  return new Error(`Nudge could not ${action} this device's secure sign-in storage. Please unlock your device and try again.`);
}

export function readSessionToken(now = Date.now()): Promise<string | null> {
  return serialize(async () => {
    if (Capacitor.isNativePlatform()) {
      let value: unknown;
      try {
        value = await SecureStorage.get(SESSION_KEY, false, false);
      } catch {
        throw storageFailure('access');
      }
      if (!value || typeof value !== 'object') return null;
      const session = value as Partial<StoredSession>;
      return typeof session.token === 'string' &&
        session.token.length > 0 &&
        typeof session.expiresAt === 'number' &&
        Number.isFinite(session.expiresAt) &&
        session.expiresAt > now
        ? session.token
        : null;
    }
    try {
      const token = localStorage.getItem(TOKEN_KEY);
      const expiresAt = Number(localStorage.getItem(EXPIRY_KEY) ?? 0);
      return token && Number.isFinite(expiresAt) && expiresAt > now ? token : null;
    } catch {
      return null;
    }
  });
}

export function saveSessionToken(session: StoredSession): Promise<void> {
  return serialize(async () => {
    if (Capacitor.isNativePlatform()) {
      try {
        // one encrypted item keeps the token and expiry together, and credentials never sync to iCloud
        await SecureStorage.set(SESSION_KEY, { ...session }, false, false, KeychainAccess.whenUnlockedThisDeviceOnly);
        return;
      } catch {
        throw storageFailure('save');
      }
    }
    try {
      localStorage.setItem(TOKEN_KEY, session.token);
      localStorage.setItem(EXPIRY_KEY, String(session.expiresAt));
    } catch {
      // a browser refusing storage can still use the in-memory session until the page closes
    }
  });
}

export function removeSessionToken(expectedToken?: string): Promise<void> {
  return serialize(async () => {
    if (Capacitor.isNativePlatform()) {
      try {
        if (expectedToken !== undefined) {
          const held = await SecureStorage.get(SESSION_KEY, false, false);
          if (!held || typeof held !== 'object' || !('token' in held) || held.token !== expectedToken) return;
        }
        await SecureStorage.remove(SESSION_KEY, false);
        return;
      } catch {
        throw storageFailure('remove');
      }
    }
    try {
      if (expectedToken !== undefined && localStorage.getItem(TOKEN_KEY) !== expectedToken) return;
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(EXPIRY_KEY);
    } catch {
      // there is nothing to clear when browser storage was never available
    }
  });
}
