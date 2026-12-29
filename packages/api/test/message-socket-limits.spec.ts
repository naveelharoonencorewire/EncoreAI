import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BadRequestException, Logger } from '@nestjs/common';
import { WebSocket } from 'ws';
import type { MessageResponse, MessageStreamEvent } from '@nudge/shared';
import { MAX_SOCKETS_PER_ADDRESS, attachMessageSocket, callerAddress } from '../src/conversation/message-socket';
import type { MessageSocketServices } from '../src/conversation/message-socket';
import { scopeFromToken } from '../src/auth/permission';

// imported at run time, as the web code is outside the api's typecheck
const WEB_API = pathToFileURL(resolve(__dirname, '../../web/src/api.ts')).href;
type Send = (
  token: string,
  sessionId: string,
  threadId: string | undefined,
  text: string,
  requestId: string,
  callbacks: { onProgress: (s: string) => void; onText: (s: string) => void },
  signal: AbortSignal,
) => Promise<MessageResponse>;
const sendStreamMessage: Send = async (...args) => ((await import(WEB_API)) as { sendStreamMessage: Send }).sendStreamMessage(...args);

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0)) await clean();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function serve(message: () => Promise<MessageResponse>) {
  const server = createServer();
  const stop = attachMessageSocket(server, {
    origins: [],
    entities: { use: (_req: unknown, _res: unknown, next: () => void) => next() },
    verifier: { verify: () => scopeFromToken('priya') },
    conversation: { message },
  } as unknown as MessageSocketServices);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = `127.0.0.1:${(server.address() as { port: number }).port}`;
  cleanups.push(async () => {
    stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return host;
}

function opened(host: string): Promise<WebSocket | number> {
  return new Promise((resolve) => {
    const socket = new WebSocket(`ws://${host}/api/message/socket`, { origin: `http://${host}` });
    socket.on('open', () => resolve(socket));
    socket.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
  });
}

async function asked(host: string): Promise<MessageStreamEvent[]> {
  const socket = (await opened(host)) as WebSocket;
  const events: MessageStreamEvent[] = [];
  socket.on('message', (data) => events.push(JSON.parse(data.toString()) as MessageStreamEvent));
  const closed = once(socket, 'close');
  socket.send(JSON.stringify({ type: 'message', token: 't', request: { sessionId: 's', text: 'Brief me' } }));
  await closed;
  return events;
}

function request(peer: string, forwarded?: string): IncomingMessage {
  return { socket: { remoteAddress: peer }, headers: forwarded ? { 'x-forwarded-for': forwarded } : {} } as unknown as IncomingMessage;
}

describe('the message socket under load and failure', () => {
  it('stops one address holding every socket before it signs in, and frees its slots when they close', async () => {
    const host = await serve(async () => ({}) as MessageResponse);
    const held = await Promise.all(Array.from({ length: MAX_SOCKETS_PER_ADDRESS }, () => opened(host)));
    expect(held.every((s) => s instanceof WebSocket)).toBe(true);
    expect(await opened(host)).toBe(403);
    const first = held[0] as WebSocket;
    first.close();
    await once(first, 'close');
    await new Promise((r) => setTimeout(r, 50));
    const again = await opened(host);
    expect(again).toBeInstanceOf(WebSocket);
    for (const s of [...held.slice(1), again]) (s as WebSocket).terminate();
  });

  it('counts a caller behind the trusted proxy by the address the proxy saw, and ignores what an untrusted peer claims', () => {
    expect(callerAddress(request('172.17.0.1', '203.0.113.5'))).toBe('203.0.113.5');
    expect(callerAddress(request('::ffff:172.17.0.1', '9.9.9.9, 203.0.113.5'))).toBe('203.0.113.5');
    expect(callerAddress(request('203.0.113.9', '10.0.0.1'))).toBe('203.0.113.9');
    expect(callerAddress(request('127.0.0.1', '203.0.113.5'))).toBe('127.0.0.1');
  });

  it('logs a failed question and passes a refusal meant for the rep through', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const broken = await serve(async () => {
      throw new Error('the pool is gone');
    });
    expect((await asked(broken)).at(-1)).toEqual({ type: 'error', message: 'The answer could not be completed. Please try again.' });
    expect(logged.mock.calls.some((c) => String(c[0]).includes('the pool is gone'))).toBe(true);
    const refused = await serve(async () => {
      throw new BadRequestException('That question is too long.');
    });
    expect((await asked(refused)).at(-1)).toEqual({ type: 'error', message: 'That question is too long.' });
  });
});

class FakeSocket {
  static opens = false;
  static refused = false;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  sent: string[] = [];
  constructor() {
    if (FakeSocket.refused) throw new DOMException('blocked by the content security policy', 'SecurityError');
    setTimeout(() => {
      if (FakeSocket.opens) this.onopen?.();
      if (FakeSocket.opens) this.onclose?.();
      else this.onerror?.();
    }, 0);
  }
  send(text: string): void {
    this.sent.push(text);
  }
  close(): void {}
}

describe('a typed question where the socket cannot carry it', () => {
  const answer = { threadId: 't', outcome: 'answered', answer: null } as unknown as MessageResponse;

  function browser() {
    const fetch = vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 }));
    vi.stubGlobal('window', { location: { href: 'https://nudge.example/' }, setTimeout, matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }
  const callbacks = { onProgress: () => {}, onText: () => {} };

  it('is asked over post when the socket never opens', async () => {
    FakeSocket.opens = false;
    FakeSocket.refused = false;
    const fetch = browser();
    expect(
      await sendStreamMessage(
        'tok',
        's',
        undefined,
        'Where are my largest accounts',
        'req-12345678',
        callbacks,
        new AbortController().signal,
      ),
    ).toEqual(answer);
    expect(fetch).toHaveBeenCalledOnce();
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe('/api/message');
  });

  it('is asked over post when the browser refuses to create the socket at all', async () => {
    FakeSocket.refused = true;
    const fetch = browser();
    expect(
      await sendStreamMessage(
        'tok',
        's',
        undefined,
        'Where are my largest accounts',
        'req-12345678',
        callbacks,
        new AbortController().signal,
      ),
    ).toEqual(answer);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('is not asked twice when the socket dropped after the question went', async () => {
    FakeSocket.opens = true;
    FakeSocket.refused = false;
    const fetch = browser();
    await expect(
      sendStreamMessage('tok', 's', undefined, 'Where are my largest accounts', 'req-12345678', callbacks, new AbortController().signal),
    ).rejects.toThrow('Connection lost');
    expect(fetch).not.toHaveBeenCalled();
  });
});
