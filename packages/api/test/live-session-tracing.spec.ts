import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from 'langsmith';
import { LangSmithTracer } from '../src/common/langsmith.tracer';
import { TelemetryService } from '../src/common/telemetry.service';
import { NoopInteractionLogWriter } from '../src/common/interaction-log.writer';
import type { TraceEvent } from '../src/common/telemetry.service';

const session = {
  sessionId: '11111111-1111-4111-8111-111111111111',
  providerSessionId: 'live_provider',
  model: 'gpt-live-1',
  voice: 'marin',
  sdp: 'not a trace input',
};
const ctx = { userId: 'rep-1', entityId: '1004', accounts: 5 };
const created: (Parameters<Client['createRun']>[0] & { tags?: string[] })[] = [];
const patched: { id: string; body: Parameters<Client['updateRun']>[1] }[] = [];

beforeEach(() => {
  vi.stubEnv('LANGSMITH_API_KEY', 'test');
  vi.stubEnv('LANGSMITH_TRACING', 'true');
  vi.stubEnv('LANGSMITH_TRACE_LEVEL', 'metadata');
  vi.stubEnv('NUDGE_LIVE_PRICE_PER_MINUTE', '0.05');
  created.length = 0;
  patched.length = 0;
  vi.spyOn(Client.prototype, 'createRun').mockImplementation(async (body) => {
    created.push(structuredClone(body));
  });
  vi.spyOn(Client.prototype, 'updateRun').mockImplementation(async (id, body) => {
    if (patched.some((p) => p.id === id))
      throw new Error('Failed to update run. Received status [409]: Run update payload already received');
    patched.push({ id, body: structuredClone(body) });
  });
});
const writtenRun = (id: string) => patched.filter((p) => p.id === id).at(-1)?.body ?? created.find((r) => r.id === id)!;
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function start() {
  const tracer = new LangSmithTracer();
  tracer.startLiveSession(session, ctx, { conversationId: 'conversation-1' });
  return tracer;
}

function event(): TraceEvent {
  return {
    liveSessionId: session.sessionId,
    correlationId: 'question-1',
    sessionId: 'conversation-1',
    threadId: 'thread-1',
    userId: ctx.userId,
    entityId: ctx.entityId,
    channel: 'text',
    question: 'private question',
    written: 'private answer',
    outcome: 'answered',
    spans: [{ stage: 'classify', correlationId: 'question-1', durationMs: 5, startedAt: Date.now(), status: 'ok' }],
    llmCalls: [
      {
        stage: 'classify',
        provider: 'openai',
        model: 'gpt-5.4-mini',
        system: 'private instructions',
        user: 'private question',
        completion: 'private answer',
        startedAt: Date.now(),
        durationMs: 5,
        promptTokens: 10,
        completionTokens: 5,
        totalTokens: 15,
        temperature: 0,
      },
    ],
  };
}

describe('GPT-Live session costs in LangSmith', () => {
  it('sends only the final session cost over HTTP instead of freezing the first cumulative report', async () => {
    vi.mocked(Client.prototype.updateRun).mockRestore();
    const writes: { url: string; body: Record<string, unknown> }[] = [];
    vi.spyOn(Client.prototype as unknown as { _fetch: unknown }, '_fetch', 'get').mockReturnValue(
      vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const body = typeof options?.body === 'string' ? options.body : new TextDecoder().decode(options?.body as Uint8Array);
        if (writes.some((w) => w.url === String(url)))
          return new Response(
            JSON.stringify({
              error: 'Run update payload already received. Duplicate run update requests for the same run are not supported.',
            }),
            { status: 409 },
          );
        writes.push({ url: String(url), body: JSON.parse(body) });
        return new Response('{}', { status: 200 });
      }),
    );
    const tracer = start();
    for (const seconds of [15, 29, 90]) {
      tracer.recordLiveUsage({ sessionId: session.sessionId, seconds, final: seconds === 90 }, ctx);
      await tracer.waitForLiveUsage(session.sessionId, ctx);
      const roots = writes.filter((w) => w.url.endsWith(`/runs/${session.sessionId}`));
      if (seconds === 90) expect(roots.at(-1)!.body.outputs).toMatchObject({ voiceSeconds: 90, finalUsageConfirmed: true });
      else expect(roots).toHaveLength(0);
    }
    expect(writes).toHaveLength(1);
    expect(writes.every((w) => w.url.includes('/runs/') && !w.url.includes('/batch'))).toBe(true);
    expect(created.filter((r) => r.name === 'openai.gpt-live-1')).toHaveLength(1);
    await tracer.onModuleDestroy();
  });

  it('reports a failed session update and retries the same final snapshot without creating another charge', async () => {
    let fail = true;
    vi.mocked(Client.prototype.updateRun).mockImplementation(async (id, body) => {
      if (id === session.sessionId && fail) throw new Error('write failed');
      patched.push({ id, body: structuredClone(body) });
    });
    const tracer = start();
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 90, final: true }, ctx);
    await expect(tracer.waitForLiveUsage(session.sessionId, ctx)).rejects.toThrow('write failed');
    fail = false;
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 90, final: true }, ctx);
    await tracer.waitForLiveUsage(session.sessionId, ctx);
    expect(patched.filter((p) => p.id === session.sessionId).at(-1)?.body.outputs).toMatchObject({
      voiceSeconds: 90,
      voiceCostUsd: expect.closeTo(0.075, 10),
      finalUsageConfirmed: true,
    });
    expect(created.filter((r) => r.name === 'openai.gpt-live-1')).toHaveLength(1);
    await tracer.onModuleDestroy();
  });

  it('waits for an in-flight answer and its background billing before writing the final total once', async () => {
    const tracer = start();
    tracer.beginLiveWork(session.sessionId, ctx, 'request');
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 90, final: true }, ctx);
    await expect(tracer.waitForLiveUsage(session.sessionId, ctx)).rejects.toThrow('Live session billing is still pending');
    expect(patched).toHaveLength(0);
    const pending = { ...event(), billingPending: true };
    tracer.record(pending);
    tracer.endLiveWork(session.sessionId, ctx, 'request');
    await expect(tracer.waitForLiveUsage(session.sessionId, ctx)).rejects.toThrow('Live session billing is still pending');
    expect(patched).toHaveLength(0);
    const telemetry = new TelemetryService(tracer, new NoopInteractionLogWriter());
    telemetry.recordBackgroundUsage(pending, []);
    await tracer.waitForLiveUsage(session.sessionId, ctx);
    expect(patched.filter((p) => p.id === session.sessionId)).toHaveLength(1);
    expect(writtenRun(session.sessionId).outputs).toMatchObject({ usageComplete: true, backendCalls: 1 });
    expect(writtenRun(session.sessionId).outputs?.sessionCostUsd).toBeCloseTo(0.07503, 10);
    await tracer.onModuleDestroy();
  });

  it('adds only the extra duration when a final receipt arrives after a disconnect summary', async () => {
    vi.useFakeTimers();
    const tracer = start();
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 15, final: false }, ctx);
    tracer.endLiveSession(session.sessionId, ctx, 'connection_lost');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(writtenRun(session.sessionId).outputs).toMatchObject({ voiceSeconds: 15, usageComplete: false, sessionCostUsd: null });
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 90, final: true }, ctx);
    await tracer.waitForLiveUsage(session.sessionId, ctx);
    const charges = created.filter((r) => r.name === 'openai.gpt-live-1');
    expect(charges).toHaveLength(2);
    const total = charges.reduce((sum, r) => sum + Number((r.outputs?.usage_metadata as { total_cost: number }).total_cost), 0);
    expect(total).toBeCloseTo(0.075, 10);
    expect(charges.map((r) => r.outputs?.seconds)).toEqual([15, 75]);
    const summary = created.find((r) => r.name === 'nudge.voice.session.summary')!;
    expect(summary.outputs).toMatchObject({ voiceSeconds: 90, usageComplete: true, sessionCostUsd: 0.075 });
    expect(patched.filter((p) => p.id === session.sessionId)).toHaveLength(1);
    await tracer.onModuleDestroy();
    expect(created.filter((r) => r.name === 'openai.gpt-live-1')).toHaveLength(2);
  });

  it('replays a failed backend export without adding its charge twice', async () => {
    let fail = true;
    const ids = new Set<string>();
    vi.mocked(Client.prototype.createRun).mockImplementation(async (body) => {
      if (body.name === 'openai.gpt-5.4-mini') {
        ids.add(body.id!);
        if (fail) throw new Error('backend export unavailable');
      }
      created.push(structuredClone(body));
    });
    const tracer = start();
    tracer.record(event());
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 90, final: true }, ctx);
    await expect(tracer.waitForLiveUsage(session.sessionId, ctx)).rejects.toThrow('backend export unavailable');
    expect(patched).toHaveLength(0);
    fail = false;
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 90, final: true }, ctx);
    await tracer.waitForLiveUsage(session.sessionId, ctx);
    expect(ids.size).toBe(1);
    expect(created.filter((r) => r.name === 'openai.gpt-5.4-mini')).toHaveLength(1);
    expect(writtenRun(session.sessionId).outputs).toMatchObject({ usageComplete: true, backendCalls: 1 });
    expect(writtenRun(session.sessionId).outputs?.sessionCostUsd).toBeCloseTo(0.07503, 10);
    await tracer.onModuleDestroy();
  });

  it('adds a background summary charge without repeating the original backend calls or audit row', async () => {
    const tracer = start();
    const interactions = new NoopInteractionLogWriter();
    vi.spyOn(interactions, 'record');
    const telemetry = new TelemetryService(tracer, interactions);
    const lookup = event();
    tracer.record(lookup);
    telemetry.recordBackgroundUsage(lookup, [{ ...lookup.llmCalls![0], promptTokens: 100, completionTokens: 20, totalTokens: 120 }]);
    await tracer.onModuleDestroy();
    const calls = created.filter((run) => run.name === 'openai.gpt-5.4-mini');
    expect(calls).toHaveLength(2);
    const costs = calls.map((call) => writtenRun(call.id!).outputs?.usage_metadata as { total_cost: number });
    expect(costs.reduce((sum, cost) => sum + cost.total_cost, 0)).toBeCloseTo(0.000195);
    expect(interactions.record).not.toHaveBeenCalled();
  });

  it('patches one cumulative voice charge and nests each backend call under the same session', async () => {
    const tracer = start();
    for (const seconds of [12, 15, 15, 12]) tracer.recordLiveUsage({ sessionId: session.sessionId, seconds, final: false }, ctx);
    expect(tracer.record(event())).toBe(session.sessionId);
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 900, final: true }, ctx);
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 15, final: false }, ctx);
    await tracer.onModuleDestroy();

    expect(created.filter((r) => !r.parent_run_id)).toHaveLength(1);
    const voice = created.filter((r) => r.name === 'openai.gpt-live-1');
    expect(voice).toHaveLength(1);
    const backend = created.find((r) => r.name === 'openai.gpt-5.4-mini');
    expect(backend?.trace_id).toBe(session.sessionId);
    expect(created.find((r) => r.name === 'nudge.question')?.parent_run_id).toBe(session.sessionId);
    expect(created.find((r) => r.name === 'nudge.question')?.tags).toContain('channel:voice');
    const voiceUpdate = writtenRun(voice[0].id!);
    expect(voiceUpdate.outputs).toMatchObject({ seconds: 900, usage_metadata: { total_cost: 0.75, total_tokens: 0 } });
    const root = patched.filter((p) => p.id === session.sessionId).at(-1)!.body;
    expect(root.extra?.metadata).toMatchObject({
      providerSessionId: 'live_provider',
      thread_id: 'thread-1',
      finalUsageConfirmed: true,
      voiceCostUsd: 0.75,
    });
    expect(root.outputs).not.toHaveProperty('usage_metadata');
    expect(JSON.stringify({ created, patched })).not.toContain('private question');
    expect(JSON.stringify({ created, patched })).not.toContain(session.sdp);
  });

  it('records silence-only sessions and labels unconfirmed final usage', async () => {
    const tracer = start();
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 90, final: false }, ctx);
    tracer.endLiveSession(session.sessionId, ctx, 'connection_lost');
    await tracer.onModuleDestroy();
    expect(created.filter((r) => r.run_type === 'llm')).toHaveLength(1);
    const root = patched.filter((p) => p.id === session.sessionId).at(-1)!.body;
    expect(root.outputs).toMatchObject({ voiceSeconds: 90, finalUsageConfirmed: false });
    expect(root.outputs?.voiceCostUsd).toBeCloseTo(0.075, 10);
    expect(root.end_time).toBeTruthy();
  });

  it('keeps an unknown duration unknown, and retains backend calls finishing after voice closes', async () => {
    const tracer = start();
    tracer.endLiveSession(session.sessionId, ctx, 'user_stopped');
    tracer.record(event());
    await tracer.onModuleDestroy();
    const root = patched.filter((p) => p.id === session.sessionId).at(-1)!.body;
    expect(root.outputs).toMatchObject({ voiceSeconds: null, voiceCostUsd: null, finalUsageConfirmed: false });
    expect(created.find((r) => r.name === 'openai.gpt-5.4-mini')?.trace_id).toBe(session.sessionId);
  });

  it('cannot price or attach questions to another rep or tenant’s session', async () => {
    const tracer = start();
    expect(tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 900, final: true }, { ...ctx, userId: 'other' })).toBeNull();
    expect(tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 900, final: true }, { ...ctx, entityId: 'other' })).toBeNull();
    tracer.record({ ...event(), userId: 'other' });
    await tracer.onModuleDestroy();
    expect(created.filter((r) => !r.parent_run_id)).toHaveLength(2);
    expect(patched.filter((p) => p.id === session.sessionId).at(-1)!.body.outputs?.voiceCostUsd).toBeNull();
  });

  it('sends nothing when tracing is disabled', async () => {
    vi.stubEnv('LANGSMITH_TRACING', 'false');
    const tracer = start();
    expect(tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 900, final: true }, ctx)).toBeNull();
    await tracer.onModuleDestroy();
    expect(created).toEqual([]);
    expect(patched).toEqual([]);
  });

  it('retains a long-running session while shorter completed sessions fill the trace cache', async () => {
    const tracer = start();
    for (let i = 0; i < 200; i++) {
      const sessionId = `22222222-2222-4222-8222-${i.toString(16).padStart(12, '0')}`;
      tracer.startLiveSession({ ...session, sessionId }, ctx, {});
      tracer.recordLiveUsage({ sessionId, seconds: 1, final: true }, ctx);
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    expect(tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 900, final: true }, ctx)).toBe(session.sessionId);
    await tracer.onModuleDestroy();
    expect(patched.filter((p) => p.id === session.sessionId).at(-1)!.body.outputs?.voiceCostUsd).toBe(0.75);
  });

  it('keeps duration when the price is unreadable instead of fabricating a free voice session', async () => {
    vi.stubEnv('NUDGE_LIVE_PRICE_PER_MINUTE', 'not a rate');
    const tracer = start();
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 900, final: true }, ctx);
    await tracer.onModuleDestroy();
    const root = patched.filter((p) => p.id === session.sessionId).at(-1)!.body;
    expect(root.outputs).toMatchObject({
      voiceSeconds: 900,
      voiceCostUsd: null,
      finalUsageConfirmed: true,
      sessionCostUsd: null,
      usageComplete: false,
      pricingComplete: false,
      costGaps: ['voice_unpriced'],
    });
  });

  it('prices voice at the published rate when the deployment leaves the setting blank', async () => {
    vi.stubEnv('NUDGE_LIVE_PRICE_PER_MINUTE', '');
    const tracer = start();
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 900, final: true }, ctx);
    await tracer.onModuleDestroy();
    expect(patched.filter((p) => p.id === session.sessionId).at(-1)!.body.outputs?.voiceCostUsd).toBe(0.75);
  });
});

describe('GPT-Live session totals', () => {
  const call = () => ({ ...event().llmCalls![0], promptTokens: 1000, completionTokens: 500, totalTokens: 1500 });
  const rootOutputs = () =>
    (created.filter((r) => r.name === 'nudge.voice.session.summary').at(-1) ?? writtenRun(session.sessionId)).outputs;

  it('keeps a Live lookup with no timed stages and adds its model cost to the session total', async () => {
    const tracer = start();
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 60, final: true }, ctx);
    expect(tracer.record({ ...event(), spans: [], llmCalls: [{ ...call(), stage: 'tool' }] })).toBe(session.sessionId);
    await tracer.onModuleDestroy();

    const question = created.find((r) => r.name === 'nudge.question');
    expect(question?.parent_run_id).toBe(session.sessionId);
    const backend = created.find((r) => r.name === 'openai.gpt-5.4-mini');
    expect(backend?.parent_run_id).toBe(question?.id);
    const priced = writtenRun(backend!.id!).outputs as { usage_metadata: { total_cost: number } };
    // 1,000 input at $0.75/M plus 500 output at $4.50/M
    expect(priced.usage_metadata.total_cost).toBeCloseTo(0.003, 10);
    expect(rootOutputs()).toMatchObject({
      voiceCostUsd: 0.05,
      backendCalls: 1,
      backendInputTokens: 1000,
      backendOutputTokens: 500,
      backendCostUsd: 0.003,
      sessionCostUsd: 0.053,
      pricingComplete: true,
      usageComplete: true,
      costGaps: [],
    });
  });

  it('nests model calls whose stage was never timed instead of dropping them', async () => {
    const tracer = start();
    tracer.record({
      ...event(),
      llmCalls: [call(), { ...call(), stage: 'answer_gen', model: 'gpt-5.6-sol-2026-07-09', cacheWriteTokens: 0 }],
    });
    await tracer.onModuleDestroy();
    expect(
      created
        .filter((r) => r.run_type === 'llm')
        .map((r) => r.name)
        .sort(),
    ).toEqual(['openai.gpt-5.4-mini', 'openai.gpt-5.6-sol-2026-07-09', 'openai.gpt-live-1']);
    // a dated snapshot is priced at its family's rate: 1,000 at $4/M plus 500 at $20/M, on top of the mini call
    expect(rootOutputs()).toMatchObject({ backendCalls: 2, backendCostUsd: 0.017 });
  });

  it('adds every lookup in the session, and names what keeps the total short', async () => {
    const tracer = start();
    tracer.recordLiveUsage({ sessionId: session.sessionId, seconds: 30, final: false }, ctx);
    tracer.record({ ...event(), llmCalls: [call()] });
    tracer.record({
      ...event(),
      correlationId: 'question-2',
      llmCalls: [
        { ...call(), model: 'mystery-model' },
        { ...call(), promptTokens: null, completionTokens: null, totalTokens: null },
      ],
    });
    await tracer.onModuleDestroy();
    expect(rootOutputs()).toMatchObject({
      backendCalls: 2,
      backendCostUsd: null,
      sessionCostUsd: null,
      pricingComplete: false,
      usageComplete: false,
      unpricedBackendModels: ['mystery-model'],
      costGaps: ['voice_usage_not_final', 'backend_usage_missing', 'backend_model_unpriced:mystery-model'],
    });
  });

  it('still sends nothing for a lookup with neither timed stages nor model calls', () => {
    const tracer = start();
    expect(tracer.record({ ...event(), spans: [], llmCalls: [] })).toBeNull();
    expect(tracer.record({ ...event(), liveSessionId: undefined, spans: [], llmCalls: [] })).toBeNull();
  });
});
