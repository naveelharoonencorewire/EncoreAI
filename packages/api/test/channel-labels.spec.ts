import { afterEach, describe, expect, it, vi } from 'vitest';
import { scopeFromToken } from '../src/auth/permission';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { OpenAiLlmProvider, withoutChannelLabels } from '../src/llm/openai-llm.provider';
import { router } from './support/pipeline';

const scope = scopeFromToken('dana');
afterEach(() => vi.unstubAllGlobals());

async function sample() {
  const data = new MockDataProvider();
  const customer = (await data.listCustomers([1]))[0];
  const bundle = await router(data).run({ tool: 'GetCustomerBriefing', customer, category: null, scope });
  return { ...bundle, whispers: bundle.whispers.slice(0, 2) };
}

// the writer is shown each whisper as "[channel] text", and copying the label into an answer reads as the data's own plumbing
describe('channel labels the writer copies', () => {
  it('are taken out of a focused answer, written and spoken', async () => {
    const bundle = await sample();
    const [a, b] = bundle.whispers;
    const written = `${bundle.customer.name} has two things to look at.\n- [${a.channelDescription}] ${a.text}\n- [${b.channelDescription}]: ${b.text}`;
    const content = JSON.stringify({
      written,
      spoken: `[${a.channelDescription}] ${a.text}`,
      factualClaims: [],
      suggestedTalkingPoints: [],
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })),
    );
    const provider = new OpenAiLlmProvider({ apiKey: 'test', fastModel: 'test', smartModel: 'test' });
    const answer = await provider.generate({ bundle, expedited: true, question: 'any issues with them?' });
    expect(answer.written).not.toContain(`[${a.channelDescription}]`);
    expect(answer.written).not.toContain(`[${b.channelDescription}]`);
    expect(answer.spoken).not.toContain(`[${a.channelDescription}]`);
    expect(answer.written).toContain(`- ${a.text}`);
  });

  it('leave a bracket that is not one of the whispers it was given', async () => {
    const bundle = await sample();
    const text = `- [see note] ${bundle.whispers[0].text}`;
    expect(withoutChannelLabels(text, bundle)).toBe(text);
  });
});
