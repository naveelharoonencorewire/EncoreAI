import type { RealtimeTurnReport } from '@nudge/shared';
import { randomUUID } from 'node:crypto';
import type { TraceEvent } from './telemetry.service';
import type { VoiceExchange, VoiceTurnContext } from './trace-payload';

// long enough for the slowest lookup, since the response that called it reports long before the lookup finishes
export const EXCHANGE_IDLE_MS = 120_000;

// a ceiling on what is held, since a browser that never finishes an exchange would otherwise hold every one it started
export const EXCHANGES_HELD_MAX = 200;

const CLOCK_SKEW_MS = 2_000;

interface Held {
  key: string;
  exchange: VoiceExchange;
  rootId: string;
  timer: ReturnType<typeof setTimeout> | null;
  clockOffset?: number;
}

export class VoiceExchangeBuffer {
  private readonly held = new Map<string, Held>();
  private readonly published = new Map<string, Held>();

  constructor(
    private readonly flushTo: (exchange: VoiceExchange, rootId: string) => void,
    private readonly idleMs = EXCHANGE_IDLE_MS,
    private readonly maxHeld = EXCHANGES_HELD_MAX,
    private readonly now: () => number = Date.now,
  ) {}

  addTurn(turn: RealtimeTurnReport, ctx: VoiceTurnContext): string {
    const h = this.entry(turn.exchangeId!, turn.sessionId, ctx);
    if (h.exchange.turns.some((previous) => previous.turnId === turn.turnId)) return h.rootId;
    h.exchange.ctx = ctx;
    // One offset preserves response order when a retry arrives much later than the other reports.
    h.clockOffset ??= onThisClock(turn, this.now()).endedAt - turn.endedAt;
    h.exchange.turns.push(onThisClock(turn, turn.endedAt + h.clockOffset));
    this.settle(h);
    return h.rootId;
  }

  addLookup(event: TraceEvent): string {
    const h = this.entry(event.exchangeId!, event.sessionId, { userId: event.userId, entityId: event.entityId ?? null });
    const previous = h.exchange.lookups.findIndex((lookup) => lookup.correlationId === event.correlationId);
    if (previous >= 0) {
      const before = h.exchange.lookups[previous];
      if (before.billingPending === event.billingPending && (before.llmCalls?.length ?? 0) === (event.llmCalls?.length ?? 0))
        return h.rootId;
      h.exchange.lookups[previous] = event;
    } else h.exchange.lookups.push(event);
    this.settle(h);
    return h.rootId;
  }

  flushAll(): void {
    for (const id of [...this.held.keys()]) this.flush(id);
  }

  flushSession(sessionId: string, ctx: VoiceTurnContext): void {
    for (const [key, h] of this.held) {
      if (h.exchange.sessionId === sessionId && key === JSON.stringify([ctx.userId, ctx.entityId, sessionId, h.exchange.exchangeId]))
        this.flush(key);
    }
  }

  get size(): number {
    return this.held.size;
  }

  private entry(exchangeId: string, sessionId: string, ctx: Pick<VoiceTurnContext, 'userId' | 'entityId'>): Held {
    const key = JSON.stringify([ctx.userId, ctx.entityId, sessionId, exchangeId]);
    const found = this.held.get(key) ?? this.published.get(key);
    if (found) return found;
    if (this.held.size >= this.maxHeld) this.flush(this.held.keys().next().value!);
    const h: Held = { key, exchange: { exchangeId, sessionId, ctx: null, turns: [], lookups: [] }, rootId: randomUUID(), timer: null };
    this.held.set(key, h);
    return h;
  }

  private settle(h: Held): void {
    if (this.published.has(h.key)) {
      this.publish(h);
      return;
    }
    if (complete(h.exchange)) {
      this.flush(h.key);
      return;
    }
    if (h.timer) clearTimeout(h.timer);
    h.timer = setTimeout(() => this.flush(h.key), this.idleMs);
    h.timer.unref?.();
  }

  private flush(exchangeId: string): void {
    const h = this.held.get(exchangeId);
    if (!h) return;
    this.held.delete(exchangeId);
    if (h.timer) clearTimeout(h.timer);
    this.publish(h);
  }

  private publish(h: Held): void {
    this.published.delete(h.key);
    this.published.set(h.key, h);
    // shortcut: retain the last 200 published exchanges for late usage; persist them if recovery must survive restarts.
    if (this.published.size > this.maxHeld) this.published.delete(this.published.keys().next().value!);
    this.flushTo({ ...h.exchange, turns: [...h.exchange.turns], lookups: [...h.exchange.lookups] }, h.rootId);
  }
}

// done once a response has spoken with no tool call of its own, every call made has its lookup, and every lookup was made by a reported response
export function complete(x: VoiceExchange): boolean {
  if (x.lookups.some((lookup) => lookup.billingPending)) return false;
  const lastTurn = [...x.turns]
    .filter((t) => t.purpose !== 'heads_up')
    .sort((a, b) => a.startedAt - b.startedAt)
    .at(-1);
  if (!lastTurn || lastTurn.toolCalls.length > 0) return false;
  if (x.turns.some((t) => !t.usage)) return false;
  const called = new Set(x.turns.flatMap((t) => t.toolCalls.map((c) => c.callId)));
  const looked = new Set(x.lookups.map((l) => l.callId ?? ''));
  return [...called].every((c) => looked.has(c)) && [...looked].every((c) => called.has(c));
}

// a turn is timed on the browser's clock and a lookup on this one, and a clock far out would put the answer before the question
export function onThisClock(turn: RealtimeTurnReport, receivedAt: number): RealtimeTurnReport {
  const skew = receivedAt - turn.endedAt;
  if (Math.abs(skew) <= CLOCK_SKEW_MS) return turn;
  return { ...turn, startedAt: turn.startedAt + skew, endedAt: turn.endedAt + skew };
}
