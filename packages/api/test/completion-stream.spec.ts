import { afterEach, describe, expect, it, vi } from 'vitest';
import { readCompletion } from '../src/llm/completion-stream';
import { completeDraft, partialWritten, reportDraft, withAnswerStream, withCheckedDraft } from '../src/common/answer-stream';
import { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';
import { pipeline } from './support/pipeline';
import { scopeFromToken } from '../src/auth/permission';

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.NUDGE_BRIEFING_SECTIONS;
});

describe('streamed model answers', () => {
  it('streams the real answer-writing path while withholding invented figures and preserving fallback', async () => {
    // the ranked briefing streams its drafts, where the sectioned one is held until the whole report is checked
    process.env.NUDGE_BRIEFING_SECTIONS = 'off';
    const json = JSON.stringify({
      written: 'Williams Collective.\n- Sales are $999999999.\n',
      spoken: 'Williams Collective has sales of $999999999.',
      factualClaims: [],
      suggestedTalkingPoints: [],
    });
    const chunks = [...json].map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join('');
    const fetch = vi.fn(
      async () =>
        new Response(
          chunks +
            'data: {"choices":[],"usage":{"prompt_tokens":20,"completion_tokens":5,"total_tokens":25,"prompt_tokens_details":{"cached_tokens":10,"cache_write_tokens":5}}}\n\ndata: [DONE]\n\n',
        ),
    );
    vi.stubGlobal('fetch', fetch);
    const seen: string[] = [];
    const result = await withAnswerStream(
      (text) => seen.push(text),
      () =>
        pipeline({
          answerLlm: new OpenAiLlmProvider({ apiKey: 'test', fastModel: 'fast', smartModel: 'smart' }),
        }).run('stream-test', scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'stream-correlation'),
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((text) => !text.includes('999999999'))).toBe(true);
    expect(result.answer?.written).not.toContain('999999999');
    expect(result.spans.some((span) => span.stage === 'validate' && span.status === 'fallback')).toBe(true);
    expect(result.llmCalls[0]?.totalTokens).toBe(25);
    expect(result.llmCalls[0]?.cachedPromptTokens).toBe(10);
    expect(result.llmCalls[0]).toMatchObject({ cacheWriteTokens: 5, cacheWrite30mTokens: 5, cacheWrite12hTokens: 0 });
    const init = (fetch.mock.calls as unknown as [string, RequestInit][])[0][1];
    expect(JSON.parse(String(init.body))).toMatchObject({ stream: true, stream_options: { include_usage: true } });
  });
  it('gives a streamed draft the same house-style rewrites as the final answer', async () => {
    process.env.NUDGE_BRIEFING_SECTIONS = 'off';
    const json = JSON.stringify({
      written: `Absolutely, Williams Collective is worth a call ${String.fromCharCode(0x2014)} soon.\n`,
      spoken: 'Williams Collective is worth a call.',
      factualClaims: [],
      suggestedTalkingPoints: [],
    });
    const chunks = [...json].map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`).join('');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(chunks + 'data: [DONE]\n\n')),
    );
    const seen: string[] = [];
    await withAnswerStream(
      (text) => seen.push(text),
      () =>
        pipeline({
          answerLlm: new OpenAiLlmProvider({ apiKey: 'test', fastModel: 'fast', smartModel: 'smart' }),
        }).run('stream-test', scopeFromToken('dana'), 'What should I talk to Williams Collective about?', 'stream-correlation'),
    );
    expect(seen.length).toBeGreaterThan(0);
    for (const text of seen) {
      expect(text).not.toMatch(/absolutely/i);
      expect(text).not.toContain(String.fromCharCode(0x2014));
    }
    expect(seen.some((text) => text.includes('Williams Collective is worth a call, soon.'))).toBe(true);
  });
  it('reads split SSE frames and UTF-8 characters, keeping final usage', async () => {
    const events =
      [
        { choices: [{ delta: { content: 'hello ' } }] },
        { choices: [{ delta: { content: 'café' } }] },
        { choices: [], usage: { total_tokens: 17 } },
      ]
        .map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`)
        .join('') + 'data: [DONE]\n\n';
    const bytes = new TextEncoder().encode(events);
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        for (const byte of bytes) c.enqueue(new Uint8Array([byte]));
        c.close();
      },
    });
    const seen: string[] = [];
    expect(await readCompletion(body, (text) => seen.push(text))).toEqual({ content: 'hello café', usage: { total_tokens: 17 } });
    expect(seen).toEqual(['hello ', 'hello café']);
  });

  it('rejects a truncated response instead of treating it as a final answer', async () => {
    const body = new Response('data: {"choices":[{"delta":{"content":"partial"}}]}\n\n').body!;
    await expect(readCompletion(body, () => {})).rejects.toThrow('before completion');
  });

  it('extracts only the top-level written field, across escapes and partial strings', () => {
    expect(partialWritten('{"spoken":"A \\"written\\" word","nested":{"written":"secret"},"written":"Revenue\\n$12')).toBe('Revenue\n$12');
    expect(partialWritten('{"written":"A\\u00')).toBe('A');
    expect(partialWritten('{"written":"A\\u00e9\\"B"}')).toBe('Aé"B');
    expect(partialWritten('{"spoken":"written: private"')).toBe('');
    expect(completeDraft('Sales were $12,500.\nMargin is 1')).toBe('Sales were $12,500.\n');
    expect(completeDraft('Sales were $12')).toBe('');
  });

  it('never sends an unsupported figure, and keeps concurrent request drafts apart', async () => {
    const seen: string[][] = [[], []];
    await Promise.all(
      seen.map((events, index) =>
        withAnswerStream(
          (text) => events.push(text),
          () =>
            withCheckedDraft(
              (text) => text === `allowed ${index}`,
              async () => {
                await Promise.resolve();
                reportDraft('unsupported $999999');
                reportDraft(`allowed ${index}`);
              },
            ),
        ),
      ),
    );
    expect(seen).toEqual([['allowed 0'], ['allowed 1']]);
  });
});
