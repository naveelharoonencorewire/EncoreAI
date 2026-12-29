import { createHash, randomUUID } from 'node:crypto';
import { ConflictException, BadRequestException } from '@nestjs/common';
import type { MessageRequest, MessageResponse } from '@nudge/shared';
import type { ThreadOwner } from './thread.repository';
import { completeDraft } from '../common/answer-stream';

export interface TypedTurn {
  controller: AbortController;
  shown?: string;
  promise: Promise<MessageResponse>;
  stopSaved?: (shown: string) => Promise<MessageResponse>;
  saved?: boolean;
  threadId?: string;
  done: boolean;
  expires: number;
  fingerprint: string;
  // the last draft sent to the browser, and the finished answer once the pipeline has one
  streamed?: string;
  written?: string;
  answered?: boolean;
  stopping?: Promise<MessageResponse>;
}

function namedId(name: string): string {
  const bytes = createHash('sha1').update(name).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// derived from the request, so a stop or a resend that outlives the turn in memory finds the question already saved
export function turnIds(owner: ThreadOwner, requestId: string | undefined): { user: string; answer: string } {
  if (!requestId) return { user: randomUUID(), answer: randomUUID() };
  const name = JSON.stringify(['typed-turn', owner.tenantId, owner.userId, requestId]);
  return { user: namedId(`${name}|user`), answer: namedId(`${name}|answer`) };
}

// the browser only reports what it showed, so a stopped answer keeps no more of it than the server sent
export function servedPrefix(shown: string, served: readonly (string | undefined)[]): string {
  let from = '';
  let same = 0;
  for (const text of served) {
    if (text === undefined) continue;
    let shared = 0;
    while (shared < shown.length && shown[shared] === text[shared]) shared++;
    if (shared === text.length) return text;
    if (shared > same) [from, same] = [text, shared];
  }
  // a stop between words keeps the finished sentences only, so a figure is never saved without the rest of its sentence
  return completeDraft(from.slice(0, same + 1)).trimEnd();
}

// a turn is held five minutes after it ends, and no rep asks a hundred questions in that time
export const MAX_TURNS_PER_REP = 100;

// the request id also matches a stop that reaches the server before the question does
export class TypedTurns {
  private readonly turns = new Map<string, TypedTurn>();
  private readonly active = new Map<string, TypedTurn>();

  constructor() {
    setInterval(() => this.sweep(), 60_000).unref();
  }

  private sweep(): void {
    for (const [id, t] of this.turns) if (t.done && t.expires < Date.now()) this.turns.delete(id);
  }

  private keys(owner: ThreadOwner, body: MessageRequest): string[] {
    const ownerKey = JSON.stringify([owner.tenantId, owner.userId]);
    return [`${ownerKey}|session:${body.sessionId}`, ...(body.threadId ? [`${ownerKey}|thread:${body.threadId}`] : [])];
  }

  // one rep's turns are held apart from everyone else's, so a burst of stops from one signed-in user blocks only that user
  private heldFor(owner: ThreadOwner): number {
    const prefix = `${JSON.stringify([owner.tenantId, owner.userId])}|`;
    let held = 0;
    for (const id of this.turns.keys()) if (id.startsWith(prefix)) held++;
    return held;
  }

  start(owner: ThreadOwner, body: MessageRequest, run: (turn: TypedTurn) => Promise<MessageResponse>, shown?: string): TypedTurn {
    if (
      !body ||
      typeof body.sessionId !== 'string' ||
      !body.sessionId ||
      body.sessionId.length > 128 ||
      typeof body.text !== 'string' ||
      !body.text.trim() ||
      body.text.length > 20_000 ||
      (body.threadId !== undefined && (typeof body.threadId !== 'string' || body.threadId.length > 128)) ||
      (body.requestId !== undefined && !/^[A-Za-z0-9-]{8,64}$/.test(body.requestId)) ||
      (body.editMessageId !== undefined && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(body.editMessageId))
    )
      throw new BadRequestException('Invalid question.');
    const keys = this.keys(owner, body);
    const key = `${keys[0]}|${body.requestId ?? randomUUID()}`;
    const fingerprint = JSON.stringify([
      body.text,
      body.threadId,
      body.editMessageId,
      body.accountMentions,
      body.accountInView,
      body.timeZone,
    ]);
    const existing = this.turns.get(key);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new ConflictException('This question was already sent.');
      return existing;
    }
    this.sweep();
    if (this.heldFor(owner) >= MAX_TURNS_PER_REP) throw new ConflictException('Too many recent requests. Please try again shortly.');
    const ahead = [...new Set(keys.map((k) => this.active.get(k)).filter((t): t is TypedTurn => t !== undefined))];
    // a browser that lost its answer to a dropped connection can ask again, which stops the old answer where it had got to
    for (const held of ahead) {
      if (held.answered || held.shown !== undefined) continue;
      held.shown = held.streamed ?? '';
      held.controller.abort();
    }
    const turn: TypedTurn = {
      controller: new AbortController(),
      shown,
      done: false,
      expires: Date.now() + 300_000,
      fingerprint,
      promise: undefined!,
    };
    if (shown !== undefined) turn.controller.abort();
    keys.forEach((k) => this.active.set(k, turn));
    turn.promise = Promise.all(ahead.map((held) => held.promise.catch(() => undefined)))
      .then(() => {
        // one session is one conversation, so a question asked again before its thread came back lands in the stopped one's thread
        if (!body.threadId) turn.threadId ??= ahead.find((held) => held.threadId)?.threadId;
        return run(turn);
      })
      .finally(() => {
        turn.done = true;
        turn.expires = Date.now() + 300_000;
        this.release(keys, turn);
      });
    this.turns.set(key, turn);
    return turn;
  }

  private release(keys: readonly string[], turn: TypedTurn): void {
    for (const k of keys) if (this.active.get(k) === turn) this.active.delete(k);
  }

  async stop(
    owner: ThreadOwner,
    body: MessageRequest,
    shown: string,
    run: (turn: TypedTurn) => Promise<MessageResponse>,
  ): Promise<MessageResponse> {
    if (!body.requestId || typeof shown !== 'string' || shown.length > 200_000) throw new BadRequestException('Invalid stop request.');
    const turn = this.start(owner, body, run, shown);
    turn.shown = shown;
    turn.controller.abort();
    const response = await turn.promise.catch(() => null);
    if (response?.outcome === 'stopped') return response;
    // a second stop for the same turn waits on the save the first one started
    if (turn.stopping) return turn.stopping;
    // a checked answer can be saved just before the stop, while the browser is still revealing it
    const keys = this.keys(owner, body);
    if (keys.some((k) => this.active.has(k))) throw new ConflictException('A newer answer is already running.');
    keys.forEach((k) => this.active.set(k, turn));
    turn.done = false;
    try {
      // a failed save is retried as a stopped turn without running the answer again
      turn.promise = turn.stopping = turn.saved ? turn.stopSaved!(shown) : run(turn);
      const stopped = await turn.promise;
      turn.promise = Promise.resolve(stopped);
      return stopped;
    } finally {
      turn.stopping = undefined;
      turn.done = true;
      turn.expires = Date.now() + 300_000;
      this.release(keys, turn);
    }
  }
}
