import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('./api-url', () => ({ apiUrl: (path: string) => path }));
import { getSourceTable } from './api';
afterEach(() => vi.unstubAllGlobals());
describe('source table requests', () => {
  it('loads just the selected answer source with paging, sorting, filtering and cancellation', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ rows: [] })));
    vi.stubGlobal('fetch', fetchMock);
    const request = new AbortController();
    await getSourceTable(
      'token',
      { threadId: 'thread', messageId: 'message' },
      'source',
      { offset: 50, filter: 'A&B', sort: 'value', direction: 'desc' },
      request.signal,
    );
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const parsed = new URL(url, 'https://nudge.test');
    expect(parsed.pathname).toBe('/api/threads/thread/messages/message/sources/source');
    expect(parsed.searchParams.get('filter')).toBe('A&B');
    expect(parsed.searchParams.get('offset')).toBe('50');
    expect(parsed.searchParams.get('sort')).toBe('value');
    expect(init.signal).toBe(request.signal);
    expect(init.headers).toMatchObject({ authorization: 'token' });
  });
  it('tells the user when current access no longer permits a saved source', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    await expect(
      getSourceTable(
        'token',
        { threadId: 't', messageId: 'm' },
        's',
        { offset: 0, filter: '', direction: 'asc' },
        new AbortController().signal,
      ),
    ).rejects.toThrow('current access');
  });
});
