import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectLlmCalls } from '../src/common/llm-call-log';
import type { LlmCall } from '../src/common/llm-call-log';
import { priceLlmCall } from '../src/common/realtime-pricing';
import { OpenAiResearchProvider } from '../src/research/openai-research.provider';

const call: LlmCall = {
  stage: 'tool',
  provider: 'openai',
  model: 'gpt-5.4-mini',
  temperature: 0,
  system: '',
  user: '',
  completion: '',
  promptTokens: 1000,
  cachedPromptTokens: 800,
  completionTokens: 100,
  totalTokens: 1100,
  webSearchCalls: 2,
  startedAt: 0,
  durationMs: 1,
};
afterEach(() => vi.unstubAllGlobals());

describe('backend costs within a voice session', () => {
  it('counts cached model input and web-search fees once', () => {
    const cost = priceLlmCall(call)!;
    expect(cost.inputCost).toBeCloseTo((200 * 0.75 + 800 * 0.075) / 1_000_000 + 0.02);
    expect(cost.outputCost).toBeCloseTo((100 * 4.5) / 1_000_000);
    expect(cost.totalCost).toBeCloseTo(0.02066);
  });
  it('marks missing usage and unknown model prices unpriced', () => {
    expect(priceLlmCall({ ...call, promptTokens: null })).toBeNull();
    expect(priceLlmCall({ ...call, model: 'unknown' })).toBeNull();
    expect(priceLlmCall({ ...call, cachedPromptTokens: 1001 })).toBeNull();
  });
  it('uses the published GPT-5.4 long-context multipliers', () => {
    const cost = priceLlmCall({
      ...call,
      model: 'gpt-5.4',
      promptTokens: 300000,
      cachedPromptTokens: 0,
      completionTokens: 1000,
      totalTokens: 301000,
      webSearchCalls: 0,
    })!;
    expect(cost.totalCost).toBeCloseTo((300000 * 5) / 1_000_000 + (1000 * 22.5) / 1_000_000);
  });
  it.each(['look', 'explain'] as const)('records usage and search calls from %s', async (method) => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          JSON.stringify({
            model: 'gpt-5.4-mini',
            tool_usage: { web_search: { num_requests: 2 } },
            usage: { input_tokens: 1000, output_tokens: 100, total_tokens: 1100, input_tokens_details: { cached_tokens: 800 } },
            output: [{ type: 'web_search_call' }, { type: 'web_search_call' }],
          }),
        ),
    );
    const provider = new OpenAiResearchProvider({ apiKey: 'test', model: 'gpt-5.4-mini' });
    const { calls } = await collectLlmCalls<unknown>(() =>
      method === 'look'
        ? provider.look({ subject: 'Example', question: 'What is it?', needs: 'technical' })
        : provider.explain({ question: 'What is it?' }),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ promptTokens: 1000, completionTokens: 100, cachedPromptTokens: 800, webSearchCalls: 2 });
    expect(priceLlmCall(calls[0])?.totalCost).toBeCloseTo(0.02066);
  });
  it('retains an unknown charge when a search times out before usage arrives', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new DOMException('timeout', 'TimeoutError');
    });
    const provider = new OpenAiResearchProvider({ apiKey: 'test', model: 'gpt-5.4-mini' });
    const { calls } = await collectLlmCalls(() => provider.look({ subject: 'Example', question: 'What is it?', needs: 'technical' }));
    expect(calls).toHaveLength(1);
    expect(calls[0].error).toBe('TimeoutError');
    expect(priceLlmCall(calls[0])).toBeNull();
  });

  it.each([undefined, 0, 1])('uses the billable search counter, not page actions: %s', async (count) => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          JSON.stringify({
            model: 'gpt-5.6-sol',
            usage: {
              input_tokens: 10000,
              output_tokens: 1000,
              total_tokens: 11000,
              input_tokens_details: { cached_tokens: 2000, cache_write_tokens: 0 },
            },
            tool_usage: count === undefined ? undefined : { web_search: { num_requests: count } },
            output: ['search', 'open_page', 'find_in_page'].map((type) => ({ type: 'web_search_call', action: { type } })),
          }),
        ),
    );
    const provider = new OpenAiResearchProvider({ apiKey: 'test', model: 'gpt-5.6-sol' });
    const { calls } = await collectLlmCalls(() => provider.explain({ question: 'What is it?' }));
    expect(calls[0]).toMatchObject({ webSearchCalls: count ?? null, webSearchActions: ['search', 'open_page', 'find_in_page'] });
    if (count === undefined) expect(priceLlmCall(calls[0])).toBeNull();
    else expect(priceLlmCall(calls[0])?.totalCost).toBeCloseTo(0.0528 + count * 0.01, 10);
  });

  it.each([272000, 272001, 300000])('applies Sol long-context prices above 272K input: %s', (input) => {
    const cost = priceLlmCall({
      ...call,
      model: 'gpt-5.6-sol',
      promptTokens: input,
      cachedPromptTokens: 0,
      cacheWriteTokens: 0,
      completionTokens: 1000,
      totalTokens: input + 1000,
      webSearchCalls: 0,
    })!;
    expect(cost.totalCost).toBeCloseTo((input * (input > 272000 ? 8 : 4) + 1000 * (input > 272000 ? 30 : 20)) / 1_000_000, 10);
  });
});
