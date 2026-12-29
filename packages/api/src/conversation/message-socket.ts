import { randomUUID } from 'node:crypto';
import { BlockList, isIP } from 'node:net';
import type { Server, IncomingMessage } from 'node:http';
import { HttpException, Logger } from '@nestjs/common';
import { WebSocket, WebSocketServer } from 'ws';
import { MESSAGE_SOCKET_PATH } from '@nudge/shared';
import type { MessageStreamEvent, StreamMessageRequest } from '@nudge/shared';
import type { TokenVerifier } from '../auth/token-verifier';
import type { EntityMiddleware } from '../common/entity.middleware';
import type { ConversationController } from './conversation.controller';
import { withAnswerStream } from '../common/answer-stream';
import { withProgress } from '../common/progress';
import { DEV_ENTITY_HEADER } from '@nudge/shared';
import { canonicalOrigin } from '../common/cors';

export interface MessageSocketServices {
  verifier: TokenVerifier;
  entities: EntityMiddleware;
  conversation: Pick<ConversationController, 'message'>;
  origins: string[];
}

export const MAX_SOCKETS = 100;
// counted before sign-in, so one caller holding them all cannot shut every rep out of typed questions
export const MAX_SOCKETS_PER_ADDRESS = 8;

const log = new Logger('message-socket');

// the same proxies main.ts trusts, so behind nginx and the container bridge a caller is the address the proxy saw
const TRUSTED = new BlockList();
TRUSTED.addSubnet('10.0.0.0', 8, 'ipv4');
TRUSTED.addSubnet('172.16.0.0', 12, 'ipv4');
TRUSTED.addSubnet('192.168.0.0', 16, 'ipv4');
TRUSTED.addSubnet('fc00::', 7, 'ipv6');

function trusted(address: string): boolean {
  const plain = address.replace(/^::ffff:/i, '');
  const family = isIP(plain);
  return family !== 0 && TRUSTED.check(plain, family === 6 ? 'ipv6' : 'ipv4');
}

export function callerAddress(req: IncomingMessage): string {
  const peer = req.socket.remoteAddress ?? 'unknown';
  if (!trusted(peer)) return peer;
  const header = req.headers['x-forwarded-for'];
  const hops = (Array.isArray(header) ? header.join(',') : (header ?? ''))
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i--) if (!trusted(hops[i])) return hops[i];
  return hops[0] ?? peer;
}

export function socketOriginAllowed(req: IncomingMessage, allowed: string[]): boolean {
  const origin = req.headers.origin;
  if (!origin) return false;
  const canonical = canonicalOrigin(origin);
  if (!canonical) return false;
  if (allowed.includes(canonical)) return true;
  const url = new URL(canonical);
  return (url.protocol === 'http:' || url.protocol === 'https:') && url.host === req.headers.host;
}

function validMessage(value: unknown): value is StreamMessageRequest {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<StreamMessageRequest>;
  const r = v.request;
  return (
    v.type === 'message' &&
    typeof v.token === 'string' &&
    v.token.length <= 8192 &&
    Boolean(
      r &&
      typeof r.sessionId === 'string' &&
      r.sessionId.length > 0 &&
      r.sessionId.length <= 128 &&
      typeof r.text === 'string' &&
      r.text.trim().length > 0 &&
      r.text.length <= 20_000 &&
      (r.editMessageId === undefined ||
        (typeof r.editMessageId === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(r.editMessageId))) &&
      (r.threadId === undefined || (typeof r.threadId === 'string' && r.threadId.length <= 128)) &&
      (r.requestId === undefined || (typeof r.requestId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(r.requestId))),
    ) &&
    (v.devEntity === undefined || (Number.isInteger(v.devEntity) && v.devEntity > 0))
  );
}

// a refusal the controller meant for the rep is passed on, and anything else is logged as the http filter would, since the rep only sees a generic line
function failureMessage(e: unknown): string {
  if (e instanceof HttpException && e.getStatus() < 500) return e.message;
  log.error(`a typed question over the socket failed: ${(e as Error)?.message ?? String(e)}`, (e as Error)?.stack);
  return 'The answer could not be completed. Please try again.';
}

// one question per connection, and the token travels in the first frame so it never lands in a url or an access log
export function attachMessageSocket(server: Server, services: MessageSocketServices): () => void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, perMessageDeflate: false });
  const open = new Map<string, number>();
  const upgrade = (req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer): void => {
    if (req.url?.split('?')[0] !== MESSAGE_SOCKET_PATH) {
      socket.destroy();
      return;
    }
    const caller = callerAddress(req);
    const held = open.get(caller) ?? 0;
    if (!socketOriginAllowed(req, services.origins) || wss.clients.size >= MAX_SOCKETS || held >= MAX_SOCKETS_PER_ADDRESS) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    open.set(caller, held + 1);
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.once('close', () => {
        const left = (open.get(caller) ?? 1) - 1;
        if (left > 0) open.set(caller, left);
        else open.delete(caller);
      });
      wss.emit('connection', ws);
    });
  };
  server.on('upgrade', upgrade);
  wss.on('connection', (ws) => {
    let received = false;
    let alive = true;
    const send = (event: MessageStreamEvent): void => {
      if (ws.readyState !== WebSocket.OPEN) return;
      if (ws.bufferedAmount > 1024 * 1024) {
        ws.close(1008, 'Client is not keeping up');
        return;
      }
      ws.send(JSON.stringify(event));
    };
    const fail = (message: string, expired = false): void => {
      send({ type: 'error', message, ...(expired ? { expired: true as const } : {}) });
      ws.close(1008);
    };
    const authTimeout = setTimeout(() => ws.close(1008, 'Sign-in timed out'), 10_000);
    // a browser that vanishes mid-question leaves a connection nothing would otherwise close
    const heartbeat = setInterval(() => {
      if (!alive) {
        ws.terminate();
        return;
      }
      alive = false;
      ws.ping();
    }, 30_000);
    const lifetime = setTimeout(() => {
      send({ type: 'error', message: 'This answer took too long. Please try again.' });
      ws.close(1011);
    }, 5 * 60_000);
    ws.on('pong', () => {
      alive = true;
    });
    // the close handler below does the clearing up
    ws.on('error', () => undefined);
    ws.on('close', () => {
      clearTimeout(authTimeout);
      clearTimeout(lifetime);
      clearInterval(heartbeat);
    });
    ws.on('message', (raw, binary) => {
      if (received) {
        fail('Only one question is allowed per connection.');
        return;
      }
      received = true;
      const receivedAt = Date.now();
      clearTimeout(authTimeout);
      let payload: unknown;
      try {
        payload = JSON.parse(raw.toString());
      } catch {
        fail('Invalid question.');
        return;
      }
      if (binary || !validMessage(payload)) {
        fail('Invalid question.');
        return;
      }
      const body = payload;
      const headers: Record<string, string> = { authorization: body.token };
      if (body.devEntity !== undefined) headers[DEV_ENTITY_HEADER] = String(body.devEntity);
      // the same entity choice and token check as http, revoked sessions and territory refresh included
      services.entities.use({ headers }, null, () => {
        void (async () => {
          const scope = await services.verifier.verify(body.token);
          if (!scope) {
            fail('Your session has expired. Please sign in again.', true);
            return;
          }
          if (ws.readyState !== WebSocket.OPEN) return;
          send({ type: 'progress', said: 'Understanding your question' });
          const response = await withProgress(
            (said) => send({ type: 'progress', said }),
            () =>
              withAnswerStream(
                (text) => send({ type: 'text', text }),
                () => services.conversation.message(scope, randomUUID(), body.request, receivedAt),
              ),
          );
          const text = response.answer?.written ?? response.clarificationQuestion ?? '';
          send({ type: 'text', text });
          send({ type: 'complete', response });
          ws.close(1000);
        })().catch((e: unknown) => fail(failureMessage(e)));
      });
    });
  });
  const close = (): void => {
    server.off('upgrade', upgrade);
    for (const ws of wss.clients) ws.terminate();
    wss.close();
  };
  server.once('close', close);
  return close;
}
