import { describe, it, expect } from 'vitest';
import type { StageSpan } from '@nudge/shared';
import { buildTrace, layOut, resolveLevel, REDACTED } from '../src/common/trace-payload';
import type { TraceRun } from '../src/common/trace-payload';
import type { LlmCall } from '../src/common/llm-call-log';
import type { TraceEvent } from '../src/common/telemetry.service';

const T0 = 1_753_000_000_000;

function span(stage: StageSpan['stage'], startedAt: number, durationMs: number, rest: Partial<StageSpan> = {}): StageSpan {
  return { correlationId: 'c1', stage, startedAt, durationMs, status: 'ok', ...rest };
}

const classifyCall: LlmCall = {
  stage: 'classify',
  provider: 'openai',
  model: 'gpt-4o-mini',
  temperature: 0,
  system: 'You route a sales rep question.',
  user: 'Active customer: Williams Collective.\nUser: what is their gross margin',
  completion: '{"intent":"pricing"}',
  promptTokens: 412,
  completionTokens: 18,
  totalTokens: 430,
  durationMs: 300,
  startedAt: T0 + 10,
};

const answerCall: LlmCall = {
  ...classifyCall,
  stage: 'answer_gen',
  model: 'gpt-4o',
  temperature: 0.2,
  system: 'You voice approved analytics.',
  user: 'Customer: Williams Collective\nWhispers:\n- Gross margin is 11.5%',
  completion: '{"spoken":"Their margin is 11.5%"}',
  startedAt: T0 + 900,
  durationMs: 700,
};

function event(overrides: Partial<TraceEvent> = {}): TraceEvent {
  return {
    correlationId: 'c1',
    outcome: 'answered',
    channel: 'text',
    question: 'what is their gross margin',
    userId: 'dana',
    sessionId: 's1',
    intent: 'pricing',
    tool: 'GetWhispersByCategory',
    customerName: 'Williams Collective',
    spoken: 'Their gross margin is 11.5%.',
    written: 'Their gross margin is 11.5%.',
    asOf: 'June 2025',
    spans: [
      span('classify', T0, 320, { detail: 'intent pricing (confidence 0.9), customer "Williams Collective"' }),
      span('resolve', T0 + 330, 40),
      span('permission', T0 + 380, 0, { detail: 'cust_id 1 is in scope' }),
      span('tool', T0 + 390, 500, { detail: 'GetWhispersByCategory category=Pricing, 3 whispers after feed stripping, as of June 2025' }),
      span('answer_gen', T0 + 900, 700),
      span('validate', T0 + 1600, 0),
    ],
    llmCalls: [classifyCall, answerCall],
    ...overrides,
  };
}

// every string anywhere in the tree, so a leak cannot hide in a nested field
function allStrings(node: TraceRun): string[] {
  const out: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(node.inputs);
  walk(node.outputs);
  walk(node.metadata);
  if (node.error) out.push(node.error);
  node.children.forEach((c) => out.push(...allStrings(c)));
  return out;
}

describe('the metadata level lets no customer text leave the estate', () => {
  // "nothing leaks unless it is switched on" has to be provable without a network call, over the whole tree
  const strings = allStrings(buildTrace(event(), 'metadata'));

  it.each([
    ['the question', 'what is their gross margin'],
    ['the spoken answer', 'Their gross margin is 11.5%.'],
    ['the account name', 'Williams Collective'],
    ['the figure itself', '11.5%'],
    ['the classify prompt', 'You route a sales rep question.'],
    ['the answer prompt', 'You voice approved analytics.'],
    ['the model completion', '{"spoken":"Their margin is 11.5%"}'],
    ['a stage detail that quotes a category', 'category=Pricing'],
  ])('does not carry %s', (_label, secret) => {
    expect(strings.some((s) => s.includes(secret))).toBe(false);
  });

  it('still carries the structure that makes a trace worth having', () => {
    const trace = buildTrace(event(), 'metadata');
    expect(trace.tags).toContain('intent:pricing');
    expect(trace.tags).toContain('outcome:answered');
    expect(trace.tags).toContain('user:dana');
    expect(trace.outputs.outcome).toBe('answered');
    expect(trace.metadata.traceLevel).toBe('metadata');
    expect(trace.children.map((c) => c.name)).toEqual(['classify', 'resolve', 'permission', 'tool', 'answer_gen', 'validate']);
  });

  it('still carries model, timing and token counts, which are not customer data', () => {
    const llm = buildTrace(event(), 'metadata').children[0].children[0];
    expect(llm.runType).toBe('llm');
    expect(llm.metadata.ls_model_name).toBe('gpt-4o-mini');
    expect(llm.outputs.usage_metadata).toMatchObject({
      input_tokens: 412,
      output_tokens: 18,
      total_tokens: 430,
      input_token_details: { cache_read: 0 },
    });
    expect(llm.endedAt - llm.startedAt).toBe(300);
  });
});

describe('the full level carries what a human needs to read a trace', () => {
  const trace = buildTrace(event(), 'full');

  it('carries the question and the answer', () => {
    expect(trace.inputs.question).toBe('what is their gross margin');
    expect(trace.outputs.spoken).toBe('Their gross margin is 11.5%.');
    expect(trace.metadata.customer).toBe('Williams Collective');
  });

  it('carries the real prompt and completion of each model call', () => {
    const classify = trace.children[0].children[0];
    expect(classify.inputs).toEqual({
      messages: [
        { role: 'system', content: 'You route a sales rep question.' },
        { role: 'user', content: classifyCall.user },
      ],
    });
    expect((classify.outputs.choices as Array<{ message: { content: string } }>)[0].message.content).toBe('{"intent":"pricing"}');
  });

  it('hangs each model call under the stage that made it', () => {
    const byStage = Object.fromEntries(trace.children.map((c) => [c.name, c.children.length]));
    expect(byStage).toMatchObject({ classify: 1, answer_gen: 1, resolve: 0, tool: 0, validate: 0 });
  });

  it('never redacts anything', () => {
    expect(allStrings(trace).some((s) => s.includes(REDACTED))).toBe(false);
  });
});

describe('failures look like failures', () => {
  it('sets the error field on the failed stage and on the root', () => {
    const trace = buildTrace(
      event({
        outcome: 'error',
        spans: [
          span('classify', T0, 12),
          span('tool', T0 + 12, 5000, { status: 'error', detail: 'Failed to connect to db.internal:1433' }),
        ],
        llmCalls: [],
      }),
      'full',
    );
    // without this the run posts green and the trace reads as a normal answer, which is exactly the case a trace exists to surface
    expect(trace.children[1].error).toContain('Failed to connect');
    expect(trace.error).toContain('Failed to connect');
    expect(trace.children[0].error).toBeUndefined();
  });

  it('reports a model failure on the llm run itself', () => {
    const trace = buildTrace(event({ llmCalls: [{ ...classifyCall, completion: '', error: '429 rate limit' }] }), 'metadata');
    expect(trace.children[0].children[0].error).toBe('429 rate limit');
  });

  it('keeps a stage error visible at metadata level, redacted', () => {
    // an error still marks the run failed with the level down, or a metadata-level project under-reports its own error rate
    const trace = buildTrace(
      event({ spans: [span('tool', T0, 10, { status: 'error', detail: 'Failed to connect to db.internal' })], llmCalls: [] }),
      'metadata',
    );
    expect(trace.children[0].error).toBe(REDACTED);
    expect(trace.children[0].error).not.toContain('db.internal');
  });
});

describe('stages are laid out on the real clock', () => {
  it('uses startedAt, so a gap between stages shows as a gap', () => {
    const { startedAt, endedAt, positions } = layOut([span('classify', T0, 100), span('tool', T0 + 900, 200)]);
    expect(startedAt).toBe(T0);
    expect(endedAt).toBe(T0 + 1100);
    expect(positions[1].from - positions[0].to).toBe(800);
  });

  it('falls back to an end-to-end layout when any span predates startedAt', () => {
    const { positions } = layOut([
      { correlationId: 'c', stage: 'classify', durationMs: 100, status: 'ok' },
      { correlationId: 'c', stage: 'tool', durationMs: 200, status: 'ok' },
    ]);
    // the durations stay honest and only the positions are reconstructed, so the stages sit flush against each other
    expect(positions[1].from).toBe(positions[0].to);
    expect(positions[1].to - positions[1].from).toBe(200);
  });
});

describe('the trace level is resolved from the environment', () => {
  it.each([
    [{}, 'metadata'],
    [{ LANGSMITH_TRACE_LEVEL: 'full' }, 'full'],
    [{ LANGSMITH_TRACE_LEVEL: 'FULL' }, 'full'],
    [{ LANGSMITH_TRACE_LEVEL: 'metadata' }, 'metadata'],
    // the old boolean stays honoured so an existing .env keeps working
    [{ LANGSMITH_TRACE_PAYLOADS: 'true' }, 'full'],
    // an explicit level beats the old boolean
    [{ LANGSMITH_TRACE_LEVEL: 'metadata', LANGSMITH_TRACE_PAYLOADS: 'true' }, 'metadata'],
    [{ LANGSMITH_TRACE_LEVEL: 'nonsense' }, 'metadata'],
  ])('%o resolves to %s', (env, expected) => {
    expect(resolveLevel(env as NodeJS.ProcessEnv)).toBe(expected);
  });
});

describe('what a trace carries beyond the stages', () => {
  const full = () => buildTrace(event({ entityId: '1002', accounts: 30, assigned: 31, figures: 5, custId: 159524 }), 'full');
  const meta = () => buildTrace(event({ entityId: '1002', accounts: 30, assigned: 31, figures: 5, custId: 159524 }), 'metadata');

  it('totals the tokens the question spent, matching the sum of its model calls', () => {
    const m = full().metadata;
    expect(m.inputTokens).toBe(classifyCall.promptTokens! + answerCall.promptTokens!);
    expect(m.outputTokens).toBe(classifyCall.completionTokens! + answerCall.completionTokens!);
    expect(m.totalTokens).toBe(classifyCall.totalTokens! + answerCall.totalTokens!);
  });

  it.each(['entity', 'accounts', 'assigned', 'figures'])('carries %s at both levels, since a count names nobody', (key) => {
    expect(full().metadata[key]).not.toBe(REDACTED);
    expect(meta().metadata[key]).toEqual(full().metadata[key]);
  });

  it('carries the account id at full and redacts it at metadata, the same as the name', () => {
    expect(full().metadata.custId).toBe(159524);
    expect(meta().metadata.custId).toBe(REDACTED);
  });

  it('tags the distributor so one customer of theirs can be read apart from another', () => {
    expect(full().tags).toContain('entity:1002');
  });

  it('leaves the account id null rather than redacting nothing at all', () => {
    expect(buildTrace(event({ custId: null }), 'metadata').metadata.custId).toBeNull();
  });
});

describe('a voice turn says why it has no cost', () => {
  it('marks the model untraced when voice answered without this process calling one', () => {
    const t = buildTrace(event({ channel: 'voice', llmCalls: [] }), 'full');
    expect(t.metadata.modelUntraced).toBe(true);
    expect(t.metadata.totalTokens).toBe(0);
    expect(t.tags).toContain('model-untraced');
  });

  it('does not mark a typed turn that really did call a model', () => {
    const t = buildTrace(event(), 'full');
    expect(t.metadata.modelUntraced).toBe(false);
    expect(t.tags).not.toContain('model-untraced');
  });

  it('does not mark a voice turn that did call one, since then the cost is real', () => {
    const t = buildTrace(event({ channel: 'voice' }), 'full');
    expect(t.metadata.modelUntraced).toBe(false);
  });
});

describe('a failed run can be filtered for', () => {
  it('tags a run whose stage errored', () => {
    const t = buildTrace(event({ spans: [span('tool', T0, 5, { status: 'error', detail: 'boom' })] }), 'full');
    expect(t.tags).toContain('failed');
  });

  it('leaves a clean run untagged', () => {
    expect(buildTrace(event(), 'full').tags).not.toContain('failed');
  });
});
