import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  LiveSessionResponse,
  LiveUsageReport,
  RealtimeSessionRequest,
  RealtimeSessionResponse,
  RealtimeTurnReport,
  RealtimeUsageManifest,
  StageSpan,
} from '@nudge/shared';
import { turnWasSilent } from '@nudge/shared';
import { LangSmithTracer } from './langsmith.tracer';
import type { VoiceTurnContext } from './trace-payload';
import { INTERACTION_LOG_WRITER } from './interaction-log.writer';
import type { InteractionLogWriter } from './interaction-log.writer';
import type { LlmCall } from './llm-call-log';
import { elapsed, turnMs } from './interaction-log';

// a trace carrying only ids and timings shows the shape of a question but never what was asked or answered
export interface TraceEvent {
  billingPending?: boolean;
  backgroundUsage?: boolean;
  liveSessionId?: string;
  correlationId: string;
  outcome: string;
  spans: StageSpan[];
  channel: 'text' | 'voice';
  question: string;
  userId: string;
  sessionId: string;
  intent?: string;
  tool?: string | null;
  customerName?: string | null;
  spoken?: string | null;
  written?: string | null;
  asOf?: string | null;
  llmCalls?: LlmCall[];
  custId?: number | null;
  threadId?: string | null;
  messageId?: string | null;
  entityId?: string | null;
  accounts?: number | null;
  assigned?: number | null;
  figures?: number | null;
  turnId?: string | null;
  spokenCall?: string | null;
  exchangeId?: string | null;
  callId?: string | null;
  traceId?: string | null;
  receivedAt?: number | null;
  endedAt?: number | null;
}

@Injectable()
export class TelemetryService {
  private readonly logger = new Logger('pipeline');
  private readonly reportedTurns = new Map<string, string | null>();

  constructor(
    private readonly langsmith: LangSmithTracer,
    @Inject(INTERACTION_LOG_WRITER) private readonly interactions: InteractionLogWriter,
  ) {}

  startLiveSession(session: LiveSessionResponse, ctx: VoiceTurnContext, conversation: RealtimeSessionRequest): void {
    this.langsmith.startLiveSession(session, ctx, conversation);
  }

  recordBackgroundUsage(event: TraceEvent, calls: LlmCall[]): void {
    this.langsmith.record({
      ...event,
      spans: event.liveSessionId ? [] : event.spans,
      llmCalls: event.liveSessionId ? calls : [...(event.llmCalls ?? []), ...calls],
      billingPending: false,
      backgroundUsage: true,
    });
  }

  startRealtimeSession(session: RealtimeSessionResponse, ctx: VoiceTurnContext, conversation: RealtimeSessionRequest): void {
    this.langsmith.startRealtimeSession(session, ctx, conversation);
  }

  async endRealtimeSession(id: string, ctx: VoiceTurnContext, manifest?: RealtimeUsageManifest): Promise<void> {
    this.langsmith.endRealtimeSession(id, ctx, manifest);
    await this.langsmith.waitForRealtimeUsage(id, ctx);
  }

  recordLiveUsage(report: LiveUsageReport, ctx: VoiceTurnContext): string | null {
    return this.langsmith.recordLiveUsage(report, ctx);
  }

  async withLiveWork<T>(sessionId: string, ctx: VoiceTurnContext, requestId: string, work: () => Promise<T>): Promise<T> {
    this.langsmith.beginLiveWork(sessionId, ctx, requestId);
    try {
      return await work();
    } finally {
      this.langsmith.endLiveWork(sessionId, ctx, requestId);
    }
  }

  waitForLiveUsage(sessionId: string, ctx: VoiceTurnContext): Promise<void> {
    return this.langsmith.waitForLiveUsage(sessionId, ctx);
  }

  endLiveSession(sessionId: string, ctx: VoiceTurnContext, reason: string): void {
    this.langsmith.endLiveSession(sessionId, ctx, reason);
  }

  record(received: TraceEvent): void {
    const event = received.receivedAt ? { ...received, endedAt: received.endedAt ?? Date.now() } : received;
    // the spans leave out the work between stages and the thread writes, so the total is the request's own clock and the spanned part is logged beside it
    const totalMs = turnMs(event);
    const spannedMs = elapsed(event.spans);
    const stages = event.spans.map((s) => `${s.stage}=${s.durationMs}ms(${s.status})`).join(' ');
    // the local log line stays figure-free on purpose: it is an operational log, and the transcript is kept apart from it
    this.logger.log(
      JSON.stringify({
        correlationId: event.correlationId,
        outcome: event.outcome,
        channel: event.channel,
        user: event.userId,
        intent: event.intent,
        tool: event.tool,
        totalMs,
        spannedMs,
        llmCalls: event.llmCalls?.length ?? 0,
        stages,
      }),
    );
    // a no-op unless the tracer is configured, and it never throws or blocks
    const traceId = this.langsmith.record(event);
    // fire and forget as well, a rep must never lose an answer because the audit trail is unavailable
    this.interactions.record(traceId ? { ...event, traceId } : event);
  }

  // a spoken turn as the browser saw it, which is where the realtime model's own cost lives and nowhere else
  recordVoiceTurn(turn: RealtimeTurnReport, ctx: VoiceTurnContext, row: TraceEvent | null = null): string | null {
    const key = JSON.stringify([ctx.userId, ctx.entityId, turn.sessionId, turn.turnId]);
    if (this.reportedTurns.has(key)) return this.reportedTurns.get(key)!;
    const tpm = turn.rateLimits.find((l) => l.name.toLowerCase().includes('token'));
    this.logger.log(
      JSON.stringify({
        turnId: turn.turnId,
        channel: 'voice',
        user: ctx.userId,
        status: turn.status,
        silent: turnWasSilent(turn),
        tookMs: turn.endedAt - turn.startedAt,
        totalTokens: turn.usage?.totalTokens ?? 0,
        cachedInputTokens: turn.usage?.cachedInputTokens ?? 0,
        tpmRemaining: tpm?.remaining ?? null,
        toolCalls: turn.toolCalls.length,
      }),
    );
    const traceId = this.langsmith.recordVoiceTurn(turn, ctx);
    // shortcut: deduplicate the last 1000 immutable turn reports in this process; persist receipts for restart-safe delivery.
    if (this.reportedTurns.size >= 1000) this.reportedTurns.delete(this.reportedTurns.keys().next().value!);
    this.reportedTurns.set(key, traceId);
    // the turn's own trace already holds it, so the row goes to the log alone and LangSmith gets no second run
    if (row) this.interactions.record(traceId ? { ...row, traceId } : row);
    return traceId;
  }
}
