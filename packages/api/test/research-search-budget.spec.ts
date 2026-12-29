import { afterEach, describe, it, expect, vi } from 'vitest';
import { OpenAiResearchProvider, RESEARCH_MAX_SEARCHES, TRADE_MAX_SEARCHES } from '../src/research/openai-research.provider';

// a search left to run spends calls until the timeout, so each request carries a cap that stops a fast runaway without trimming a slow real lookup

const bodies: Array<Record<string, unknown>> = [];

afterEach(() => {
  vi.unstubAllGlobals();
  bodies.length = 0;
});

function stubFetch(): void {
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body) as Record<string, unknown>);
    return new Response(JSON.stringify({ output: [] }), { status: 200 });
  });
}

describe('the search budget sent with each request', () => {
  const provider = new OpenAiResearchProvider({ apiKey: 'k', model: 'gpt-5-mini' });

  it('caps a research lookup at about what its timeout lets through, above the eleven calls a real one has used', async () => {
    stubFetch();
    await provider.look({ question: 'brief me on Watertronics', subject: 'WATERTRONICS', needs: 'background' });
    expect(bodies[0].max_tool_calls).toBe(RESEARCH_MAX_SEARCHES);
    expect(RESEARCH_MAX_SEARCHES).toBe(20);
  });

  it('caps a trade search at about what its timeout lets through', async () => {
    stubFetch();
    await provider.explain({ question: 'what is the typical payback on LED high bays' });
    expect(bodies[0].max_tool_calls).toBe(TRADE_MAX_SEARCHES);
    expect(TRADE_MAX_SEARCHES).toBe(8);
  });

  it('sets no output token cap, which can end a searched response with no answer in it', async () => {
    stubFetch();
    await provider.look({ question: 'is the Panduit PLT1M-M0 UL listed', subject: 'Panduit PLT1M-M0', needs: 'technical' });
    await provider.explain({ question: 'what problems do tire manufacturers face' });
    expect(bodies.map((b) => 'max_output_tokens' in b)).toEqual([false, false]);
  });
});

describe('the reasoning effort sent with each request', () => {
  it('goes to every gpt-5 and later model, gpt-6-luna included, and to none older', async () => {
    stubFetch();
    for (const model of ['gpt-5.6-luna', 'gpt-6-luna', 'gpt-4.1'])
      await new OpenAiResearchProvider({ apiKey: 'k', model }).explain({ question: 'how long do LED troffers last' });
    expect(bodies.map((b) => 'reasoning' in b)).toEqual([true, true, false]);
  });
});
