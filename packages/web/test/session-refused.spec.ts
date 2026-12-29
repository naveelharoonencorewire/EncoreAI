// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSuggestions, getThread, listAccounts, sendFeedback, sendMessage } from '../src/api';
import { createSession } from '../src/realtime/realtime-api';
import { streamMessage } from '../src/message-stream';
import { SESSION_REFUSED_EVENT } from '../src/session-expiry';

vi.mock('../src/api-url', () => ({ apiUrl: (path: string) => path, socketUrl: (path: string) => `ws://test${path}` }));

let refused: string[] = [];
const listen = (event: Event): void => {
  refused.push((event as CustomEvent<string>).detail);
};
beforeEach(() => {
  refused = [];
  window.addEventListener(SESSION_REFUSED_EVENT, listen);
});
afterEach(() => {
  window.removeEventListener(SESSION_REFUSED_EVENT, listen);
  vi.unstubAllGlobals();
});

const answering = (status: number) =>
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: status < 400, status, json: async () => ({}) }));

// every request carrying the token tells the app when the token is refused, so no panel shows an expired session as an error or as nothing
describe('a request refused for its token', () => {
  it.each([
    ['the account list', () => listAccounts('token')],
    ['the suggestions', () => getSuggestions('token')],
    ['a saved conversation', () => getThread('token', 'thread').catch(() => null)],
    ['feedback', () => sendFeedback('token', { messageId: 'm', rating: 'up' } as never)],
    ['a voice session', () => createSession('token').catch(() => null)],
  ])('reports %s refused with a 401', async (_name, call) => {
    answering(401);
    await call();
    expect(refused).toEqual(['token']);
  });

  it('says the session has expired when a typed question is refused', async () => {
    answering(401);
    await expect(sendMessage('token', 's', undefined, 'Brief me')).rejects.toThrow('Your session has expired. Please sign in again.');
    expect(refused).toEqual(['token']);
  });

  it('leaves the session alone on a 403, which refuses one account and not the token', async () => {
    answering(403);
    await expect(sendMessage('token', 's', undefined, 'Brief me')).rejects.toThrow('API 403');
    expect(refused).toEqual([]);
  });

  it.each([
    [true, ['token']],
    [false, []],
  ])('reports a socket refusal only when the frame marks the token expired (%s)', async (expired, want) => {
    class FakeSocket {
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      onclose: (() => void) | null = null;
      constructor() {
        setTimeout(() => this.onopen?.(), 0);
      }
      send(): void {
        const frame = { type: 'error', message: 'Your session has expired. Please sign in again.', ...(expired ? { expired: true } : {}) };
        setTimeout(() => this.onmessage?.({ data: JSON.stringify(frame) }), 0);
      }
      close(): void {}
    }
    vi.stubGlobal('WebSocket', FakeSocket);
    const asked = streamMessage(
      { type: 'message', token: 'token', request: { sessionId: 's', text: 'Brief me' } },
      { onProgress: () => {}, onText: () => {} },
      new AbortController().signal,
    );
    await expect(asked).rejects.toThrow('Your session has expired');
    expect(refused).toEqual(want);
  });
});
