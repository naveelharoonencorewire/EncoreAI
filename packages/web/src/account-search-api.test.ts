import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEV_ENTITY_HEADER } from '@nudge/shared';

vi.mock('./api-url', () => ({ apiUrl: (path: string) => path }));
import { accountSearchContext, searchAccounts, setDevEntity } from './api';

afterEach(() => {
  setDevEntity(null);
  vi.unstubAllGlobals();
});

describe('the customer search API client', () => {
  it('encodes names and numbers and carries authorization, data source and cancellation', async () => {
    const result = { accounts: [], totalAccounts: 10, nextOffset: null };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(result)));
    vi.stubGlobal('fetch', fetchMock);
    setDevEntity(1004);
    expect(accountSearchContext()).toBe(1004);
    const request = new AbortController();
    expect(await searchAccounts('token', 'A&B #209245-03', 50, request.signal)).toEqual(result);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(new URL(url, 'https://nudge.test').searchParams.get('q')).toBe('A&B #209245-03');
    expect(new URL(url, 'https://nudge.test').searchParams.get('offset')).toBe('50');
    expect(init.headers).toMatchObject({ authorization: 'token', [DEV_ENTITY_HEADER]: '1004' });
    expect(init.signal).toBe(request.signal);
  });
  it.each([500, 401])('does not disguise an HTTP %s error as an empty customer list', async (status) => {
    vi.stubGlobal('fetch', async () => new Response('', { status }));
    await expect(searchAccounts('token', '', 0, new AbortController().signal)).rejects.toThrow(
      status === 401 ? 'session has expired' : 'Could not load',
    );
  });
});
