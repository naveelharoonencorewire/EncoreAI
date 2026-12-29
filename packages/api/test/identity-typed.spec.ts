import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksWhoYouAre, IDENTITY_ANSWER, NUDGE_IDENTITY } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the spoken path answers who it is, so the typed path declining the same question as chit-chat reads as broken

const scope = scopeFromToken('dana');

describe('asked who it is, the typed path says so in its owner words', () => {
  it.each(['who are you', 'Who are you?', 'what are you', 'who made you', 'what are you built on', 'are you chatgpt', "what's your name"])(
    'answers "%s" with the identity line and no model or tool call',
    async (asked) => {
      const r = await pipeline().run('i1', scope, asked, randomUUID());
      expect(r.outcome).toBe('answered');
      expect(r.answer?.written).toBe(IDENTITY_ANSWER);
      expect(r.answer?.written.toLowerCase()).toContain(NUDGE_IDENTITY.toLowerCase());
      // nothing was looked up and nothing was classified, so the trace carries no tool and no model stage
      expect(r.tool).toBeNull();
      expect(r.spans.some((s) => s.stage === 'tool' || s.stage === 'answer_gen')).toBe(false);
    },
  );

  it('never names what it runs on', () => {
    for (const vendor of ['OpenAI', 'Anthropic', 'GPT', 'ChatGPT']) {
      expect(IDENTITY_ANSWER).not.toContain(vendor);
    }
  });
});

describe('a question about the book that starts the same way is left alone', () => {
  it.each(['who are you assigned to', 'what accounts are you holding for me', 'who are my customers'])(
    'does not read "%s" as an identity question',
    (asked) => {
      expect(asksWhoYouAre(asked)).toBe(false);
    },
  );

  // these start with the same three words and name no account, so the exclusion list could not save them
  it.each([
    'What are you recommending for lighting?',
    'What are you able to tell me about PVC pipe?',
    'who are you calling on today',
    'what are you seeing in conduit this month',
  ])('leaves an ordinary question "%s" to the classifier', (asked) => {
    expect(asksWhoYouAre(asked)).toBe(false);
  });

  it.each(['who are you?', 'What are you, exactly?', 'who are you then'])('still answers "%s" as identity', (asked) => {
    expect(asksWhoYouAre(asked)).toBe(true);
  });

  it('routes "who are my largest accounts" to the book rather than to the identity line', async () => {
    const r = await pipeline().run('i2', scope, 'who are my largest accounts', randomUUID());
    expect(r.answer?.written).not.toBe(IDENTITY_ANSWER);
  });
});
