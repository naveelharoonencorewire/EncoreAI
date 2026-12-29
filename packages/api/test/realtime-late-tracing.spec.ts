import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from 'langsmith';
import type { RealtimeTurnReport, RealtimeSessionResponse } from '@nudge/shared';
import { LangSmithTracer } from '../src/common/langsmith.tracer';
import { TelemetryService } from '../src/common/telemetry.service';
import { NoopInteractionLogWriter } from '../src/common/interaction-log.writer';
import type { TraceEvent } from '../src/common/telemetry.service';

const ctx = { userId: 'rep', entityId: '1004', accounts: 1 };
const created: Parameters<Client['createRun']>[0][] = [];
const patched: { id: string; body: Parameters<Client['updateRun']>[1] }[] = [];
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('LANGSMITH_API_KEY', 'test');
  vi.stubEnv('LANGSMITH_TRACING', 'true');
  vi.stubEnv('LANGSMITH_TRACE_LEVEL', 'metadata');
  for (const part of ['INPUT_TEXT', 'INPUT_AUDIO', 'CACHED_INPUT', 'OUTPUT_TEXT', 'OUTPUT_AUDIO'])
    vi.stubEnv(`NUDGE_REALTIME_PRICE_${part}`, '1');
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
});

function lookup(callId: string): TraceEvent {
  return {
    correlationId: callId,
    callId,
    exchangeId: 'exchange',
    sessionId: 'session',
    ...ctx,
    channel: 'voice',
    outcome: 'answered',
    question: 'private question',
    spoken: 'private result',
    tool: 'AskNudge',
    spans: [{ stage: 'tool', correlationId: callId, durationMs: 5, startedAt: Date.now(), status: 'ok' }],
  };
}
function turn(turnId: string, toolCalls: RealtimeTurnReport['toolCalls'] = []): RealtimeTurnReport {
  return {
    turnId,
    exchangeId: 'exchange',
    sessionId: 'session',
    model: 'gpt-realtime-2.1',
    startedAt: Date.now(),
    endedAt: Date.now() + 10,
    status: 'completed',
    failure: null,
    heard: 'private question',
    said: toolCalls.length ? null : 'private answer',
    toolCalls,
    usage: {
      inputTokens: 100,
      outputTokens: 20,
      totalTokens: 120,
      cachedInputTokens: 0,
      inputTextTokens: 100,
      inputAudioTokens: 0,
      outputTextTokens: 20,
      outputAudioTokens: 0,
    },
    firstTextMs: null,
    firstAudioMs: null,
    textDeltas: 1,
    audioDeltas: 1,
    rateLimits: [],
  };
}

describe('late Realtime usage in LangSmith', () => {
  it('patches one root and one priced run per response, even after idle publication and another late lookup', async () => {
    const tracer = new LangSmithTracer();
    const id = tracer.record(lookup('call-1'))!;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(writtenRun(id).extra?.metadata).toMatchObject({ responses: 0, voiceUsageComplete: false });

    const routing = turn('routing', [
      { callId: 'call-1', name: 'AskNudge' },
      { callId: 'call-1/0', name: 'AskNudge' },
    ]);
    const answering = turn('answering');
    expect(tracer.recordVoiceTurn(routing, ctx)).toBe(id);
    expect(tracer.recordVoiceTurn(answering, ctx)).toBe(id);
    expect(tracer.record(lookup('call-1/0'))).toBe(id);
    tracer.recordVoiceTurn(routing, ctx);
    tracer.record(lookup('call-1'));
    await tracer.onModuleDestroy();

    expect(created.filter((r) => !r.parent_run_id)).toHaveLength(1);
    expect(created.filter((r) => r.name === 'openai.gpt-realtime-2.1')).toHaveLength(2);
    expect(created.filter((r) => r.name === 'lookup AskNudge')).toHaveLength(2);
    expect(created.filter((r) => r.name === 'tool')).toHaveLength(2);
    expect(patched.filter((p) => p.id === id)).toHaveLength(0);
    expect(writtenRun(id).extra?.metadata).toMatchObject({ responses: 0, voiceUsageComplete: false });
    const voice = created.filter((r) => r.name === 'openai.gpt-realtime-2.1');
    const totalCost = voice.reduce((sum, run) => {
      const outputs = writtenRun(run.id!).outputs as { usage_metadata: { total_cost: number } };
      return sum + outputs.usage_metadata.total_cost;
    }, 0);
    expect(totalCost).toBeCloseTo(0.00176);
    expect(JSON.stringify({ created, patched })).not.toMatch(/private question|private answer|private result/);
  });
});

describe('a complete Realtime session bill', () => {
  const sessionId = '11111111-1111-4111-8111-111111111111';
  function start() {
    const tracer = new LangSmithTracer();
    tracer.startRealtimeSession(
      { sessionId, mode: 'openai', config: { model: 'gpt-realtime-2.1', transcriptionModel: 'gpt-transcribe' } } as RealtimeSessionResponse,
      ctx,
      {},
    );
    return tracer;
  }
  const report = (id: string, over: Partial<RealtimeTurnReport> = {}) => ({ ...turn(id), sessionId, ...over });
  const lastSession = () => created.filter((r) => r.name === 'nudge.voice.session.summary').at(-1) ?? writtenRun(sessionId);

  it('nests voice, billed heads-ups, transcription and zero-stage lookups under one session without duplicate charges', async () => {
    const tracer = start();
    const routing = report('routing', { toolCalls: [{ callId: 'call-1', name: 'AskNudge' }] });
    tracer.recordVoiceTurn(routing, ctx);
    tracer.record({
      ...lookup('call-1'),
      sessionId,
      spans: [],
      llmCalls: [
        {
          stage: 'tool',
          provider: 'openai',
          model: 'gpt-5.4-mini',
          temperature: 0,
          system: 'private',
          user: 'private',
          completion: 'private',
          promptTokens: 100,
          completionTokens: 20,
          totalTokens: 120,
          cachedPromptTokens: 50,
          webSearchCalls: 2,
          startedAt: Date.now(),
          durationMs: 1,
        },
      ],
    });
    tracer.recordVoiceTurn(report('heads-up', { purpose: 'heads_up' }), ctx);
    tracer.recordVoiceTurn(report('answer'), ctx);
    tracer.recordVoiceTurn(routing, ctx);
    const transcription = report('transcription:audio', {
      exchangeId: undefined,
      purpose: 'transcription',
      model: 'gpt-transcribe',
      usage: { ...turn('x').usage!, audioSeconds: 30 },
    });
    tracer.recordVoiceTurn(transcription, ctx);
    tracer.recordVoiceTurn(transcription, ctx);
    tracer.endRealtimeSession(sessionId, ctx, {
      turnIds: ['routing', 'heads-up', 'answer'],
      transcriptionIds: ['transcription:audio'],
      final: true,
    });
    await tracer.onModuleDestroy();
    expect(created.filter((r) => !r.parent_run_id)).toHaveLength(1);
    expect(created.filter((r) => r.name === 'openai.gpt-realtime-2.1')).toHaveLength(3);
    expect(created.filter((r) => r.name === 'openai.gpt-transcribe')).toHaveLength(1);
    expect(created.filter((r) => r.name === 'lookup AskNudge')).toHaveLength(1);
    expect(created.every((r) => r.trace_id === sessionId)).toBe(true);
    expect(lastSession().extra?.metadata).toMatchObject({
      usageComplete: true,
      pricingComplete: true,
      reportedResponses: 3,
      reportedTranscriptions: 1,
      transcriptionCostUsd: 0.00225,
    });
    expect(lastSession().extra?.metadata?.realtimeCostUsd).toBeCloseTo(0.00264);
    expect(lastSession().extra?.metadata?.backendCostUsd).toBeCloseTo(0.02013125);
    expect(lastSession().extra?.metadata?.sessionCostUsd).toBeCloseTo(0.02502125);
    const pricedRuns = created.filter((run) => run.run_type === 'llm');
    const charged = pricedRuns.reduce(
      (sum, run) => sum + Number((writtenRun(run.id!).outputs?.usage_metadata as { total_cost?: number })?.total_cost ?? 0),
      0,
    );
    expect(charged).toBeCloseTo(0.02502125);
  });

  it('keeps a lost report visible and repairs the same session when it arrives after the final manifest', async () => {
    const tracer = start();
    tracer.endRealtimeSession(sessionId, ctx, { turnIds: ['delayed'], transcriptionIds: [], final: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(patched.filter((p) => p.id === sessionId)).toHaveLength(0);
    tracer.recordVoiceTurn(report('delayed'), ctx);
    await tracer.onModuleDestroy();
    expect(lastSession().extra?.metadata).toMatchObject({ usageComplete: true, missingTurnIds: [] });
    expect(created.filter((r) => !r.parent_run_id)).toHaveLength(1);
  });

  it('does not call an ambiguous cached-audio subtotal a complete bill', async () => {
    const tracer = start();
    tracer.recordVoiceTurn(
      report('ambiguous', { usage: { ...turn('x').usage!, cachedInputTokens: 50, inputTextTokens: 90, inputAudioTokens: 10 } }),
      ctx,
    );
    tracer.endRealtimeSession(sessionId, ctx, { turnIds: ['ambiguous'], transcriptionIds: [], final: true });
    await tracer.onModuleDestroy();
    expect(lastSession().extra?.metadata).toMatchObject({ usageComplete: false, pricingComplete: false, realtimeCostUsd: null });
  });

  it('does not accept another signed entity’s final manifest', async () => {
    const tracer = start();
    tracer.endRealtimeSession(sessionId, { ...ctx, entityId: 'another' }, { turnIds: [], transcriptionIds: [], final: true });
    await tracer.onModuleDestroy();
    expect(lastSession().extra?.metadata).toMatchObject({ usageComplete: false });
  });

  it('waits for background summary charges and updates the same lookup without billing twice', async () => {
    const tracer = start();
    const interactions = new NoopInteractionLogWriter();
    vi.spyOn(interactions, 'record');
    const telemetry = new TelemetryService(tracer, interactions);
    const event = { ...lookup('call-1'), sessionId, spans: [], billingPending: true };
    tracer.recordVoiceTurn(report('routing', { toolCalls: [{ callId: 'call-1', name: 'AskNudge' }] }), ctx);
    tracer.record(event);
    tracer.recordVoiceTurn(report('answer'), ctx);
    tracer.endRealtimeSession(sessionId, ctx, { turnIds: ['routing', 'answer'], transcriptionIds: [], final: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(patched.filter((p) => p.id === sessionId)).toHaveLength(0);
    const background = {
      stage: 'answer_gen' as const,
      provider: 'openai',
      model: 'gpt-5.4-mini',
      temperature: 0,
      system: '',
      user: '',
      completion: '',
      promptTokens: 100,
      completionTokens: 20,
      totalTokens: 120,
      startedAt: Date.now(),
      durationMs: 1,
    };
    telemetry.recordBackgroundUsage(event, [background]);
    telemetry.recordBackgroundUsage(event, [background]);
    await tracer.onModuleDestroy();
    expect(created.filter((run) => run.name === 'lookup AskNudge')).toHaveLength(1);
    expect(created.filter((run) => run.name === 'openai.gpt-5.4-mini')).toHaveLength(1);
    expect(lastSession().extra?.metadata).toMatchObject({ usageComplete: true });
    expect(lastSession().extra?.metadata?.sessionCostUsd).toBeCloseTo(0.001925);
    expect(interactions.record).not.toHaveBeenCalled();
  });

  it.each([undefined, 5000])('requires research cache-write usage before completing the session: %s', async (writes) => {
    const tracer = start();
    const research = {
      stage: 'tool' as const,
      provider: 'openai',
      model: 'gpt-5.6-sol',
      temperature: 0,
      system: '',
      user: '',
      completion: '',
      startedAt: Date.now(),
      durationMs: 1,
      promptTokens: 10000,
      cachedPromptTokens: 2000,
      completionTokens: 1000,
      totalTokens: 11000,
      cacheWriteTokens: writes,
      cacheWrite30mTokens: writes,
      cacheWrite12hTokens: 0,
    };
    tracer.recordVoiceTurn(report('routing', { toolCalls: [{ callId: 'call-1', name: 'AskNudge' }] }), ctx);
    tracer.record({ ...lookup('call-1'), sessionId, spans: [], llmCalls: [research] });
    tracer.recordVoiceTurn(report('answer'), ctx);
    tracer.endRealtimeSession(sessionId, ctx, { turnIds: ['routing', 'answer'], transcriptionIds: [], final: true });
    await tracer.onModuleDestroy();
    const metadata = lastSession().extra?.metadata;
    expect(metadata).toMatchObject({ usageComplete: writes !== undefined, pricingComplete: writes !== undefined });
    const child = created.find((r) => r.name === 'openai.gpt-5.6-sol')!;
    const childUpdate = writtenRun(child.id!);
    if (writes === undefined) {
      expect(metadata?.sessionCostUsd).toBeNull();
      expect(childUpdate.outputs?.usage_metadata).toMatchObject({ total_cost: 0 });
    } else {
      expect(metadata?.sessionCostUsd).toBeCloseTo(0.05956, 10);
      expect(childUpdate.extra?.metadata).toMatchObject({
        cacheWriteTokens: 5000,
        cacheWrite30mTokens: 5000,
        cacheWrite12hTokens: 0,
        cacheWriteCostUsd: 0.025,
      });
    }
  });

  it('keeps the session partial if a priced child fails to reach LangSmith', async () => {
    vi.mocked(Client.prototype.createRun).mockImplementation(async (body) => {
      if (body.run_type === 'llm') throw new Error('export unavailable');
      created.push(structuredClone(body));
    });
    const tracer = start();
    tracer.recordVoiceTurn(report('answer'), ctx);
    tracer.endRealtimeSession(sessionId, ctx, { turnIds: ['answer'], transcriptionIds: [], final: true });
    await tracer.onModuleDestroy();
    expect(lastSession().extra?.metadata).toMatchObject({ usageComplete: false, exportComplete: false, sessionCostUsd: null });
  });

  it('recovers a failed session summary without duplicating model charges', async () => {
    let fail = true;
    vi.mocked(Client.prototype.updateRun).mockImplementation(async (id, body) => {
      if (id === sessionId && fail) throw new Error('root unavailable');
      patched.push({ id, body: structuredClone(body) });
    });
    const tracer = start();
    tracer.recordVoiceTurn(report('answer'), ctx);
    tracer.endRealtimeSession(sessionId, ctx, { turnIds: ['answer'], transcriptionIds: [], final: true });
    await expect(tracer.waitForRealtimeUsage(sessionId, ctx)).rejects.toThrow('root unavailable');
    fail = false;
    await tracer.waitForRealtimeUsage(sessionId, ctx);
    expect(lastSession().extra?.metadata).toMatchObject({ usageComplete: true, exportComplete: true, reportedResponses: 1 });
    expect(lastSession().outputs?.sessionCostUsd).toBeCloseTo(0.00088, 10);
    expect(created.filter((r) => r.name === 'openai.gpt-realtime-2.1')).toHaveLength(1);
    await tracer.onModuleDestroy();
  });

  it('appends late charges and a new summary after the incomplete session was finalized once', async () => {
    const tracer = start();
    tracer.endRealtimeSession(sessionId, ctx, { turnIds: ['delayed'], transcriptionIds: [], final: true });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(writtenRun(sessionId).outputs).toMatchObject({ usageComplete: false, sessionCostUsd: null, missingTurnIds: ['delayed'] });
    tracer.recordVoiceTurn(report('delayed'), ctx);
    await tracer.waitForRealtimeUsage(sessionId, ctx);
    expect(patched.filter((p) => p.id === sessionId)).toHaveLength(1);
    expect(lastSession().outputs).toMatchObject({ usageComplete: true });
    expect(lastSession().outputs?.sessionCostUsd).toBeCloseTo(0.00088, 10);
    expect(created.filter((r) => r.name === 'nudge.voice.session.summary')).toHaveLength(1);
    expect(created.filter((r) => r.run_type === 'llm')).toHaveLength(1);
    tracer.recordVoiceTurn(report('delayed'), ctx);
    await tracer.onModuleDestroy();
    expect(created.filter((r) => r.run_type === 'llm')).toHaveLength(1);
  });

  it('retries the same final payload when the accepted update acknowledgement was lost', async () => {
    let accepted: Parameters<Client['updateRun']>[1] | undefined;
    vi.mocked(Client.prototype.updateRun).mockImplementation(async (id, body) => {
      if (!accepted) {
        accepted = structuredClone(body);
        patched.push({ id, body: accepted });
        throw new Error('connection lost after acceptance');
      }
      expect(body).toEqual(accepted);
      throw new Error('Failed to update run. Received status [409]: Run update payload already received');
    });
    const tracer = start();
    tracer.recordVoiceTurn(report('answer'), ctx);
    tracer.endRealtimeSession(sessionId, ctx, { turnIds: ['answer'], transcriptionIds: [], final: true });
    await tracer.waitForRealtimeUsage(sessionId, ctx);
    expect(patched).toHaveLength(1);
    expect(vi.mocked(Client.prototype.updateRun)).toHaveBeenCalledTimes(2);
    expect(writtenRun(sessionId).outputs).toMatchObject({ usageComplete: true });
    expect(writtenRun(sessionId).outputs?.sessionCostUsd).toBeCloseTo(0.00088, 10);
    await tracer.onModuleDestroy();
  });

  it('recovers session creation before replaying the retained model runs', async () => {
    let fail = true;
    vi.mocked(Client.prototype.createRun).mockImplementation(async (body) => {
      if (body.id === sessionId && fail) throw new Error('root creation unavailable');
      created.push(structuredClone(body));
    });
    const tracer = start();
    tracer.recordVoiceTurn(report('answer'), ctx);
    tracer.endRealtimeSession(sessionId, ctx, { turnIds: ['answer'], transcriptionIds: [], final: true });
    await expect(tracer.waitForRealtimeUsage(sessionId, ctx)).rejects.toThrow('root creation unavailable');
    fail = false;
    await tracer.waitForRealtimeUsage(sessionId, ctx);
    expect(lastSession().outputs).toMatchObject({ usageComplete: true, reportedResponses: 1 });
    expect(created.filter((run) => run.id === sessionId)).toHaveLength(1);
    expect(created.filter((run) => run.name === 'openai.gpt-realtime-2.1')).toHaveLength(1);
    await tracer.onModuleDestroy();
  });

  it('retries an incomplete transcription tree with the same model run ID', async () => {
    let fail = true;
    const attempts = new Set<string>();
    vi.mocked(Client.prototype.createRun).mockImplementation(async (body) => {
      if (body.name === 'openai.gpt-transcribe') {
        attempts.add(body.id!);
        if (fail) throw new Error('transcription export unavailable');
      }
      created.push(structuredClone(body));
    });
    const tracer = start();
    tracer.recordVoiceTurn(
      report('asr', { exchangeId: undefined, purpose: 'transcription', usage: { ...turn('x').usage!, audioSeconds: 2 } }),
      ctx,
    );
    tracer.recordVoiceTurn(report('answer'), ctx);
    tracer.endRealtimeSession(sessionId, ctx, { turnIds: ['answer'], transcriptionIds: ['asr'], final: true });
    await expect(tracer.waitForRealtimeUsage(sessionId, ctx)).rejects.toThrow('transcription export unavailable');
    expect(patched.filter((p) => p.id === sessionId)).toHaveLength(0);
    fail = false;
    await tracer.waitForRealtimeUsage(sessionId, ctx);
    expect(lastSession().extra?.metadata).toMatchObject({ usageComplete: true, exportComplete: true });
    expect(lastSession().outputs?.sessionCostUsd).toBeCloseTo(0.00103, 10);
    expect(attempts.size).toBe(1);
    expect(created.filter((r) => r.name === 'openai.gpt-transcribe')).toHaveLength(1);
    await tracer.onModuleDestroy();
  });

  it('sends linked model costs and session summaries through the real SDK HTTP path', async () => {
    vi.mocked(Client.prototype.createRun).mockRestore();
    vi.mocked(Client.prototype.updateRun).mockRestore();
    const posted = new Map<string, Record<string, unknown>>();
    const updates: { id: string; body: Record<string, unknown> }[] = [];
    vi.spyOn(Client.prototype as unknown as { _fetch: unknown }, '_fetch', 'get').mockReturnValue(
      vi.fn(async (url: string | URL | Request, options?: RequestInit) => {
        const raw = typeof options?.body === 'string' ? options.body : new TextDecoder().decode(options?.body as Uint8Array);
        if (options?.method === 'POST' && String(url).endsWith('/runs')) {
          const body = JSON.parse(raw) as Record<string, unknown>;
          posted.set(String(body.id), body);
        } else if (options?.method === 'PATCH' && String(url).includes('/runs/')) {
          const id = String(url).split('/runs/')[1];
          const body = JSON.parse(raw) as Record<string, unknown>;
          // LangSmith validates the hierarchy on PATCH without filling in the parent's ID from POST.
          if (String(body.dotted_order).includes('.') && !body.parent_run_id)
            return new Response(JSON.stringify({ error: 'dotted_order must contain a single part for root runs; parent_run_id:<nil>' }), {
              status: 400,
            });
          if (updates.some((p) => p.id === id))
            return new Response(
              JSON.stringify({
                error: 'Run update payload already received. Duplicate run update requests for the same run are not supported.',
              }),
              { status: 409 },
            );
          updates.push({ id, body });
        }
        return new Response('{}', { status: 200 });
      }),
    );
    const tracer = start();
    tracer.recordVoiceTurn(report('first', { toolCalls: [{ callId: 'call-1', name: 'AskNudge' }] }), ctx);
    tracer.record({
      ...lookup('call-1'),
      sessionId,
      spans: [],
      llmCalls: [
        {
          stage: 'tool',
          provider: 'openai',
          model: 'gpt-5.4-mini',
          temperature: 0,
          system: 'private',
          user: 'private',
          completion: 'private',
          promptTokens: 100,
          completionTokens: 20,
          totalTokens: 120,
          startedAt: Date.now(),
          durationMs: 1,
        },
      ],
    });
    tracer.recordVoiceTurn(
      report('asr', {
        exchangeId: undefined,
        purpose: 'transcription',
        model: 'gpt-transcribe',
        usage: { ...turn('x').usage!, audioSeconds: 2 },
      }),
      ctx,
    );
    await tracer.waitForRealtimeUsage(sessionId, ctx);
    tracer.recordVoiceTurn(report('second'), ctx);
    tracer.endRealtimeSession(sessionId, ctx, { turnIds: ['first', 'second'], transcriptionIds: ['asr'], final: true });
    await tracer.waitForRealtimeUsage(sessionId, ctx);
    const summary = updates.filter((p) => p.id === sessionId).at(-1)!.body;
    expect(summary.outputs).toMatchObject({ reportedResponses: 2, reportedTranscriptions: 1, usageComplete: true, exportComplete: true });
    expect((summary.outputs as { sessionCostUsd: number }).sessionCostUsd).toBeCloseTo(0.002075, 10);
    for (const { id, body } of updates) {
      const createdRun = posted.get(id)!;
      expect(body.parent_run_id).toBe(createdRun.parent_run_id);
      expect(body.trace_id).toBe(createdRun.trace_id);
      expect(body.dotted_order).toBe(createdRun.dotted_order);
      expect(body).not.toHaveProperty('child_runs');
      expect(body).not.toHaveProperty('id');
      if (id === sessionId) expect(body).not.toHaveProperty('start_time');
    }
    const models = [...posted].filter(([, body]) => body.run_type === 'llm');
    expect(models).toHaveLength(4);
    const cost = models.reduce((sum, [id]) => {
      const output = posted.get(id)!.outputs as { usage_metadata: { total_cost: number } };
      return sum + output.usage_metadata.total_cost;
    }, 0);
    expect(cost).toBeCloseTo(0.002075, 10);
    await tracer.onModuleDestroy();
  });
});
