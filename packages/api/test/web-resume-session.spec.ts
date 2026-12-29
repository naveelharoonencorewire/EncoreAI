import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// only a refusal ends a saved session; a server that is down or restarting says nothing about the token, and offline must not leave a blank screen

const AUTH = pathToFileURL(resolve(__dirname, '../../web/src/auth.ts')).href;
const KEY = 'nudge.token';

function storage(): Storage {
  const held = new Map<string, string>();
  return {
    getItem: (k: string) => held.get(k) ?? null,
    setItem: (k: string, v: string) => void held.set(k, v),
    removeItem: (k: string) => void held.delete(k),
    clear: () => held.clear(),
    key: () => null,
    length: 0,
  } as Storage;
}

beforeEach(() => {
  const s = storage();
  s.setItem(KEY, 'tok');
  s.setItem('nudge.token.expires', String(Date.now() + 60_000));
  vi.stubGlobal('localStorage', s);
});
afterEach(() => vi.unstubAllGlobals());

async function resume(answer: () => Promise<Response>): Promise<unknown> {
  vi.stubGlobal('fetch', vi.fn(answer));
  const mod = await import(AUTH);
  return mod.resumeSession('tok');
}

describe('resuming a saved session', () => {
  it('says the server could not be reached when the browser is offline, and keeps the token', async () => {
    expect(await resume(() => Promise.reject(new TypeError('Failed to fetch')))).toBe('unreachable');
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });

  it('keeps the token through a server error', async () => {
    expect(await resume(async () => new Response('', { status: 503 }))).toBe('unreachable');
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });

  it('forgets the token when the server refuses it', async () => {
    expect(await resume(async () => new Response('', { status: 401 }))).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });
});
