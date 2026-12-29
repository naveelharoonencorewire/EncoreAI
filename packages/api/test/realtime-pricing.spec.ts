import { describe, it, expect } from 'vitest';
import type { RealtimeUsage } from '@nudge/shared';
import { billsCacheWrites, costFor, liveRateFrom, priceLlmCall, priceTurn, ratesFor } from '../src/common/realtime-pricing';
import { buildVoiceTurnTrace } from '../src/common/trace-payload';

const RATES = ratesFor('gpt-realtime-2.1')!;

describe('GPT-Live duration pricing configuration', () => {
  it.each(['-1', 'NaN', 'Infinity', 'not a rate'])('leaves an invalid rate unpriced: %s', (value) => {
    expect(liveRateFrom({ NUDGE_LIVE_PRICE_PER_MINUTE: value })).toBeNull();
  });
  it.each(['', ' '])('uses the published $0.05 when compose passes the rate blank: %j', (value) => {
    expect(liveRateFrom({ NUDGE_LIVE_PRICE_PER_MINUTE: value })).toBe(0.05);
  });
  it('accepts an explicit rate, including zero', () => {
    expect(liveRateFrom({ NUDGE_LIVE_PRICE_PER_MINUTE: '0.05' })).toBe(0.05);
    expect(liveRateFrom({ NUDGE_LIVE_PRICE_PER_MINUTE: '0' })).toBe(0);
    expect(liveRateFrom({})).toBe(0.05);
  });
});

function usage(overrides: Partial<RealtimeUsage> = {}): RealtimeUsage {
  return {
    inputTokens: 1_000_000,
    outputTokens: 200_000,
    totalTokens: 1_200_000,
    cachedInputTokens: 600_000,
    cachedInputTextTokens: 600_000,
    cachedInputAudioTokens: 0,
    inputTextTokens: 900_000,
    inputAudioTokens: 100_000,
    outputTextTokens: 150_000,
    outputAudioTokens: 50_000,
    ...overrides,
  };
}

describe('model-specific published pricing', () => {
  it('uses $24 for 2.1 text output and $16 only for the original model', () => {
    expect(RATES).toEqual({ inputText: 4, inputAudio: 32, cachedInput: 0.4, outputText: 24, outputAudio: 64 });
    expect(ratesFor('gpt-realtime')?.outputText).toBe(16);
    expect(ratesFor('unknown')).toBeNull();
    expect(ratesFor(null)).toBeNull();
  });
  it('counts cached audio once, using the provider split', () => {
    const cost = priceTurn(usage({ cachedInputTextTokens: 500_000, cachedInputAudioTokens: 100_000 }), RATES)!;
    expect(cost.detail.inputTextTokens).toBe(400_000);
    expect(cost.detail.inputAudioTokens).toBe(0);
    expect(cost.inputCost).toBeCloseTo(1.84);
    expect(cost.outputCost).toBeCloseTo(6.8);
    expect(cost.totalCost).toBeCloseTo(8.64);
  });
  it('matches independent arithmetic for mixed text, audio and cached text', () => {
    const cost = priceTurn(usage(), RATES)!;
    expect(cost.inputCost).toBeCloseTo(0.3 * 4 + 0.1 * 32 + 0.6 * 0.4);
    expect(cost.outputCost).toBeCloseTo(0.15 * 24 + 0.05 * 64);
    expect(cost.totalCost).toBeCloseTo(11.44);
  });
  it('derives a missing cached modality exactly when the other modality and total are present', () => {
    const u = usage({ cachedInputAudioTokens: 100_000, cachedInputTextTokens: undefined });
    expect(priceTurn(u, RATES)?.detail.cachedInputTextTokens).toBe(500_000);
    expect(priceTurn(usage({ cachedInputAudioTokens: undefined }), RATES)?.detail.cachedInputAudioTokens).toBe(0);
  });
  it.each([
    { cachedInputTextTokens: undefined, cachedInputAudioTokens: undefined },
    { cachedInputAudioTokens: 100_001 },
    { inputAudioTokens: -1 },
    { cachedInputTokens: Infinity },
    { totalTokens: 1 },
    { outputTextTokens: 1 },
    { inputImageTokens: 1 },
  ])('leaves ambiguous or inconsistent usage unpriced: %j', (overrides) => {
    expect(priceTurn(usage(overrides), RATES)).toBeNull();
  });
  it('prices zero usage and uncached older reports without inventing a cache split', () => {
    const zero = usage({
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      cachedInputTokens: 0,
      cachedInputTextTokens: undefined,
      cachedInputAudioTokens: undefined,
      inputTextTokens: 0,
      inputAudioTokens: 0,
      outputTextTokens: 0,
      outputAudioTokens: 0,
    });
    expect(priceTurn(zero, RATES)?.totalCost).toBe(0);
  });
  it('refuses to reconstruct the recorded 11:27 response after its cache split was discarded', () => {
    const recorded = usage({
      inputTokens: 17846,
      inputTextTokens: 17558,
      inputAudioTokens: 288,
      cachedInputTokens: 17728,
      cachedInputTextTokens: undefined,
      cachedInputAudioTokens: undefined,
      outputTokens: 20,
      outputTextTokens: 20,
      outputAudioTokens: 0,
      totalTokens: 17866,
    });
    expect(priceTurn(recorded, RATES)).toBeNull();
    // Synthetic cache split for the same token totals: no audio is charged twice.
    expect(priceTurn({ ...recorded, cachedInputTextTokens: 17558, cachedInputAudioTokens: 170 }, RATES)?.totalCost).toBeCloseTo(0.0113472);
  });
  it('prices provider-reported transcription duration separately from the Realtime model', () => {
    expect(costFor('gpt-transcribe', usage({ audioSeconds: 30 }))?.totalCost).toBeCloseTo(0.00225);
    expect(costFor('gpt-transcribe', usage())).toBeNull();
    expect(costFor('unrecognized-transcriber', usage({ audioSeconds: 30 }))).toBeNull();
    expect(costFor('gpt-transcribe', usage({ audioSeconds: -1 }))).toBeNull();
  });
});

describe('LangSmith billing fields', () => {
  const turn = {
    turnId: 't',
    sessionId: 's',
    model: 'gpt-realtime-2.1',
    startedAt: 1,
    endedAt: 2,
    status: 'completed',
    failure: null,
    heard: 'x',
    said: 'y',
    toolCalls: [],
    usage: usage(),
    firstTextMs: null,
    firstAudioMs: null,
    textDeltas: 1,
    audioDeltas: 1,
    rateLimits: [],
  };
  const ctx = { userId: 'rep', entityId: '1004', accounts: 1 };
  it('keeps the complete provider token breakdown and applied rates for later audits', () => {
    const trace = buildVoiceTurnTrace(turn, 'metadata', ctx);
    expect(trace.metadata).toMatchObject({ pricingComplete: true, pricingRates: { outputText: 24 } });
    expect(trace.metadata.costUsd).toBeCloseTo(11.44);
    expect(trace.children[0].metadata.providerUsage).toEqual(usage());
    expect(trace.children[0].outputs.usage_metadata).toMatchObject({
      input_token_details: { audio: 100000, text: 300000, cache_read: 600000 },
      output_token_details: { text: 150000, audio: 50000 },
    });
    expect((trace.children[0].outputs.usage_metadata as { total_cost: number }).total_cost).toBeCloseTo(11.44);
  });
  it('marks missing pricing explicitly', () => {
    const trace = buildVoiceTurnTrace(turn, 'metadata', ctx, null);
    expect(trace.metadata).toMatchObject({ costUsd: null, pricingComplete: false });
  });
});

describe('research model pricing', () => {
  it('prices gpt-5.6-sol research, its dated snapshots, and the web-search fee on top', () => {
    expect(ratesFor('gpt-5.6-sol')).toMatchObject({ inputText: 4, cachedInput: 0.4, outputText: 20 });
    expect(ratesFor('gpt-5.6-sol-2026-07-09')).toEqual(ratesFor('gpt-5.6-sol'));
    expect(ratesFor('gpt-5.6-sol-pro')).toBeNull();
    const cost = priceLlmCall({
      stage: 'tool',
      provider: 'openai',
      model: 'gpt-5.6-sol',
      temperature: 0,
      system: '',
      user: '',
      completion: '',
      promptTokens: 10_000,
      completionTokens: 1_000,
      totalTokens: 11_000,
      cachedPromptTokens: 4_000,
      cacheWriteTokens: 0,
      webSearchCalls: 2,
      durationMs: 1,
      startedAt: 0,
    });
    // 6,000 at $4/M, 4,000 cached at $0.40/M, 1,000 out at $20/M, and two searches at $10 per 1,000
    expect(cost?.totalCost).toBeCloseTo(0.024 + 0.0016 + 0.02 + 0.02, 10);
  });
  it('prices gpt-5.6-luna, the default research model, with its cache writes and the web-search fee', () => {
    expect(ratesFor('gpt-5.6-luna')).toMatchObject({ inputText: 0.2, cachedInput: 0.02, outputText: 1.2 });
    expect(ratesFor('gpt-5.6-luna-2026-07-09')).toEqual(ratesFor('gpt-5.6-luna'));
    expect(ratesFor('gpt-5.6-luna-pro')).toBeNull();
    expect(billsCacheWrites('gpt-5.6-luna')).toBe(true);
    const cost = priceLlmCall({
      stage: 'tool',
      provider: 'openai',
      model: 'gpt-5.6-luna',
      temperature: 0,
      system: '',
      user: '',
      completion: '',
      promptTokens: 10_000,
      completionTokens: 1_000,
      totalTokens: 11_000,
      cachedPromptTokens: 4_000,
      cacheWriteTokens: 2_000,
      cacheWrite30mTokens: 2_000,
      webSearchCalls: 1,
      durationMs: 1,
      startedAt: 0,
    });
    // 4,000 at $0.20/M, 4,000 cached at $0.02/M, 2,000 written at 1.25 x $0.20/M, 1,000 out at $1.20/M, and one search at $10 per 1,000
    expect(cost?.totalCost).toBeCloseTo(0.0008 + 0.00008 + 0.0005 + 0.0012 + 0.01, 10);
  });
});
