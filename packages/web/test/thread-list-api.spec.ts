import { afterEach, describe, expect, it, vi } from 'vitest';
import { listThreads } from '../src/api';

vi.mock('../src/api-url', () => ({ apiUrl: (path: string) => path }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// a refused or failed load is an error the panel shows, never an empty list that reads as no conversations
describe('the conversation list on the API boundary', () => {
  it('returns the list and gives the request a time limit', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [{ id: 'one' }] });
    vi.stubGlobal('fetch', fetchMock);
    await expect(listThreads('token')).resolves.toEqual([{ id: 'one' }]);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/threads');
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('token');
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it.each([401, 403])('says the session has expired on %i', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status }));
    await expect(listThreads('token')).rejects.toThrow('Your session has expired. Sign in again.');
  });

  it('says the list could not load on a server failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    await expect(listThreads('token')).rejects.toThrow('Could not load your conversations.');
  });

  it('says the list could not load when the request never completes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('The operation was aborted due to timeout', 'TimeoutError')));
    await expect(listThreads('token')).rejects.toThrow('Could not load your conversations.');
  });
});
