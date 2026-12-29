import { afterEach, describe, it, expect, vi } from 'vitest';
import { asksWhatElseToSell, SELL_SOMETHING_NEW } from '@nudge/shared';
import type { RecommendationBundle } from '@nudge/shared';
import { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';

// asked what they could sell an account, the model once led with more of the line it already buys most
const bundle = (line: string | null): RecommendationBundle => ({
  customer: { custId: 101, name: 'Shelton Enterprises', customerType: null },
  asOf: '2025-06-30',
  line,
  application: null,
  pool: null,
  strengths: [{ name: 'Plumbing Supplies', thisYear: '$1,204,331', lastYear: '$1,100,200' }],
  gaps: ['Electronics', 'Telecommunications'],
  lineBought: null,
  makersTheyBuy: [],
  whispers: [],
  facts: [{ value: null, display: 'Plumbing Supplies: $1,204,331 this year against $1,100,200 last year, up on last year' }],
  partial: false,
});

async function sent(question: string, line: string | null = null): Promise<string> {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: '{"spoken":"","written":""}' } }] }), { status: 200 }),
    );
  vi.stubGlobal('fetch', fetch);
  await new OpenAiLlmProvider({ apiKey: 'k', fastModel: 'f', smartModel: 's' }).recommend({ bundle: bundle(line), question });
  const body = JSON.parse(String(fetch.mock.calls[0][1].body)) as { messages: { role: string; content: string }[] };
  return body.messages.map((m) => m.content).join('\n');
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('asked what they could sell an account', () => {
  it('tells the model to lead with a line they do not buy', async () => {
    expect(await sent('What electrical products could I sell them?')).toContain(SELL_SOMETHING_NEW);
  });

  it('leaves it out when a line is asked about, or nothing new is asked for', async () => {
    expect(await sent('What could I sell them in Lighting?', 'Lighting')).not.toContain(SELL_SOMETHING_NEW);
    expect(await sent('How should I grow Plumbing Supplies with them?')).not.toContain(SELL_SOMETHING_NEW);
  });

  it('says when no makers and no items of similar accounts are held, so neither is claimed', async () => {
    const prompt = await sent('What electrical products could I sell them?');
    expect(prompt).toContain('Makers this account buys from: none recorded');
    expect(prompt).toContain('Items similar accounts buy: none listed');
  });

  it('reads the question from the words', () => {
    expect(asksWhatElseToSell('What electrical products could I sell them?')).toBe(true);
    expect(asksWhatElseToSell('What else can we offer Shelton?')).toBe(true);
    expect(asksWhatElseToSell('Any cross-sell ideas?')).toBe(true);
    expect(asksWhatElseToSell('How are they doing this year?')).toBe(false);
  });
});
