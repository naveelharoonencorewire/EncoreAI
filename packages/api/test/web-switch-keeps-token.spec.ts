import { describe, it, expect, vi, afterEach } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// a switch can answer after its rep signed out and another signed in, so storing its token there would sign the first rep in on the second's tab

const AUTH = pathToFileURL(resolve(__dirname, '../../web/src/auth.ts')).href;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a distributor switch stores its token only when told to', () => {
  it('leaves the stored token alone until keep is called', async () => {
    const store = new Map<string, string>([['nudge.token', 'second-rep']]);
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      json: async () => ({ token: 'first-rep-switched', expiresAt: 4102444800000, user: {} }),
    }));
    const auth = (await import(AUTH)) as {
      switchEntity: (t: string, id: number) => Promise<{ session: { token: string }; keep: () => Promise<void> }>;
    };
    const { session, keep } = await auth.switchEntity('first-rep', 1007);
    expect(session.token).toBe('first-rep-switched');
    expect(store.get('nudge.token')).toBe('second-rep');
    await keep();
    expect(store.get('nudge.token')).toBe('first-rep-switched');
  });
});
