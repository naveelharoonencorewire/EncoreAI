import { describe, it, expect } from 'vitest';
import type { RealtimeTurnReport } from '@nudge/shared';
import { buildVoiceTurnTrace, REDACTED } from '../src/common/trace-payload';

// the realtime model answers the browser directly, so a spoken turn's cost exists nowhere on the server unless the browser reports it
const T0 = 1_755_000_000_000;

function turn(overrides: Partial<RealtimeTurnReport> = {}): RealtimeTurnReport {
  return {
    turnId: 'turn-1',
    sessionId: 'sess-1',
    model: 'gpt-realtime',
    startedAt: T0,
    endedAt: T0 + 1400,
    status: 'completed',
    failure: null,
    heard: 'what were Amada Marvel sales last year',
    said: 'AMADA MARVEL INC, annual sales $785,089.',
    toolCalls: [{ callId: 'c1', name: 'GetRevenueSummary' }],
    usage: {
      inputTokens: 6286,
      outputTokens: 210,
      totalTokens: 6496,
      cachedInputTokens: 6100,
      inputTextTokens: 5900,
      inputAudioTokens: 386,
      outputTextTokens: 60,
      outputAudioTokens: 150,
    },
    firstTextMs: 190,
    firstAudioMs: 210,
    textDeltas: 21,
    audioDeltas: 0,
    rateLimits: [{ name: 'tokens', limit: 40000, remaining: 12480, resetSeconds: 9 }],
    ...overrides,
  };
}

const ctx = { userId: 'u-marcus', entityId: '1002', accounts: 30 };

describe('a spoken turn becomes a trace of its own', () => {
  it('hangs an llm child off it, which is the only thing LangSmith will price', () => {
    const t = buildVoiceTurnTrace(turn(), 'full', ctx);
    expect(t.children).toHaveLength(1);
    const model = t.children[0];
    expect(model.runType).toBe('llm');
    expect(model.name).toBe('openai.gpt-realtime');
    expect(model.outputs.usage_metadata).toMatchObject({
      input_tokens: 6286,
      output_tokens: 210,
      total_tokens: 6496,
    });
  });

  it('carries the tokens on the turn as well, so the spend reads without opening a child', () => {
    const m = buildVoiceTurnTrace(turn(), 'full', ctx).metadata;
    expect(m.totalTokens).toBe(6496);
    // billed at a tenth and still counted in full against the ceiling, which is why caching does not fix the rate limit
    expect(m.cachedInputTokens).toBe(6100);
  });

  it('carries what was left of the minute, which is what a refusal is about to be caused by', () => {
    const m = buildVoiceTurnTrace(turn(), 'full', ctx).metadata;
    expect(m.tpmLimit).toBe(40000);
    expect(m.tpmRemaining).toBe(12480);
  });

  it('has no llm child when the response failed before it produced any usage', () => {
    const t = buildVoiceTurnTrace(turn({ usage: null }), 'full', ctx);
    expect(t.children).toHaveLength(0);
    expect(t.metadata.totalTokens).toBe(0);
  });
});

describe('a turn that said nothing says so', () => {
  const silent = turn({ textDeltas: 0, toolCalls: [], said: null, status: 'failed', failure: 'tokens / rate_limit_exceeded' });

  it('marks it silent and tags it, so the real ones are not buried', () => {
    const t = buildVoiceTurnTrace(silent, 'full', ctx);
    expect(t.metadata.silent).toBe(true);
    expect(t.tags).toContain('silent');
    expect(t.tags).toContain('failed');
  });

  it('puts the reason on the error field, which is what marks a run red', () => {
    expect(buildVoiceTurnTrace(silent, 'full', ctx).error).toContain('rate_limit_exceeded');
  });

  it('does not mark a turn silent for only calling a tool, which is silent by design', () => {
    const t = buildVoiceTurnTrace(turn({ textDeltas: 0, said: null }), 'full', ctx);
    expect(t.metadata.silent).toBe(false);
    expect(t.tags).not.toContain('silent');
  });
});

describe('a spoken turn follows the same redaction rule as a typed one', () => {
  it('carries what was heard and said at full', () => {
    const t = buildVoiceTurnTrace(turn(), 'full', ctx);
    expect(t.inputs.heard).toContain('Amada Marvel');
    expect(t.outputs.said).toContain('785,089');
  });

  it('redacts both at metadata, since one is the rep speaking and the other has their figures in it', () => {
    const t = buildVoiceTurnTrace(turn(), 'metadata', ctx);
    expect(t.inputs.heard).toBe(REDACTED);
    expect(t.outputs.said).toBe(REDACTED);
    expect(t.children[0].inputs.messages).toEqual([{ role: 'user', content: REDACTED }]);
  });

  it('still carries the counts and the timings at metadata, none of which names anybody', () => {
    const m = buildVoiceTurnTrace(turn(), 'metadata', ctx).metadata;
    expect(m.totalTokens).toBe(6496);
    expect(m.firstTextMs).toBe(190);
    expect(m.entity).toBe('1002');
    expect(m.toolCalls).toEqual(['GetRevenueSummary']);
  });

  // OpenAI's own words about its own refusal, which is why it is not treated as customer text
  it('keeps the failure reason readable at metadata, which is where a silence gets diagnosed', () => {
    const t = buildVoiceTurnTrace(turn({ failure: 'tokens / rate_limit_exceeded' }), 'metadata', ctx);
    expect(t.error).toContain('rate_limit_exceeded');
  });
});
