import { describe, it, expect, vi, afterEach } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { RealtimeToolCallRequest, RealtimeTurnReport } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { RealtimeService } from '../src/realtime/realtime.service';
import { voiceToolEvent } from '../src/realtime/realtime.controller';
import { buildVoiceExchangeTrace, REDACTED } from '../src/common/trace-payload';
import type { VoiceExchange } from '../src/common/trace-payload';
import { VoiceExchangeBuffer, complete, onThisClock } from '../src/common/voice-exchanges';
import type { TraceEvent } from '../src/common/telemetry.service';
import { scopeFromToken } from '../src/auth/permission';
import type { LlmCall } from '../src/common/llm-call-log';
import { router } from './support/pipeline';

const ctx = { userId: 'u-priya', entityId: '1002', accounts: 30 };

function turn(over: Partial<RealtimeTurnReport>): RealtimeTurnReport {
  return {
    turnId: randomUUID(),
    exchangeId: 'x1',
    sessionId: 's',
    model: 'gpt-realtime',
    startedAt: 0,
    endedAt: 0,
    status: 'completed',
    failure: null,
    heard: null,
    said: null,
    toolCalls: [],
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
    textDeltas: 0,
    audioDeltas: 0,
    rateLimits: [],
    ...over,
  };
}

const call: LlmCall = {
  stage: 'answer_gen',
  provider: 'openai',
  model: 'gpt-test',
  system: 'brief',
  user: 'the figures',
  completion: 'the answer',
  startedAt: Date.now(),
  durationMs: 5,
  promptTokens: 10,
  completionTokens: 5,
  totalTokens: 15,
  temperature: 0,
} as LlmCall;

// a real lookup through the pipeline, then the two responses either side of it timed around it as the browser would report them
async function spokenBriefing(): Promise<VoiceExchange> {
  const data = new MockDataProvider();
  const cache = new CacheService();
  const realtime = new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
  const body: RealtimeToolCallRequest = {
    sessionId: 's',
    callId: 'c1',
    exchangeId: 'x1',
    name: 'GetCustomerBriefing',
    arguments: { customerName: 'Williams Collective', heard: 'brief me on Williams Collective' },
  };
  const scope = scopeFromToken('priya');
  const t0 = Date.now();
  const outcome = await realtime.executeToolCall(scope, body, randomUUID());
  const lookup = voiceToolEvent(scope, body, 'corr', { ...outcome, llmCalls: [{ ...call, startedAt: Date.now() }] });
  const after = Date.now() + 50;
  return {
    exchangeId: 'x1',
    sessionId: 's',
    ctx,
    turns: [
      turn({
        startedAt: t0 - 400,
        endedAt: t0 - 100,
        heard: 'brief me on Williams Collective',
        toolCalls: [{ callId: 'c1', name: 'GetCustomerBriefing' }],
      }),
      turn({
        startedAt: after,
        endedAt: after + 900,
        said: 'Williams Collective is down on the year.',
        textDeltas: 12,
        rateLimits: [{ name: 'tokens', limit: 40000, remaining: 12480, resetSeconds: 9 }],
      }),
    ],
    lookups: [lookup],
  };
}

describe('a spoken question traced as one run', () => {
  it('lays out the routing response, the pipeline stages and the answering response in order, as a typed question reads', async () => {
    const trace = buildVoiceExchangeTrace(await spokenBriefing(), 'full');
    expect(trace.name).toBe('nudge.question');
    const names = trace.children.map((c) => c.name);
    expect(names[0]).toBe('openai.gpt-realtime');
    expect(names.at(-1)).toBe('openai.gpt-realtime');
    const lookup = trace.children.find((c) => c.name === 'lookup GetCustomerBriefing')!;
    expect(lookup.children.map((c) => c.name)).toEqual(expect.arrayContaining(['classify', 'resolve', 'tool', 'answer_gen', 'validate']));
    expect(trace.inputs.question).toBe('brief me on Williams Collective');
    expect(trace.outputs.spoken).toBe('Williams Collective is down on the year.');
    expect(trace.tags).toEqual(expect.arrayContaining(['channel:voice', 'intent:customer_briefing', 'entity:1002']));
    expect(trace.tags).not.toContain('model-untraced');
    expect((trace.tags ?? []).filter((t) => t.startsWith('entity:'))).toEqual(['entity:1002']);
    // the pipeline's model call hangs under its stage, as on a typed trace
    expect(lookup.children.find((c) => c.name === 'answer_gen')?.children.map((c) => c.name)).toEqual(['openai.gpt-test']);
  });

  it('shows the tool call the spoken model made and the result it was handed to speak', async () => {
    const trace = buildVoiceExchangeTrace(await spokenBriefing(), 'full');
    const [routing] = trace.children;
    const answering = trace.children.at(-1)!;
    const choice = (routing.outputs.choices as { message: { tool_calls: { function: { name: string; arguments: string } }[] } }[])[0];
    expect(choice.message.tool_calls[0].function.name).toBe('GetCustomerBriefing');
    expect(choice.message.tool_calls[0].function.arguments).toContain('GetCustomerBriefing(Williams Collective)');
    const handed = (answering.inputs.messages as { role: string; content: string }[]).find((m) => m.role === 'tool');
    expect(handed?.content).toContain('Williams Collective');
  });

  it('adds up the spoken model and the pipeline in the token total', async () => {
    const trace = buildVoiceExchangeTrace(await spokenBriefing(), 'full');
    expect(trace.metadata.totalTokens).toBe(120 + 120 + 15);
    expect(trace.metadata.tpmRemaining).toBe(12480);
  });

  it('keeps every word and the account out of a metadata level trace', async () => {
    const trace = buildVoiceExchangeTrace(await spokenBriefing(), 'metadata');
    expect(trace.inputs.question).toBe(REDACTED);
    expect(trace.outputs.spoken).toBe(REDACTED);
    expect(trace.outputs.spokenCall).toBe(REDACTED);
    const answering = trace.children.at(-1)!;
    const handed = (answering.inputs.messages as { role: string; content: string }[]).find((m) => m.role === 'tool');
    expect(handed?.content).toBe(REDACTED);
    expect(JSON.stringify(trace)).not.toContain('Williams Collective');
  });

  it('tags a spoken answer with no lookup behind it', () => {
    const trace = buildVoiceExchangeTrace(
      { exchangeId: 'x2', sessionId: 's', ctx, turns: [turn({ heard: 'hi', said: 'Hello.', textDeltas: 3 })], lookups: [] },
      'full',
    );
    expect(trace.tags).toContain('no-tool');
    expect(trace.children.map((c) => c.name)).toEqual(['openai.gpt-realtime']);
  });
});

describe('an exchange is held until the response that spoke the answer has reported', () => {
  afterEach(() => vi.useRealTimers());

  const lookup = {
    exchangeId: 'x1',
    callId: 'c1',
    sessionId: 's',
    correlationId: 'lookup-1',
    userId: ctx.userId,
    entityId: ctx.entityId,
  } as TraceEvent;
  const routing = turn({ startedAt: 1, endedAt: 2, toolCalls: [{ callId: 'c1', name: 'GetCustomerBriefing' }] });
  const answering = turn({ startedAt: 10, endedAt: 12, said: 'done', textDeltas: 2 });

  it('is complete once the call has its lookup and a response has spoken after it', () => {
    const x = (turns: RealtimeTurnReport[], lookups: TraceEvent[]): VoiceExchange => ({
      exchangeId: 'x1',
      sessionId: 's',
      ctx,
      turns,
      lookups,
    });
    expect(complete(x([routing], []))).toBe(false);
    expect(complete(x([routing], [lookup]))).toBe(false);
    // the answering response reported before the one that called, which a reordered post can do
    expect(complete(x([answering], [lookup]))).toBe(false);
    expect(complete(x([routing, answering], [lookup]))).toBe(true);
    expect(complete(x([answering], []))).toBe(true);
  });

  it('hands the whole exchange over once, under the run id every piece was given', () => {
    const flushed: { x: VoiceExchange; id: string }[] = [];
    const buffer = new VoiceExchangeBuffer(
      (x, id) => flushed.push({ x, id }),
      1000,
      10,
      () => 12,
    );
    const ids = [buffer.addTurn(routing, ctx), buffer.addLookup(lookup), buffer.addTurn(answering, ctx)];
    expect(flushed).toHaveLength(1);
    expect(new Set(ids)).toEqual(new Set([flushed[0].id]));
    expect(flushed[0].x.turns).toHaveLength(2);
    expect(flushed[0].x.lookups).toHaveLength(1);
    expect(buffer.size).toBe(0);
  });

  it('sends what it has once nothing has arrived for the idle time', () => {
    vi.useFakeTimers();
    const flushed: VoiceExchange[] = [];
    const buffer = new VoiceExchangeBuffer(
      (x) => flushed.push(x),
      1000,
      10,
      () => 2,
    );
    buffer.addTurn(routing, ctx);
    buffer.addLookup(lookup);
    vi.advanceTimersByTime(999);
    expect(flushed).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(flushed).toHaveLength(1);
  });

  it('sends the oldest held exchange rather than holding more than its ceiling', () => {
    const flushed: string[] = [];
    const buffer = new VoiceExchangeBuffer(
      (x) => flushed.push(x.exchangeId),
      1000,
      2,
      () => 2,
    );
    for (const id of ['a', 'b', 'c']) buffer.addTurn({ ...routing, exchangeId: id }, ctx);
    expect(flushed).toEqual(['a']);
    expect(buffer.size).toBe(2);
    buffer.flushAll();
  });

  it('moves a turn onto this clock only when the browser is more than two seconds out', () => {
    const t = turn({ startedAt: 1_000, endedAt: 2_000 });
    expect(onThisClock(t, 2_500)).toBe(t);
    expect(onThisClock(t, 12_000)).toMatchObject({ startedAt: 11_000, endedAt: 12_000 });
  });

  it('joins late usage to the published run and ignores repeated delivery', () => {
    vi.useFakeTimers();
    const flushed: { x: VoiceExchange; id: string }[] = [];
    let receivedAt = 12;
    const buffer = new VoiceExchangeBuffer(
      (x, id) => flushed.push({ x, id }),
      1000,
      10,
      () => receivedAt,
    );
    const id = buffer.addLookup(lookup);
    vi.advanceTimersByTime(1000);
    expect(complete(flushed[0].x)).toBe(false);
    expect(buffer.addTurn(answering, ctx)).toBe(id);
    receivedAt += 10_000;
    expect(buffer.addTurn(routing, ctx)).toBe(id);
    expect(complete(flushed.at(-1)!.x)).toBe(true);
    expect(flushed[0].x.turns).toHaveLength(0);
    const count = flushed.length;
    buffer.addTurn(routing, ctx);
    buffer.addLookup(lookup);
    expect(flushed).toHaveLength(count);
    expect(new Set(flushed.map((f) => f.id))).toEqual(new Set([id]));
  });

  it('keeps matching client ids apart across signed users, entities and sessions', () => {
    const buffer = new VoiceExchangeBuffer(
      () => {},
      1000,
      10,
      () => 12,
    );
    const ids = [
      buffer.addTurn(answering, ctx),
      buffer.addTurn(answering, { ...ctx, userId: 'someone-else' }),
      buffer.addTurn(answering, { ...ctx, entityId: 'another-entity' }),
      buffer.addTurn({ ...answering, sessionId: 'another-session' }, ctx),
    ];
    expect(new Set(ids).size).toBe(4);
    buffer.flushAll();
  });

  it('does not treat a billed heads-up as the answer or a turn without usage as complete', () => {
    const x: VoiceExchange = {
      exchangeId: 'x1',
      sessionId: 's',
      ctx,
      turns: [routing, { ...answering, purpose: 'heads_up' }],
      lookups: [lookup],
    };
    expect(complete(x)).toBe(false);
    expect(complete({ ...x, turns: [routing, { ...answering, usage: null }] })).toBe(false);
  });
});
