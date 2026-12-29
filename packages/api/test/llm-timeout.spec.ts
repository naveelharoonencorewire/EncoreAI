import { describe, it, expect, vi, afterEach } from 'vitest';
import { Logger } from '@nestjs/common';
import { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a provider that never answers holds the rep's turn for as long as it hangs, unless each call is given up on

function hangingFetch(): ReturnType<typeof vi.fn> {
  return vi.fn(
    (_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')));
      }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a model call that never comes back', () => {
  it('is given up on after the limit, every call carrying a signal', async () => {
    const fetch = hangingFetch();
    vi.stubGlobal('fetch', fetch);
    const llm = new OpenAiLlmProvider({ apiKey: 'k', fastModel: 'f', smartModel: 's', timeoutMs: 20 });
    await expect(llm.standalone({ question: 'and them?', earlier: ['Who is Frank Hurtte?'] })).rejects.toThrow();
    expect((fetch.mock.calls[0][1] as RequestInit).signal).toBeDefined();
  });

  it('reaches the rep as the usual error answer, not a turn that never ends', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const p = pipeline({ classifierLlm: new OpenAiLlmProvider({ apiKey: 'k', fastModel: 'f', smartModel: 's', timeoutMs: 20 }) });
    const r = await p.run('t1', scopeFromToken('dana'), 'What were Williams Collective sales last year?', 'c1');
    expect(r.outcome).toBe('error');
    expect(r.answer?.written).toBe("I can't reach the data right now. Try again in a moment.");
  }, 5000);
});
