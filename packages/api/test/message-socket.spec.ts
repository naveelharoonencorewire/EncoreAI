import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebSocket } from 'ws';
import type { MessageResponse, MessageStreamEvent } from '@nudge/shared';
import { attachMessageSocket } from '../src/conversation/message-socket';
import type { MessageSocketServices } from '../src/conversation/message-socket';
import { withProgress, reportProgress } from '../src/common/progress';
import { reportDraft, withCheckedDraft } from '../src/common/answer-stream';
import { scopeFromToken } from '../src/auth/permission';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0)) await clean();
});

async function setup(origins: string[] = []) {
  const response: MessageResponse = {
    threadId: 't',
    outcome: 'answered',
    answer: { spoken: 'checked', written: 'checked', factualClaims: [], suggestedTalkingPoints: [] },
    clarificationQuestion: null,
    clarificationOptions: [],
    dataAsOf: null,
    spans: [],
    correlationId: 'c',
  };
  const message = vi.fn(async (_scope: import('@nudge/shared').PermissionScope) => {
    await withProgress(
      () => {},
      async () => {
        reportProgress('Searching published sources on Southwire');
        await withCheckedDraft(
          () => true,
          async () => {
            reportDraft('checked');
          },
        );
      },
    );
    return response;
  });
  const server = createServer();
  const stop = attachMessageSocket(server, {
    origins,
    entities: { use: (_req: unknown, _res: unknown, next: () => void) => next() },
    verifier: { verify: (token: string) => (token === 'valid' ? scopeFromToken('priya') : null) },
    conversation: { message },
  } as unknown as MessageSocketServices);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as { port: number };
  const host = `127.0.0.1:${address.port}`;
  cleanups.push(async () => {
    stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { host, message, response };
}

async function ask(host: string, token: string, extra = {}, origin = `http://${host}`) {
  const socket = new WebSocket(`ws://${host}/api/message/socket`, { origin });
  const events: MessageStreamEvent[] = [];
  socket.on('message', (data) => events.push(JSON.parse(data.toString()) as MessageStreamEvent));
  const closed = once(socket, 'close');
  await once(socket, 'open');
  socket.send(JSON.stringify({ type: 'message', token, request: { sessionId: 's', text: 'Brief me', ...extra } }));
  await closed;
  return events;
}

describe('authenticated message WebSocket', () => {
  it('pushes progress and checked text before one persisted final answer', async () => {
    const { host, message, response } = await setup();
    const events = await ask(host, 'valid');
    expect(events).toContainEqual({ type: 'progress', said: 'Searching published sources on Southwire' });
    expect(events).toContainEqual({ type: 'text', text: 'checked' });
    expect(events.at(-1)).toEqual({ type: 'complete', response });
    expect(message).toHaveBeenCalledOnce();
    expect(message.mock.calls[0]?.[0]).toMatchObject({ userId: scopeFromToken('priya').userId });
  });

  it('rejects invalid credentials and malformed questions before running the pipeline', async () => {
    const { host, message } = await setup();
    // the flag, not the wording, is what sends the rep to sign in
    expect((await ask(host, 'invalid'))[0]).toEqual({
      type: 'error',
      message: 'Your session has expired. Please sign in again.',
      expired: true,
    });
    expect((await ask(host, 'valid', { text: 42 }))[0].type).toBe('error');
    expect(message).not.toHaveBeenCalled();
  });

  it('refuses a cross-origin upgrade', async () => {
    const { host, message } = await setup();
    const socket = new WebSocket(`ws://${host}/api/message/socket`, { origin: 'https://untrusted.example' });
    const [error] = await once(socket, 'error');
    expect(error.message).toContain('403');
    expect(message).not.toHaveBeenCalled();
  });

  it.each(['capacitor://localhost', 'https://localhost'])(
    'streams authenticated answers to the explicitly approved app origin %s',
    async (origin) => {
      const { host, message, response } = await setup([origin]);
      const events = await ask(host, 'valid', {}, origin);
      expect(events.at(-1)).toEqual({ type: 'complete', response });
      expect(message).toHaveBeenCalledOnce();
    },
  );
});
