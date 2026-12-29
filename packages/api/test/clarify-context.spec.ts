import { describe, it, expect, afterEach } from 'vitest';
import { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';

// a reply such as "AI automation" names the customer Nudge just asked for, and must not be refused as a topic it does not cover
const REPLY = 'AI automation';
const ASKED = 'Which customer would you like?';

interface Sent {
  messages: { role: string; content: string }[];
}

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});

async function userMessage(pending: boolean): Promise<string> {
  const sent: Sent[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)) as Sent);
    return {
      ok: true,
      json: async () => ({ choices: [{ message: { content: '{"intent":"customer_briefing"}' } }] }),
    } as unknown as Response;
  }) as unknown as typeof fetch;

  const state = new ConversationStateStore().getOrCreate('ctx', scopeFromToken('marcus'));
  if (pending) state.pendingClarification = { question: ASKED, expecting: 'customer', originalText: 'brief me on them' };
  const llm = new OpenAiLlmProvider({ apiKey: 'k', fastModel: 'm', smartModel: 'm' });
  await llm.classify({ text: REPLY, state });
  const messages = sent[0]?.messages ?? [];
  return messages[messages.length - 1]?.content ?? '';
}

describe('classifying a reply to a question Nudge asked', () => {
  it('tells the classifier what was asked and what the reply is meant to name', async () => {
    const user = await userMessage(true);
    expect(user).toContain(ASKED);
    expect(user).toContain('customer');
    expect(user).toContain(REPLY);
  });

  it('says nothing about a pending question when there is not one', async () => {
    const user = await userMessage(false);
    expect(user).not.toContain(ASKED);
    expect(user).toContain(REPLY);
  });
});
