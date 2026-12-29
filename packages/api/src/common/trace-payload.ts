import type { RealtimeTurnReport, StageSpan } from '@nudge/shared';
import { turnWasSilent } from '@nudge/shared';
import { billsCacheWrites, costFor, priceLlmCall, ratesFor, REALTIME_PRICE_VERSION } from './realtime-pricing';
import type { RealtimeRates } from './realtime-pricing';
import type { LlmCall } from './llm-call-log';
import type { TraceEvent } from './telemetry.service';
import { turnMs } from './interaction-log';
import { complete } from './voice-exchanges';

// metadata is structure only, full adds the question, the reply and the prompts, which puts figures in a third-party system
export type TraceLevel = 'metadata' | 'full';

export const REDACTED = '[redacted - set LANGSMITH_TRACE_LEVEL=full]';

export interface TraceRun {
  key?: string;
  name: string;
  runType: 'chain' | 'llm';
  startedAt: number;
  endedAt: number;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  metadata: Record<string, unknown>;
  tags?: string[];
  error?: string;
  children: TraceRun[];
}

export function buildTrace(event: TraceEvent, level: TraceLevel): TraceRun {
  const full = level === 'full';
  const text = (value: string | null | undefined): string => {
    if (value === null || value === undefined || value === '') return '';
    return full ? value : REDACTED;
  };

  const { spans, llmCalls = [] } = event;
  const laid = layOut(spans);
  const { positions } = laid;
  const startedAt = event.receivedAt ? Math.min(event.receivedAt, laid.startedAt) : laid.startedAt;
  const endedAt = event.endedAt ? Math.max(event.endedAt, laid.endedAt) : laid.endedAt;

  const callsByStage = new Map<string, LlmCall[]>();
  for (const call of llmCalls) {
    const list = callsByStage.get(call.stage) ?? [];
    list.push(call);
    callsByStage.set(call.stage, list);
  }

  const children: TraceRun[] = spans.map((span, i) => {
    const { from, to } = positions[i];
    // consumed as it is read, since a stage can appear more than once and its calls belong under the first occurrence only
    const calls = callsByStage.get(span.stage) ?? [];
    callsByStage.delete(span.stage);
    // a detail can quote figures, so it follows the same rule as the answer text
    const detail = span.detail ? text(span.detail) : undefined;
    return {
      name: span.stage,
      runType: 'chain',
      startedAt: from,
      endedAt: to,
      inputs: {},
      outputs: { status: span.status, durationMs: span.durationMs, ...(detail ? { detail } : {}) },
      metadata: { status: span.status, durationMs: span.durationMs },
      // the error field is what marks the run failed, a status in outputs leaves every trace looking green
      ...(span.status === 'error' ? { error: detail || 'stage failed' } : {}),
      children: calls.map((call) => llmRun(call, text)),
    };
  });
  for (const calls of callsByStage.values()) children.push(...calls.map((call) => llmRun(call, text)));

  // a voice turn is answered by a model this process never called, so it has no llm child and LangSmith can price nothing
  const modelUntraced = event.channel === 'voice' && llmCalls.length === 0;

  const tags = [
    `channel:${event.channel}`,
    `outcome:${event.outcome}`,
    `user:${event.userId}`,
    ...(event.intent ? [`intent:${event.intent}`] : []),
    ...(event.tool ? [`tool:${event.tool}`] : []),
    ...(event.entityId ? [`entity:${event.entityId}`] : []),
    ...(event.turnId ? [`turn:${event.turnId}`] : []),
    ...(modelUntraced ? ['model-untraced'] : []),
    ...(failedSpan(spans) ? ['failed'] : []),
  ];

  const totalMs = turnMs(event);
  const failed = failedSpan(spans);
  const tokens = tallyTokens(llmCalls);

  return {
    name: 'nudge.question',
    runType: 'chain',
    startedAt,
    endedAt,
    tags,
    inputs: { question: text(event.question) },
    outputs: {
      outcome: event.outcome,
      intent: event.intent ?? null,
      tool: event.tool ?? null,
      ...(event.spokenCall ? { spokenCall: text(event.spokenCall) } : {}),
      spoken: text(event.spoken),
      written: text(event.written),
      asOf: event.asOf ?? null,
      totalMs,
    },
    metadata: {
      correlationId: event.correlationId,
      channel: event.channel,
      user: event.userId,
      sessionId: event.sessionId,
      intent: event.intent ?? null,
      tool: event.tool ?? null,
      stages: spans.length,
      llmCalls: llmCalls.length,
      pricingComplete: llmCalls.every((call) => priceLlmCall(call) !== null),
      traceLevel: level,
      customerIdentity: customerIdentity(spans),
      inputTokens: tokens.input,
      outputTokens: tokens.output,
      totalTokens: tokens.total,
      modelUntraced,
      entity: event.entityId ?? null,
      accounts: event.accounts ?? null,
      assigned: event.assigned ?? null,
      figures: event.figures ?? null,
      threadId: event.threadId ?? null,
      thread_id: event.threadId ?? event.sessionId ?? null,
      turnId: event.turnId ?? null,
      // it carries the account the model heard, so like the customer it travels only at full
      spokenCall: event.spokenCall ? text(event.spokenCall) : null,
      // the account name and its id both identify a customer, so they travel only at full
      customer: event.customerName ? text(event.customerName) : null,
      custId: event.custId === null || event.custId === undefined ? null : full ? event.custId : REDACTED,
    },
    ...(failed ? { error: failed.detail ? text(failed.detail) : 'pipeline failed' } : {}),
    children,
  };
}

// who the turn belonged to, which the browser has no business asserting and the token on the request already proves
export interface VoiceTurnContext {
  userId: string;
  entityId: string | null;
  accounts: number | null;
}

export function buildVoiceTurnTrace(
  turn: RealtimeTurnReport,
  level: TraceLevel,
  ctx: VoiceTurnContext,
  rates: RealtimeRates | null = ratesFor(turn.model),
): TraceRun {
  const full = level === 'full';
  const cost = costFor(turn.model, turn.usage, rates);
  const text = (value: string | null | undefined): string | null => {
    if (value === null || value === undefined || value === '') return null;
    return full ? value : REDACTED;
  };
  const silent = turnWasSilent(turn);
  const failed = turn.status === 'failed' || Boolean(turn.failure);
  const tpm = turn.rateLimits.find((l) => l.name.toLowerCase().includes('token'));

  return {
    name: 'nudge.voice.turn',
    runType: 'chain',
    startedAt: turn.startedAt,
    endedAt: turn.endedAt,
    tags: [
      'channel:voice',
      `user:${ctx.userId}`,
      `status:${turn.status}`,
      ...(ctx.entityId ? [`entity:${ctx.entityId}`] : []),
      ...(silent ? ['silent'] : []),
      ...(failed ? ['failed'] : []),
      ...turn.toolCalls.map((c) => `tool:${c.name}`),
    ],
    inputs: { heard: text(turn.heard) },
    outputs: { said: text(turn.said), status: turn.status, tookMs: turn.endedAt - turn.startedAt },
    metadata: {
      turnId: turn.turnId,
      sessionId: turn.sessionId,
      thread_id: turn.sessionId,
      user: ctx.userId,
      channel: 'voice',
      model: turn.model,
      entity: ctx.entityId,
      accounts: ctx.accounts,
      status: turn.status,
      silent,
      toolCalls: turn.toolCalls.map((c) => c.name),
      firstTextMs: turn.firstTextMs,
      firstAudioMs: turn.firstAudioMs,
      textDeltas: turn.textDeltas,
      audioDeltas: turn.audioDeltas,
      inputTokens: turn.usage?.inputTokens ?? 0,
      outputTokens: turn.usage?.outputTokens ?? 0,
      totalTokens: turn.usage?.totalTokens ?? 0,
      // Cached input remains part of the total used for rate limits.
      cachedInputTokens: turn.usage?.cachedInputTokens ?? 0,
      inputAudioTokens: turn.usage?.inputAudioTokens ?? 0,
      outputAudioTokens: turn.usage?.outputAudioTokens ?? 0,
      tpmLimit: tpm?.limit ?? null,
      tpmRemaining: tpm?.remaining ?? null,
      tpmResetSeconds: tpm?.resetSeconds ?? null,
      costUsd: cost?.totalCost ?? null,
      costBreakdown: cost?.detail ?? null,
      pricingComplete: cost !== null,
      pricingVersion: REALTIME_PRICE_VERSION,
      pricingRates: cost?.rates ?? null,
      pricePerMinute: cost?.pricePerMinute ?? null,
      traceLevel: level,
    },
    ...(turn.failure ? { error: turn.failure } : {}),
    children: turn.usage ? [voiceModelRun(turn, text, rates)] : [],
  };
}

interface HandedBack {
  callId: string;
  content: string | null;
}

interface TurnShape {
  handed?: HandedBack[];
  calls?: Map<string, string | null>;
}

// an llm child is the only thing LangSmith will price, so the realtime spend has to arrive wearing this shape
function voiceModelRun(
  turn: RealtimeTurnReport,
  text: (v: string | null | undefined) => string | null,
  rates: RealtimeRates | null,
  shape: TurnShape = {},
): TraceRun {
  const u = turn.usage;
  // LangSmith has no price for gpt-realtime and could not apply one correctly anyway, since its map holds a single rate for all input
  const cost = costFor(turn.model, u, rates);
  const heard = text(turn.heard);
  const messages = [
    ...(heard || !shape.handed?.length ? [{ role: 'user', content: heard ?? '' }] : []),
    ...(shape.handed ?? []).map((h) => ({ role: 'tool', tool_call_id: h.callId, content: h.content ?? '' })),
  ];
  const toolCalls = turn.toolCalls.map((c) => ({
    id: c.callId,
    type: 'function',
    function: { name: c.name, arguments: JSON.stringify(shape.calls?.get(c.callId) ? { call: shape.calls.get(c.callId) } : {}) },
  }));
  return {
    name: `openai.${turn.model ?? 'gpt-realtime'}`,
    key: `turn:${turn.turnId}`,
    runType: 'llm',
    startedAt: turn.startedAt,
    endedAt: turn.endedAt,
    inputs: { messages },
    outputs: {
      choices: [
        {
          message: { role: 'assistant', content: text(turn.said) ?? '', ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}) },
          finish_reason: turn.status,
        },
      ],
      usage_metadata: {
        input_tokens: u?.inputTokens ?? 0,
        output_tokens: u?.outputTokens ?? 0,
        total_tokens: u?.totalTokens ?? 0,
        input_token_details: {
          cache_read: u?.cachedInputTokens ?? 0,
          audio: cost?.detail.inputAudioTokens ?? 0,
          text: cost?.detail.inputTextTokens ?? 0,
        },
        output_token_details: { audio: u?.outputAudioTokens ?? 0, text: u?.outputTextTokens ?? 0 },
        input_cost: cost?.inputCost ?? 0,
        output_cost: cost?.outputCost ?? 0,
        total_cost: cost?.totalCost ?? 0,
        ...(cost
          ? {
              input_cost_details: {
                text: cost.detail.inputText,
                audio: cost.detail.inputAudio,
                cache_read: cost.detail.cachedInput,
              },
              output_cost_details: { text: cost.detail.outputText, audio: cost.detail.outputAudio },
            }
          : {}),
      },
    },
    metadata: {
      ls_provider: 'openai',
      ls_model_name: turn.model ?? 'gpt-realtime',
      ls_model_type: 'chat',
      stage: 'realtime',
      purpose: turn.purpose ?? 'conversation',
      providerUsage: u,
      pricingVersion: REALTIME_PRICE_VERSION,
      pricingRates: cost?.rates ?? null,
      pricePerMinute: cost?.pricePerMinute ?? null,
      pricingComplete: cost !== null,
      pricingError: cost
        ? null
        : !u
          ? 'missing_usage'
          : turn.model === 'gpt-transcribe'
            ? 'missing_duration'
            : rates
              ? 'invalid_or_ambiguous_usage'
              : 'unknown_model',
      billingUnit: u?.audioSeconds === undefined ? 'tokens' : 'seconds',
    },
    ...(turn.failure ? { error: turn.failure } : {}),
    children: [],
  };
}

export interface VoiceExchange {
  exchangeId: string;
  sessionId: string;
  ctx: VoiceTurnContext | null;
  turns: RealtimeTurnReport[];
  lookups: TraceEvent[];
}

const LOOKUP_TAGS = /^(intent|tool):|^failed$/;

export function buildVoiceExchangeTrace(x: VoiceExchange, level: TraceLevel, rates?: RealtimeRates | null): TraceRun {
  const full = level === 'full';
  const text = (value: string | null | undefined): string | null => {
    if (value === null || value === undefined || value === '') return null;
    return full ? value : REDACTED;
  };
  const turns = [...x.turns].sort((a, b) => a.startedAt - b.startedAt);
  const lookups = x.lookups.map((event) => ({ event, run: buildTrace(event, level) })).sort((a, b) => a.run.startedAt - b.run.startedAt);
  const calls = new Map(x.lookups.filter((e) => e.callId).map((e) => [e.callId as string, text(e.spokenCall)]));

  // each lookup's result goes to the first response that started after it finished, which is the one that spoke it
  const handedTo = new Map<RealtimeTurnReport, HandedBack[]>();
  for (const { event, run } of lookups) {
    const next = turns.find((t) => t.purpose !== 'heads_up' && t.startedAt >= run.endedAt);
    if (!next) continue;
    handedTo.set(next, [...(handedTo.get(next) ?? []), { callId: event.callId ?? '', content: text(event.spoken) }]);
  }
  const modelRuns = turns.map((t) =>
    voiceModelRun(t, text, rates === undefined ? ratesFor(t.model) : rates, { handed: handedTo.get(t), calls }),
  );

  // Keep each lookup's parent stable when a second lookup arrives after publication.
  const lookupRuns = lookups.map(({ event, run }) => ({
    ...run,
    key: `lookup:${event.correlationId}`,
    name: `lookup ${event.tool ?? ''}`.trim(),
    tags: undefined,
  }));
  const children = [...modelRuns, ...lookupRuns].sort((a, b) => a.startedAt - b.startedAt);

  const heard = turns.find((t) => t.heard)?.heard ?? lookups.find((l) => l.event.question)?.event.question ?? null;
  const said = turns
    .map((t) => t.said)
    .filter((s): s is string => Boolean(s))
    .join(' ');
  const last = lookups.at(-1)?.event ?? null;
  const userId = x.ctx?.userId ?? last?.userId ?? 'unknown';
  const entity = x.ctx?.entityId ?? last?.entityId ?? null;
  const failure = lookups.find((l) => l.run.error)?.run.error ?? turns.find((t) => t.failure)?.failure ?? undefined;
  const silent = turns.length > 0 && turns.every((t) => turnWasSilent(t));
  const outcome = last?.outcome ?? (said ? 'answered' : 'silent');

  const tags = [
    'channel:voice',
    `voice-usage:${complete(x) ? 'complete' : 'partial'}`,
    `outcome:${outcome}`,
    `user:${userId}`,
    ...(entity ? [`entity:${entity}`] : []),
    ...new Set(lookups.flatMap((l) => (l.run.tags ?? []).filter((t) => LOOKUP_TAGS.test(t)))),
    ...(lookups.length === 0 && said ? ['no-tool'] : []),
    ...(silent ? ['silent'] : []),
    ...(failure && !lookups.some((l) => l.run.error) ? ['failed'] : []),
  ];

  const realtimeTokens = turns.reduce(
    (sum, t) => ({
      input: sum.input + (t.usage?.inputTokens ?? 0),
      output: sum.output + (t.usage?.outputTokens ?? 0),
      total: sum.total + (t.usage?.totalTokens ?? 0),
    }),
    { input: 0, output: 0, total: 0 },
  );
  const pipelineTokens = tallyTokens(x.lookups.flatMap((e) => e.llmCalls ?? []));
  const costs = turns.map((t) => costFor(t.model, t.usage, rates === undefined ? ratesFor(t.model) : rates));
  const voicePricingComplete = turns.length > 0 && costs.every((cost) => cost !== null);
  const pricingComplete =
    voicePricingComplete && x.lookups.flatMap((event) => event.llmCalls ?? []).every((call) => priceLlmCall(call) !== null);
  const starts = [...children.map((c) => c.startedAt), ...turns.map((t) => t.startedAt)];
  const ends = [...children.map((c) => c.endedAt), ...turns.map((t) => t.endedAt)];
  const now = Date.now();
  const tpm = turns.at(-1)?.rateLimits.find((l) => l.name.toLowerCase().includes('token'));

  return {
    name: 'nudge.question',
    runType: 'chain',
    startedAt: starts.length > 0 ? Math.min(...starts) : now,
    endedAt: ends.length > 0 ? Math.max(...ends) : now,
    tags,
    inputs: { question: text(heard) },
    outputs: {
      outcome,
      intent: last?.intent ?? null,
      tool: last?.tool ?? null,
      ...(last?.spokenCall ? { spokenCall: text(last.spokenCall) } : {}),
      spoken: text(said),
      written: text(last?.written),
      asOf: last?.asOf ?? null,
    },
    metadata: {
      channel: 'voice',
      user: userId,
      sessionId: x.sessionId,
      thread_id: x.sessionId,
      exchangeId: x.exchangeId,
      turnIds: turns.map((t) => t.turnId),
      correlationIds: x.lookups.map((e) => e.correlationId),
      model: turns.find((t) => t.model)?.model ?? null,
      intent: last?.intent ?? null,
      tool: last?.tool ?? null,
      lookups: x.lookups.length,
      responses: turns.length,
      voiceUsageComplete: complete(x),
      missingVoiceCallIds: x.lookups.filter((l) => !turns.some((t) => t.toolCalls.some((c) => c.callId === l.callId))).map((l) => l.callId),
      missingLookupCallIds: turns.flatMap((t) =>
        t.toolCalls.filter((c) => !x.lookups.some((l) => l.callId === c.callId)).map((c) => c.callId),
      ),
      llmCalls: x.lookups.reduce((n, e) => n + (e.llmCalls?.length ?? 0), 0) + turns.filter((t) => t.usage).length,
      inputTokens: realtimeTokens.input + pipelineTokens.input,
      outputTokens: realtimeTokens.output + pipelineTokens.output,
      totalTokens: realtimeTokens.total + pipelineTokens.total,
      realtimeCostUsd: voicePricingComplete ? costs.reduce((sum, cost) => sum + cost!.totalCost, 0) : null,
      pricingComplete,
      pricingVersion: REALTIME_PRICE_VERSION,
      tpmLimit: tpm?.limit ?? null,
      tpmRemaining: tpm?.remaining ?? null,
      firstAudioMs: turns.at(-1)?.firstAudioMs ?? null,
      entity,
      accounts: x.ctx?.accounts ?? last?.accounts ?? null,
      assigned: last?.assigned ?? null,
      figures: last?.figures ?? null,
      customer: last?.customerName ? text(last.customerName) : null,
      custId: last?.custId === null || last?.custId === undefined ? null : full ? last.custId : REDACTED,
      traceLevel: level,
    },
    ...(failure ? { error: failure } : {}),
    children,
  };
}

function failedSpan(spans: StageSpan[]): StageSpan | undefined {
  return spans.find((s) => s.status === 'error');
}

// how the account answered about was settled, kept in the metadata so it can be filtered on when the customer is redacted
export const IDENTITY_MISMATCH = 'customer_identity_mismatch';
export const IDENTITY_NAMED = 'named whole in the words';

function customerIdentity(spans: StageSpan[]): 'mismatch' | 'matched' | 'inherited_or_resolved' | null {
  if (spans.some((s) => s.detail?.startsWith(IDENTITY_MISMATCH))) return 'mismatch';
  const settled = spans.find((s) => s.stage === 'permission' && s.detail?.includes(' is in scope'));
  if (!settled) return null;
  return settled.detail!.endsWith(IDENTITY_NAMED) ? 'matched' : 'inherited_or_resolved';
}

function tallyTokens(calls: LlmCall[]): { input: number; output: number; total: number } {
  return calls.reduce(
    (sum, c) => ({
      input: sum.input + (c.promptTokens ?? 0),
      output: sum.output + (c.completionTokens ?? 0),
      total: sum.total + (c.totalTokens ?? 0),
    }),
    { input: 0, output: 0, total: 0 },
  );
}

function llmRun(call: LlmCall, text: (v: string | null | undefined) => string): TraceRun {
  const cost = priceLlmCall(call);
  return {
    name: `${call.provider}.${call.model}`,
    runType: 'llm',
    startedAt: call.startedAt,
    endedAt: call.startedAt + call.durationMs,
    inputs: {
      messages: [
        { role: 'system', content: text(call.system) },
        { role: 'user', content: text(call.user) },
      ],
    },
    outputs: {
      choices: [{ message: { role: 'assistant', content: text(call.completion) }, finish_reason: 'stop' }],
      usage_metadata: {
        input_tokens: call.promptTokens ?? 0,
        output_tokens: call.completionTokens ?? 0,
        total_tokens: call.totalTokens ?? 0,
        input_token_details: {
          cache_read: call.cachedPromptTokens ?? 0,
          ...(call.cacheWriteTokens === undefined ? {} : { cache_creation: call.cacheWriteTokens }),
        },
        ...(cost || billsCacheWrites(call.model) || call.webSearchCalls === null
          ? { input_cost: cost?.inputCost ?? 0, output_cost: cost?.outputCost ?? 0, total_cost: cost?.totalCost ?? 0 }
          : {}),
      },
    },
    metadata: {
      ls_provider: call.provider,
      ls_model_name: call.model,
      ls_model_type: 'chat',
      ls_temperature: call.temperature,
      stage: call.stage,
      pricingVersion: REALTIME_PRICE_VERSION,
      pricingComplete: cost !== null,
      webSearchCalls: call.webSearchCalls === undefined ? 0 : call.webSearchCalls,
      webSearchActions: call.webSearchActions ?? [],
      pricingRates: cost?.rates ?? null,
      cacheWriteTokens: call.cacheWriteTokens ?? null,
      cacheWrite30mTokens: call.cacheWrite30mTokens ?? null,
      cacheWrite12hTokens: call.cacheWrite12hTokens ?? null,
      cacheWriteRates: cost?.cacheWriteRates ?? null,
      cacheWriteCostUsd: cost ? (cost.detail.cacheWrite30m ?? 0) + (cost.detail.cacheWrite12h ?? 0) : null,
      webSearchCostUsd: call.webSearchCalls === null ? null : (call.webSearchCalls ?? 0) * 0.01,
    },
    ...(call.error ? { error: call.error } : {}),
    children: [],
  };
}

// spans carry startedAt so the waterfall is real, and without it the stages are laid end to end from now
export function layOut(spans: StageSpan[]): {
  startedAt: number;
  endedAt: number;
  positions: Array<{ from: number; to: number }>;
} {
  if (spans.length > 0 && spans.every((s) => typeof s.startedAt === 'number')) {
    const positions = spans.map((s) => ({ from: s.startedAt!, to: s.startedAt! + s.durationMs }));
    return {
      startedAt: Math.min(...positions.map((p) => p.from)),
      endedAt: Math.max(...positions.map((p) => p.to)),
      positions,
    };
  }
  const totalMs = spans.reduce((sum, s) => sum + s.durationMs, 0);
  const endedAt = Date.now();
  let cursor = endedAt - totalMs;
  const positions = spans.map((s) => {
    const from = cursor;
    cursor += s.durationMs;
    return { from, to: cursor };
  });
  return { startedAt: endedAt - totalMs, endedAt, positions };
}

// LANGSMITH_TRACE_PAYLOADS=true is the old boolean, kept working as full
export function resolveLevel(env: NodeJS.ProcessEnv = process.env): TraceLevel {
  const raw = (env.LANGSMITH_TRACE_LEVEL ?? '').trim().toLowerCase();
  if (raw === 'full') return 'full';
  if (raw === 'metadata') return 'metadata';
  return env.LANGSMITH_TRACE_PAYLOADS === 'true' ? 'full' : 'metadata';
}
