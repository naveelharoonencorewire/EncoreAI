// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import { saveUpdateState, takeUpdateState } from './update-state';

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('crypto', webcrypto);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('recovering a draft after an automatic deployment update', () => {
  it('restores the draft and thread once, without storing the session token', async () => {
    expect(await saveUpdateState('private-token', 'Unfinished question', 'thread-1')).toBe(true);
    expect(sessionStorage.getItem('nudge.updateState')).not.toContain('private-token');
    expect(await takeUpdateState('private-token')).toEqual({ draft: 'Unfinished question', threadId: 'thread-1' });
    expect(await takeUpdateState('private-token')).toBeNull();
  });

  it('never restores another user or distributor session draft', async () => {
    await saveUpdateState('first-session', 'Private question', 'thread-1');
    expect(await takeUpdateState('second-session')).toBeNull();
  });

  it('expires the temporary draft after five minutes', async () => {
    await saveUpdateState('token', 'Expired question');
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60_000 + 1);
    expect(await takeUpdateState('token')).toBeNull();
  });

  it('keeps a nonempty draft on screen if storage is unavailable', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage disabled');
    });
    expect(await saveUpdateState('token', 'Do not lose this')).toBe(false);
    expect(await saveUpdateState('token', '')).toBe(true);
  });

  it('allows simultaneous mount effects to restore the same draft', async () => {
    await saveUpdateState('token', 'Keep this during StrictMode');
    const drafts = await Promise.all([takeUpdateState('token'), takeUpdateState('token')]);
    expect(drafts.every((draft) => draft?.draft === 'Keep this during StrictMode')).toBe(true);
  });
});
