import { describe, it, expect } from 'vitest';
import type { StageSpan } from '@nudge/shared';
import { TelemetryService } from '../src/common/telemetry.service';
import type { TraceEvent } from '../src/common/telemetry.service';
import type { LangSmithTracer } from '../src/common/langsmith.tracer';
import type { InteractionLogWriter } from '../src/common/interaction-log.writer';

function span(): StageSpan {
  return { correlationId: 'c1', stage: 'classify', durationMs: 10, status: 'ok', startedAt: 1000 };
}

function event(): TraceEvent {
  return {
    correlationId: 'c1',
    outcome: 'answered',
    spans: [span()],
    channel: 'text',
    question: 'brief me on Williams Collective',
    userId: 'u-priya',
    sessionId: 's1',
  };
}

function capture(tracer: LangSmithTracer): { service: TelemetryService; rows: TraceEvent[] } {
  const rows: TraceEvent[] = [];
  const writer: InteractionLogWriter = { record: (e) => void rows.push(e), lastCustomer: async () => null, madeBy: async () => null };
  return { service: new TelemetryService(tracer, writer), rows };
}

describe('a logged row can be taken back to its trace', () => {
  it('stamps the run id the tracer opened onto the interaction row', () => {
    const tracer = { record: () => 'run-abc' } as unknown as LangSmithTracer;
    const { service, rows } = capture(tracer);

    service.record(event());

    // the row is the index and the trace is the detail, so without this the two cannot be joined
    expect(rows[0].traceId).toBe('run-abc');
  });

  it('leaves the trace id unset when tracing is off', () => {
    const tracer = { record: () => null } as unknown as LangSmithTracer;
    const { service, rows } = capture(tracer);

    service.record(event());

    expect(rows[0].traceId ?? null).toBeNull();
  });

  it("does not mutate the caller's event", () => {
    const tracer = { record: () => 'run-abc' } as unknown as LangSmithTracer;
    const { service } = capture(tracer);
    const e = event();

    service.record(e);

    expect(e.traceId ?? null).toBeNull();
  });
});
