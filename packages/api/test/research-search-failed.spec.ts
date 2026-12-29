import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOOKUP_FAILED, LOOKUP_TOO_SLOW, NOTHING_FOUND } from '@nudge/shared';
import { OpenAiResearchProvider } from '../src/research/openai-research.provider';
import { researchOutcome } from '../src/research/research-trace';

// a search that never ran is no evidence that nothing is published, so the rep is never told it found nothing

const provider = new OpenAiResearchProvider({ apiKey: 'k', model: 'gpt-5-mini' });
const ask = { question: 'What input does the Siemens Q120 take?', subject: 'Siemens Q120', needs: 'technical' as const };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a web search that could not run', () => {
  it.each([401, 429, 500, 503])('says so when the search answers %s', async (status) => {
    vi.stubGlobal('fetch', async () => new Response('{"error":"x"}', { status }));
    const found = await provider.look(ask);
    expect(found).toEqual({ findings: [], message: LOOKUP_FAILED });
  });

  it('says so when the request throws', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed');
    });
    expect((await provider.look(ask)).message).toBe(LOOKUP_FAILED);
  });

  it('still says it gave up when the search ran out of time', async () => {
    vi.stubGlobal('fetch', async () => {
      throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    });
    expect((await provider.look(ask)).message).toBe(LOOKUP_TOO_SLOW);
  });

  it('still says it found nothing when the search ran and cited nothing', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ output: [] }), { status: 200 }));
    expect((await provider.look(ask)).message).toBe(NOTHING_FOUND);
  });

  it('is recorded as a failed search rather than nothing found', () => {
    const input = { subject: 'Siemens Q120', needs: 'technical' as const, findings: [], now: new Date() };
    expect(researchOutcome(input, LOOKUP_FAILED)).toBe('search_failed');
    expect(researchOutcome(input, NOTHING_FOUND)).toBe('nothing_found');
  });
});
