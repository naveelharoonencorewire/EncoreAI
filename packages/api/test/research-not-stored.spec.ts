import { afterEach, describe, it, expect, vi } from 'vitest';
import { OpenAiResearchProvider } from '../src/research/openai-research.provider';

// the responses api keeps a response for 30 days unless the request says not to, and a rep's search has no reason to be kept

const bodies: Array<Record<string, unknown>> = [];

function stubFetch(): void {
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body) as Record<string, unknown>);
    return new Response(JSON.stringify({ output: [] }), { status: 200 });
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  bodies.length = 0;
});

describe('a web search sent to the model provider', () => {
  const provider = new OpenAiResearchProvider({ apiKey: 'k', model: 'gpt-5-mini' });

  it('asks for the lookup of a company not to be stored', async () => {
    stubFetch();
    await provider.look({ question: 'Tell me about Acme Electric', subject: 'Acme Electric', needs: 'background' });
    expect(bodies).toHaveLength(1);
    expect(bodies[0].store).toBe(false);
  });

  it('asks for a trade search not to be stored', async () => {
    stubFetch();
    await provider.explain({ question: 'What does arc flash labelling involve?' });
    expect(bodies).toHaveLength(1);
    expect(bodies[0].store).toBe(false);
  });
});
