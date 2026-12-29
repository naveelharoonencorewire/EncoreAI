import { describe, expect, it, vi } from 'vitest';
import type { RealtimeTurnReport } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { buildInteractionRow } from '../src/common/interaction-log';
import type { InteractionLogWriter } from '../src/common/interaction-log.writer';
import type { LangSmithTracer } from '../src/common/langsmith.tracer';
import { TelemetryService } from '../src/common/telemetry.service';
import type { TraceEvent } from '../src/common/telemetry.service';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { spokenTurnEvent } from '../src/realtime/realtime.controller';
import { spokenApp } from './support/spoken-app';

const scope = scopeFromToken('dana');

function report(sessionId: string, over: Partial<RealtimeTurnReport> = {}): RealtimeTurnReport {
  return {
    turnId: 't1',
    sessionId,
    model: 'gpt-realtime',
    startedAt: 1_000,
    endedAt: 3_500,
    status: 'completed',
    failure: null,
    heard: 'Good morning, Nudge.',
    said: 'Morning. Which account do you want to start with?',
    toolCalls: [],
    usage: null,
    firstTextMs: null,
    firstAudioMs: null,
    textDeltas: 4,
    audioDeltas: 9,
    rateLimits: [],
    ...over,
  };
}

// a spoken row is one thing the rep said, so a turn the voice model answered without a lookup is counted too
describe('a spoken turn with no lookup', () => {
  it('is logged once, in the thread its lines were saved to, with the time the turn took', async () => {
    const a = spokenApp(new InMemoryThreadRepository(), scope);
    const turned = vi.fn((_turn: RealtimeTurnReport, _ctx: unknown, _row?: TraceEvent | null) => null);
    (a.telemetry as unknown as { recordVoiceTurn: typeof turned }).recordVoiceTurn = turned;
    const session = await a.voice.session(scope, { conversationId: 'chat' });
    const { threadId } = await a.line(session.sessionId, 'user', 'Good morning, Nudge.');
    a.voice.recordTurn(scope, report(session.sessionId), 'turn-1');

    const row = turned.mock.calls[0][2];
    expect(row).toBeTruthy();
    const logged = buildInteractionRow(row as TraceEvent, scope.tenantId);
    expect(logged).toMatchObject({
      correlationId: 'turn-1',
      userId: scope.userId,
      channel: 'voice',
      question: 'Good morning, Nudge.',
      tool: null,
      outcome: 'no_tool',
      threadId,
      totalMs: 2_500,
      errorMessage: null,
    });
  });

  it('is logged as an error with the reason when the turn failed', () => {
    const row = spokenTurnEvent(scope, report('S1', { status: 'failed', failure: 'rate_limit_exceeded' }), 'turn-2', null);
    const logged = buildInteractionRow(row as TraceEvent, scope.tenantId);
    expect(logged.outcome).toBe('error');
    expect(logged.errorMessage).toContain('rate_limit_exceeded');
  });

  it('is not logged again when the turn made a lookup, which has its own row', () => {
    expect(spokenTurnEvent(scope, report('S1', { toolCalls: [{ callId: 'c1', name: 'AskNudge' }] }), 'turn-3', null)).toBeNull();
  });

  it('is not logged when nothing was heard, since there is no question to count', () => {
    expect(spokenTurnEvent(scope, report('S1', { heard: null }), 'turn-4', null)).toBeNull();
    expect(spokenTurnEvent(scope, report('S1', { heard: '   ' }), 'turn-5', null)).toBeNull();
  });
});

describe('the telemetry for a spoken turn', () => {
  const ctx = { userId: scope.userId, entityId: scope.tenantId, accounts: 3 };

  it('writes the row with the id of the trace the turn opened, and opens only that one', () => {
    const recordVoiceTurn = vi.fn(() => 'trace-9');
    const record = vi.fn(() => 'other');
    const tracer = { recordVoiceTurn, record } as unknown as LangSmithTracer;
    const rows: TraceEvent[] = [];
    const log = { record: (e: TraceEvent) => void rows.push(e) } as unknown as InteractionLogWriter;
    const telemetry = new TelemetryService(tracer, log);
    const row = spokenTurnEvent(scope, report('S1'), 'turn-6', null);

    expect(telemetry.recordVoiceTurn(report('S1'), ctx, row)).toBe('trace-9');
    expect(telemetry.recordVoiceTurn(report('S1'), ctx, row)).toBe('trace-9');
    expect(rows.map((r) => [r.correlationId, r.outcome, r.traceId])).toEqual([['turn-6', 'no_tool', 'trace-9']]);
    expect(recordVoiceTurn).toHaveBeenCalledTimes(1);
    expect(record).not.toHaveBeenCalled();
    telemetry.recordVoiceTurn(report('S2'), ctx);
    telemetry.recordVoiceTurn(report('S1'), { ...ctx, entityId: 'another-entity' });
    telemetry.recordVoiceTurn(report('S1'), { ...ctx, userId: 'another-user' });
    expect(recordVoiceTurn).toHaveBeenCalledTimes(4);
  });

  it('writes no row for a turn that has none', () => {
    const tracer = { recordVoiceTurn: () => null, record: vi.fn() } as unknown as LangSmithTracer;
    const rows: TraceEvent[] = [];
    const telemetry = new TelemetryService(tracer, { record: (e: TraceEvent) => void rows.push(e) } as unknown as InteractionLogWriter);
    telemetry.recordVoiceTurn(report('S1'), ctx);
    expect(rows).toEqual([]);
  });
});
