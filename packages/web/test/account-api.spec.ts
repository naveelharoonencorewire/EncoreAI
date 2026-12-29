// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { suggestAccounts, sendMessage, sendStreamMessage } from '../src/api';

import { streamMessage } from '../src/message-stream';
vi.mock('../src/api-url', () => ({ apiUrl: (path: string) => path }));
vi.mock('../src/message-stream', async (original) => ({
  ...(await original<typeof import('../src/message-stream')>()),
  streamMessage: vi.fn(),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('account selections on the API boundary', () => {
  it('leaves ordinary question payloads unchanged', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ outcome: 'answered' }) });
    vi.stubGlobal('fetch', fetchMock);
    await sendMessage('token', 'session', undefined, 'Hello', 'request');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      sessionId: 'session',
      text: 'Hello',
      requestId: 'request',
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  });
  it('transmits explicit selections alongside the original question', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ outcome: 'answered' }) });
    vi.stubGlobal('fetch', fetchMock);
    const mentions = [{ custId: 1, start: 6, end: 25 }];
    await sendMessage('token', 'session', undefined, 'Brief Williams Collective', 'request', undefined, mentions);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).accountMentions).toEqual(mentions);
  });
  it('encodes literal queries and retains authentication for suggestions', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ accounts: [] }) });
    vi.stubGlobal('fetch', fetchMock);
    await suggestAccounts('token', 'A & B', new AbortController().signal);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/accounts/suggest?q=A%20%26%20B');
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('token');
  });
  it('treats a server refusal as an error rather than an empty account list', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }));
    await expect(suggestAccounts('token', '', new AbortController().signal)).rejects.toThrow('Account suggestions unavailable');
  });
});

describe('account selections with the new message transport', () => {
  const mentions = [{ custId: 1, start: 6, end: 25 }];
  const text = 'Brief Williams Collective';
  it('includes the selected IDs in the streamed request', async () => {
    const signal = new AbortController().signal;
    const callbacks = { onProgress: vi.fn(), onText: vi.fn() };
    vi.mocked(streamMessage).mockResolvedValue({ threadId: 't' } as Awaited<ReturnType<typeof sendStreamMessage>>);
    await sendStreamMessage('token', 's', undefined, text, 'r', callbacks, signal, mentions);
    expect(streamMessage).toHaveBeenCalledWith(
      {
        type: 'message',
        token: 'token',
        request: {
          sessionId: 's',
          text,
          requestId: 'r',
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          accountMentions: mentions,
        },
      },
      callbacks,
      signal,
    );
  });
});
