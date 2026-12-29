import { describe, expect, it } from 'vitest';
import type { LlmCall } from '../src/common/llm-call-log';
import { addCalls, emptyTally, liveCostSummary } from '../src/common/live-cost';

const call = (over: Partial<LlmCall> = {}): LlmCall => ({
  stage: 'answer_gen',
  provider: 'openai',
  model: 'gpt-5.4-mini',
  temperature: 0,
  system: '',
  user: '',
  completion: '',
  promptTokens: 1_000,
  completionTokens: 500,
  totalTokens: 1_500,
  durationMs: 1,
  startedAt: 0,
  ...over,
});

describe('GPT-Live session totals', () => {
  it('charges cached input at the cached rate and adds research search fees, as a Realtime session does', () => {
    const tally = emptyTally();
    addCalls(tally, [
      call({ cachedPromptTokens: 400 }),
      call({
        stage: 'tool',
        model: 'gpt-5.6-sol',
        webSearchCalls: 1,
        promptTokens: 2_000,
        completionTokens: 100,
        totalTokens: 2_100,
        cacheWriteTokens: 0,
      }),
    ]);
    // mini: 600 at $0.75/M + 400 at $0.075/M + 500 at $4.50/M; sol: 2,000 at $4/M + 100 at $20/M + one search at $0.01
    const backend = 0.00045 + 0.00003 + 0.00225 + 0.008 + 0.002 + 0.01;
    const summary = liveCostSummary(0.05, true, tally, true);
    expect(summary).toMatchObject({
      backendCalls: 2,
      backendCachedInputTokens: 400,
      backendWebSearchCalls: 1,
      pricingComplete: true,
      usageComplete: true,
      costGaps: [],
    });
    expect(summary.backendCostUsd).toBeCloseTo(backend, 8);
    expect(summary.sessionCostUsd).toBeCloseTo(0.05 + backend, 8);
  });

  it('gives no session total until it is whole, and says what is missing', () => {
    const tally = emptyTally();
    addCalls(tally, [call({ model: 'mystery-model' }), call({ promptTokens: null, completionTokens: null, totalTokens: null })]);
    expect(liveCostSummary(null, false, tally, false)).toMatchObject({
      backendCostUsd: null,
      sessionCostUsd: null,
      pricingComplete: false,
      usageComplete: false,
      exportComplete: false,
      unpricedBackendModels: ['mystery-model'],
      costGaps: [
        'voice_usage_not_final',
        'voice_unpriced',
        'backend_usage_missing',
        'backend_model_unpriced:mystery-model',
        'export_failed',
      ],
    });
  });
});
