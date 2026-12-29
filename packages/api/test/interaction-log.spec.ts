import { describe, expect, it } from 'vitest';
import type { StageSpan } from '@nudge/shared';
import { buildInteractionRow, elapsed, firstError, MAX_QUESTION } from '../src/common/interaction-log';
import type { TraceEvent } from '../src/common/telemetry.service';
import { buildTrace } from '../src/common/trace-payload';
import { CorrelationMiddleware } from '../src/common/correlation.middleware';

function span(partial: Partial<StageSpan> & { stage: StageSpan['stage'] }): StageSpan {
  return {
    correlationId: 'c1',
    durationMs: 10,
    status: 'ok',
    ...partial,
  } as StageSpan;
}

function event(partial: Partial<TraceEvent> = {}): TraceEvent {
  return {
    correlationId: 'c1',
    outcome: 'answered',
    spans: [],
    channel: 'text',
    question: 'How many orders has Williams Collective placed?',
    userId: 'u-marcus',
    sessionId: 's1',
    ...partial,
  };
}

describe('elapsed time', () => {
  it('uses the real clock when the spans carry a start', () => {
    // two stages with a gap between them, so the real elapsed time is 160ms
    const spans = [span({ stage: 'classify', startedAt: 100, durationMs: 50 }), span({ stage: 'tool', startedAt: 200, durationMs: 60 })];
    expect(elapsed(spans)).toBe(160);
  });

  it('does not hide the gap between stages by summing durations', () => {
    const spans = [span({ stage: 'classify', startedAt: 100, durationMs: 50 }), span({ stage: 'tool', startedAt: 200, durationMs: 60 })];
    // summing would say 110ms and make a slow question look fast, where the rep waited 160ms and that is what the table has to say
    const summed = spans.reduce((n, s) => n + s.durationMs, 0);
    expect(summed).toBe(110);
    expect(elapsed(spans)).toBeGreaterThan(summed);
  });

  it('falls back to summing when no span carries a start', () => {
    expect(elapsed([span({ stage: 'classify', durationMs: 40 }), span({ stage: 'tool', durationMs: 25 })])).toBe(65);
  });

  it('handles overlapping spans without going negative', () => {
    expect(
      elapsed([span({ stage: 'classify', startedAt: 100, durationMs: 100 }), span({ stage: 'tool', startedAt: 120, durationMs: 10 })]),
    ).toBe(100);
  });

  it('is zero for no spans', () => {
    expect(elapsed([])).toBe(0);
  });

  it('takes the request clock over the spans, so work before the first stage and after the last is counted', () => {
    const spans = [span({ stage: 'classify', startedAt: 100, durationMs: 50 }), span({ stage: 'tool', startedAt: 200, durationMs: 60 })];
    expect(buildInteractionRow(event({ spans, receivedAt: 40, endedAt: 400 }), '1004').totalMs).toBe(360);
    expect(buildInteractionRow(event({ spans }), '1004').totalMs).toBe(160);
  });

  it('stamps the arrival before the guard runs, which is where the clock starts', () => {
    const req: { headers: Record<string, string>; receivedAt?: number } = { headers: {} };
    let atNext: number | undefined;
    const before = Date.now();
    new CorrelationMiddleware().use(req, { setHeader: () => undefined }, () => (atNext = req.receivedAt));
    expect(atNext).toBeGreaterThanOrEqual(before);
  });

  it('spans the whole request in the trace, with the spanned part inside it', () => {
    const spans = [span({ stage: 'classify', startedAt: 100, durationMs: 50 }), span({ stage: 'tool', startedAt: 200, durationMs: 60 })];
    const run = buildTrace(event({ spans, receivedAt: 40, endedAt: 400 }), 'metadata');
    expect([run.startedAt, run.endedAt, run.outputs.totalMs]).toEqual([40, 400, 360]);
  });
});

describe('error capture', () => {
  it('records what failed, not just that something did', () => {
    const spans = [
      span({ stage: 'classify', status: 'ok' }),
      span({ stage: 'tool', status: 'error', detail: 'Failed to connect to db.internal:1433' }),
    ];
    expect(firstError(spans)).toBe('Failed to connect to db.internal:1433');
  });

  it('names the stage when a failure carries no detail', () => {
    expect(firstError([span({ stage: 'tool', status: 'error' })])).toBe('tool failed');
  });

  it('is null when nothing failed', () => {
    expect(firstError([span({ stage: 'tool', status: 'ok' })])).toBeNull();
  });

  it('does not treat a refusal or a clarification as an error', () => {
    // these are correct behaviour and no fault, and logging them as errors makes the failure rate meaningless
    expect(firstError([span({ stage: 'permission', status: 'refused' })])).toBeNull();
    expect(firstError([span({ stage: 'classify', status: 'clarify' })])).toBeNull();
  });
});

describe('row building', () => {
  it('records a question that was refused, not only ones that worked', () => {
    // a log that keeps successes only cannot answer what it is asked
    const row = buildInteractionRow(event({ outcome: 'refused', spans: [span({ stage: 'permission', status: 'refused' })] }), '1001');
    expect(row.outcome).toBe('refused');
    expect(row.correlationId).toBe('c1');
  });

  it('carries the account so a row can be traced to a customer', () => {
    const row = buildInteractionRow(event({ custId: 1, customerName: 'Williams Collective' }), '1001');
    expect(row.custId).toBe(1);
    expect(row.customerName).toBe('Williams Collective');
  });

  it('leaves the account null when resolution never got that far', () => {
    const row = buildInteractionRow(event({ outcome: 'clarify' }), '1001');
    expect(row.custId).toBeNull();
    expect(row.customerName).toBeNull();
  });

  it('stamps the tenant from the pool rather than trusting the caller', () => {
    expect(buildInteractionRow(event(), '1001').tenantId).toBe('1001');
  });

  it('stores spans as valid JSON', () => {
    const row = buildInteractionRow(event({ spans: [span({ stage: 'tool', detail: 'GetRevenueSummary focus=orders' })] }), '1001');
    const parsed = JSON.parse(row.spans as string) as Array<Record<string, unknown>>;
    expect(parsed).toHaveLength(1);
    expect(parsed[0].stage).toBe('tool');
    expect(parsed[0].detail).toBe('GetRevenueSummary focus=orders');
  });

  it('is null rather than an empty array when there are no spans', () => {
    expect(buildInteractionRow(event({ spans: [] }), '1001').spans).toBeNull();
  });

  it('keeps model cost and outcome but NOT the prompt text', () => {
    // prompts belong in the tracer, copying them here would double the size of the busiest table and leave a second place to keep in sync
    const row = buildInteractionRow(
      event({
        llmCalls: [
          {
            stage: 'classify',
            provider: 'openai',
            model: 'gpt-4o-mini',
            temperature: 0,
            system: 'SECRET SYSTEM PROMPT',
            user: 'SECRET USER PROMPT',
            completion: 'SECRET COMPLETION',
            promptTokens: 900,
            completionTokens: 40,
            totalTokens: 940,
            durationMs: 3874,
            startedAt: 1,
          },
        ],
      }),
      '1001',
    );
    const json = row.llmCalls as string;
    expect(json).not.toContain('SECRET');
    const parsed = JSON.parse(json) as Array<Record<string, unknown>>;
    expect(parsed[0]).toMatchObject({
      stage: 'classify',
      model: 'gpt-4o-mini',
      totalTokens: 940,
      durationMs: 3874,
    });
    expect(parsed[0]).not.toHaveProperty('system');
    expect(parsed[0]).not.toHaveProperty('user');
    expect(parsed[0]).not.toHaveProperty('completion');
  });

  it('keeps a model error, since that is the point of the row', () => {
    const row = buildInteractionRow(
      event({
        llmCalls: [
          {
            stage: 'answer_gen',
            provider: 'openai',
            model: 'gpt-4o',
            temperature: 0,
            system: '',
            user: '',
            completion: '',
            promptTokens: null,
            completionTokens: null,
            totalTokens: null,
            durationMs: 120,
            startedAt: 1,
            error: 'openai 503',
          },
        ],
      }),
      '1001',
    );
    expect(row.llmCalls as string).toContain('openai 503');
  });

  it('is null for llmCalls on the voice path, which makes none', () => {
    expect(buildInteractionRow(event({ channel: 'voice' }), '1001').llmCalls).toBeNull();
  });

  it('truncates an absurd question rather than refusing to log it', () => {
    const row = buildInteractionRow(event({ question: 'x'.repeat(MAX_QUESTION + 500) }), '1001');
    expect((row.question as string).length).toBe(MAX_QUESTION);
    expect(row.question as string).toMatch(/\.\.\.$/);
  });

  it('links to the thread so a row can be replayed in context', () => {
    const row = buildInteractionRow(event({ threadId: 't1' }), '1001');
    expect(row.threadId).toBe('t1');
  });
});
