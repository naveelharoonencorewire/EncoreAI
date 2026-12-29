import type { StageSpan } from '@nudge/shared';
import type { LlmCall } from './llm-call-log';
import type { TraceEvent } from './telemetry.service';

export interface InteractionRow {
  correlationId: string;
  tenantId: string;
  userId: string;
  threadId: string | null;
  messageId: string | null;
  channel: string;
  question: string | null;
  intent: string | null;
  tool: string | null;
  custId: number | null;
  customerName: string | null;
  outcome: string;
  totalMs: number;
  spans: string | null;
  llmCalls: string | null;
  traceId: string | null;
  asOf: string | null;
  errorMessage: string | null;
}

export const MAX_QUESTION = 4000;

export function buildInteractionRow(event: TraceEvent, tenantId: string): InteractionRow {
  return {
    correlationId: event.correlationId,
    tenantId,
    userId: event.userId,
    threadId: event.threadId ?? null,
    messageId: event.messageId ?? null,
    channel: event.channel,
    question: truncate(event.question, MAX_QUESTION),
    intent: event.intent ?? null,
    tool: event.tool ?? null,
    custId: event.custId ?? null,
    customerName: event.customerName ?? null,
    outcome: event.outcome,
    totalMs: turnMs(event),
    spans: event.spans.length > 0 ? JSON.stringify(event.spans.map(compactSpan)) : null,
    llmCalls: event.llmCalls?.length ? JSON.stringify(event.llmCalls.map(compactCall)) : null,
    traceId: event.traceId ?? null,
    asOf: event.asOf ?? null,
    errorMessage: firstError(event.spans),
  };
}

export function turnMs(event: Pick<TraceEvent, 'spans' | 'receivedAt' | 'endedAt'>): number {
  return event.receivedAt && event.endedAt ? event.endedAt - event.receivedAt : elapsed(event.spans);
}

// wall clock where the spans carry a start, summing durations hides the gaps and a slow question logs as fast
export function elapsed(spans: StageSpan[]): number {
  if (spans.length === 0) return 0;
  const timed = spans.filter((s) => typeof s.startedAt === 'number');
  if (timed.length === 0) return spans.reduce((sum, s) => sum + s.durationMs, 0);
  const start = Math.min(...timed.map((s) => s.startedAt as number));
  const end = Math.max(...timed.map((s) => (s.startedAt as number) + s.durationMs));
  return end - start;
}

export function firstError(spans: StageSpan[]): string | null {
  const failed = spans.find((s) => s.status === 'error');
  if (!failed) return null;
  return truncate(failed.detail ?? `${failed.stage} failed`, 2000);
}

function compactSpan(s: StageSpan): Record<string, unknown> {
  return {
    stage: s.stage,
    status: s.status,
    durationMs: s.durationMs,
    ...(s.startedAt !== undefined ? { startedAt: s.startedAt } : {}),
    ...(s.detail !== undefined ? { detail: truncate(s.detail, 1000) } : {}),
  };
}

// no prompts or completions, they belong in the tracer and copying them here would double the busiest table
function compactCall(c: LlmCall): Record<string, unknown> {
  return {
    stage: c.stage,
    provider: c.provider,
    model: c.model,
    promptTokens: c.promptTokens,
    completionTokens: c.completionTokens,
    totalTokens: c.totalTokens,
    durationMs: c.durationMs,
    ...(c.error !== undefined ? { error: truncate(c.error, 500) } : {}),
  };
}

function truncate(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null;
  return value.length <= max ? value : `${value.slice(0, max - 3)}...`;
}
