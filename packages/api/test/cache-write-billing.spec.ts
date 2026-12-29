import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectLlmCalls } from '../src/common/llm-call-log';
import type { LlmCall } from '../src/common/llm-call-log';
import { priceLlmCall } from '../src/common/realtime-pricing';
import { buildTrace } from '../src/common/trace-payload';
import { OpenAiResearchProvider } from '../src/research/openai-research.provider';

const call: LlmCall = {
  provider: 'openai',
  model: 'gpt-5.6-sol',
  stage: 'tool',
  temperature: 0,
  system: '',
  user: '',
  completion: '',
  startedAt: 0,
  durationMs: 1,
  promptTokens: 10000,
  cachedPromptTokens: 2000,
  completionTokens: 1000,
  totalTokens: 11000,
  cacheWriteTokens: 5000,
  cacheWrite30mTokens: 3000,
  cacheWrite12hTokens: 2000,
};
afterEach(() => vi.unstubAllGlobals());

describe('research cache-write billing', () => {
  it('charges ordinary input, reads and each write lifetime once', () => {
    const cost = priceLlmCall(call)!;
    // 3,000 ordinary at $4/M + 2,000 reads at $0.40/M + 3,000 writes at $5/M + 2,000 writes at $10/M + 1,000 output at $20/M.
    expect(cost.totalCost).toBeCloseTo(0.0678, 10);
    expect(cost.detail).toMatchObject({
      inputTextTokens: 3000,
      cachedInputTokens: 2000,
      cacheWrite30mTokens: 3000,
      cacheWrite12hTokens: 2000,
    });
    expect(cost.cacheWriteRates).toEqual({ ttl30m: 5, ttl12h: 10 });
    expect(priceLlmCall({ ...call, cacheWrite30mTokens: 5000, cacheWrite12hTokens: 0 })?.totalCost).toBeCloseTo(0.0578, 10);
    expect(priceLlmCall({ ...call, cacheWrite30mTokens: undefined })?.totalCost).toBeCloseTo(0.0678, 10);
  });

  it.each([
    { cacheWriteTokens: undefined },
    { cacheWriteTokens: -1 },
    { cacheWriteTokens: 1.5 },
    { cacheWrite30mTokens: 4000 },
    { cacheWrite12hTokens: Infinity },
    { cacheWriteTokens: 9000, cacheWrite30mTokens: 9000, cacheWrite12hTokens: 0 },
    { cacheWrite30mTokens: undefined, cacheWrite12hTokens: undefined },
  ])('refuses unknown or inconsistent write usage: %j', (over) => {
    expect(priceLlmCall({ ...call, ...over })).toBeNull();
  });

  it('accepts explicit zero writes without a split, but does not invent missing writes', () => {
    expect(
      priceLlmCall({ ...call, cacheWriteTokens: 0, cacheWrite30mTokens: undefined, cacheWrite12hTokens: undefined })?.totalCost,
    ).toBeCloseTo(0.0528, 10);
    expect(priceLlmCall({ ...call, model: 'gpt-5.4-mini' })?.totalCost).toBeCloseTo(0.01065, 10);
    expect(priceLlmCall({ ...call, promptTokens: 300000, totalTokens: 301000 })?.totalCost).toBeCloseTo(2.4456, 10);
  });

  it.each(['look', 'explain'] as const)('retains provider write counts and lifetimes through %s', async (method) => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          JSON.stringify({
            model: 'gpt-5.6-sol',
            output: [],
            tool_usage: { web_search: { num_requests: 0 } },
            usage: {
              input_tokens: 10000,
              output_tokens: 1000,
              total_tokens: 11000,
              input_tokens_details: {
                cached_tokens: 2000,
                cache_write_tokens: 5000,
                cache_write_tokens_details: { ttl_30m_tokens: 3000, ttl_12h_tokens: 2000 },
              },
            },
          }),
        ),
    );
    const provider = new OpenAiResearchProvider({ apiKey: 'test', model: 'gpt-5.6-sol' });
    const { calls } = await collectLlmCalls<unknown>(() =>
      method === 'look'
        ? provider.look({ subject: 'Example', question: 'What is it?', needs: 'technical' })
        : provider.explain({ question: 'What is it?' }),
    );
    expect(calls[0]).toMatchObject({ cacheWriteTokens: 5000, cacheWrite30mTokens: 3000, cacheWrite12hTokens: 2000 });
    expect(priceLlmCall(calls[0])?.totalCost).toBeCloseTo(0.0678, 10);
  });

  it('uses the request default only when the provider reports writes without a lifetime split', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          JSON.stringify({
            model: 'gpt-5.6-sol',
            output: [],
            tool_usage: { web_search: { num_requests: 0 } },
            usage: {
              input_tokens: 10000,
              output_tokens: 1000,
              total_tokens: 11000,
              input_tokens_details: { cached_tokens: 2000, cache_write_tokens: 5000 },
            },
          }),
        ),
    );
    const provider = new OpenAiResearchProvider({ apiKey: 'test', model: 'gpt-5.6-sol' });
    const { calls } = await collectLlmCalls(() => provider.explain({ question: 'What is it?' }));
    expect(calls[0]).toMatchObject({ cacheWriteTokens: 5000, cacheWrite30mTokens: 5000, cacheWrite12hTokens: 0 });
    expect(priceLlmCall(calls[0])?.totalCost).toBeCloseTo(0.0578, 10);
  });

  it('keeps auditable write usage and blocks automatic guessed pricing when usage is missing', () => {
    const event = {
      correlationId: 'c',
      sessionId: 's',
      channel: 'voice' as const,
      userId: 'rep',
      outcome: 'answered',
      question: '',
      spans: [],
    };
    const trace = buildTrace({ ...event, llmCalls: [call] }, 'metadata');
    expect(trace.children[0].metadata).toMatchObject({
      cacheWriteTokens: 5000,
      cacheWrite30mTokens: 3000,
      cacheWrite12hTokens: 2000,
      cacheWriteRates: { ttl30m: 5, ttl12h: 10 },
      cacheWriteCostUsd: 0.035,
    });
    const unknown = buildTrace({ ...event, llmCalls: [{ ...call, cacheWriteTokens: undefined }] }, 'metadata');
    expect(unknown.metadata.pricingComplete).toBe(false);
    expect(unknown.children[0].outputs.usage_metadata).toMatchObject({ input_cost: 0, output_cost: 0, total_cost: 0 });
  });
});
