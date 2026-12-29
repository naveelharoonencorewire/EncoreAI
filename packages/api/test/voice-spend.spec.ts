import { describe, expect, it } from 'vitest';
import { addApiAnswer, addRealtime, addSpend, describeSpend, emptySpend } from '../eval/voice-spend';

const RATES = { inputText: 4, inputAudio: 32, cachedInput: 0.4, outputText: 16, outputAudio: 64 };

describe('the voice eval spend tally', () => {
  it('sums the usage of every response.done in a case', () => {
    const s = emptySpend();
    addRealtime(s, {
      input_tokens: 1000,
      output_tokens: 50,
      total_tokens: 1050,
      input_token_details: { cached_tokens: 800, text_tokens: 1000 },
      output_token_details: { text_tokens: 50 },
    });
    addRealtime(s, {
      input_tokens: 2000,
      output_tokens: 100,
      total_tokens: 2100,
      input_token_details: { cached_tokens: 1800, text_tokens: 2000 },
      output_token_details: { text_tokens: 100 },
    });
    addRealtime(s, undefined);
    expect(s.responses).toBe(2);
    expect(s.realtime).toMatchObject({ inputTokens: 3000, cachedInputTokens: 2600, inputTextTokens: 3000, outputTextTokens: 150 });
  });

  it('reads a chat completion and a searched response by their own field names', () => {
    const s = emptySpend();
    addApiAnswer(s, {
      model: 'gpt-5.4-mini',
      usage: { prompt_tokens: 900, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 512 } },
    });
    addApiAnswer(s, {
      model: 'gpt-5.6-luna',
      usage: { input_tokens: 7000, output_tokens: 600 },
      output: [{ type: 'web_search_call' }, { type: 'web_search_call' }, { type: 'message' }],
    });
    addApiAnswer(s, { model: 'gpt-5.4-mini' });
    expect(s.models['gpt-5.4-mini']).toEqual({ calls: 1, input: 900, cached: 512, output: 40, searches: 0 });
    expect(s.models['gpt-5.6-luna']).toEqual({ calls: 1, input: 7000, cached: 0, output: 600, searches: 2 });
    expect(s.unread).toBe(1);
  });

  it('adds one case into the run total', () => {
    const a = emptySpend();
    const b = emptySpend();
    addRealtime(a, { input_tokens: 10, output_tokens: 1 });
    addApiAnswer(a, { model: 'm', usage: { prompt_tokens: 5, completion_tokens: 1 } });
    addRealtime(b, { input_tokens: 20, output_tokens: 2 });
    addApiAnswer(b, { model: 'm', usage: { prompt_tokens: 7, completion_tokens: 3 } });
    const total = emptySpend();
    addSpend(total, a);
    addSpend(total, b);
    expect(total.realtime.inputTokens).toBe(30);
    expect(total.responses).toBe(2);
    expect(total.models.m).toEqual({ calls: 2, input: 12, cached: 0, output: 4, searches: 0 });
  });

  it('prices the realtime side only when the rates are set', () => {
    const s = emptySpend();
    addRealtime(s, {
      input_tokens: 1_000_000,
      output_tokens: 100_000,
      // the price table refuses a usage whose total disagrees with its parts, as a real response.done never does
      total_tokens: 1_100_000,
      input_token_details: { cached_tokens: 500_000, text_tokens: 1_000_000 },
      output_token_details: { text_tokens: 100_000 },
    });
    addApiAnswer(s, { model: 'gpt-5.6-luna', usage: { input_tokens: 3000, output_tokens: 200 }, output: [{ type: 'web_search_call' }] });
    // half a million at $4, half a million cached at $0.40 and a hundred thousand out at $16
    expect(describeSpend(s, RATES)).toContain('$3.8000');
    expect(describeSpend(s, null)).not.toContain('$');
    expect(describeSpend(s, null)).toContain('gpt-5.6-luna 1 call, 1 search, 3,000 in (0 cached), 200 out');
  });
});
