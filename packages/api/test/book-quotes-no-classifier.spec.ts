import { describe, it, expect } from 'vitest';
import { asksForBookQuotes } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// the quotes list across the book is read from the words, and an account named or meant still goes to the model

const ASKED =
  'Find five open quotes that most need follow-up across United Electric Supply. Rank them using quote value, age, and whether matching order activity exists.';

class Counting extends FakeLlmProvider {
  calls = 0;
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    this.calls += 1;
    return super.classify(req);
  }
}

describe('the words', () => {
  it('reads the list across the book and nothing about one account', () => {
    expect(asksForBookQuotes(ASKED)).toBe(true);
    expect(asksForBookQuotes('show me the open quotes across my accounts')).toBe(true);
    expect(asksForBookQuotes('any open quotes for Williams Collective?')).toBe(false);
    expect(asksForBookQuotes("what are Williams Collective's open quotes across the year?")).toBe(false);
    expect(asksForBookQuotes('do they have open quotes across any line')).toBe(false);
    expect(asksForBookQuotes('which accounts should I call first given open quotes across my book')).toBe(false);
  });
});

describe('the pipeline', () => {
  it('answers the list across the book with no classifier call', async () => {
    const llm = new Counting();
    const r = await pipeline({ classifierLlm: llm }).run('q', scopeFromToken('dana'), 'show me the open quotes across my accounts', 'c1');
    expect(llm.calls).toBe(0);
    expect(r.tool).toBe('GetPortfolio');
    expect(r.intent).toBe('portfolio');
  });

  it('still asks the model where the words name someone other than their own company', async () => {
    const llm = new Counting();
    await pipeline({ classifierLlm: llm }).run('q', scopeFromToken('dana'), 'open quotes across Williams Collective sites', 'c1');
    expect(llm.calls).toBe(1);
  });
});

describe("one account's quotes", () => {
  it('answers a named account with no classifier call once the name resolves to one account', async () => {
    const llm = new Counting();
    const r = await pipeline({ classifierLlm: llm }).run(
      'q',
      scopeFromToken('dana'),
      'what open quotes does Williams Collective have?',
      'c1',
    );
    expect(llm.calls).toBe(0);
    expect(r.tool).toBe('GetWhispersByCategory');
    expect(r.answer?.written ?? '').toContain('Peter Company');
    expect(r.spans.some((s) => s.detail?.includes('read from the words with no classifier call'))).toBe(true);
  });

  it('answers "their quotes" for the account in play with no classifier call', async () => {
    const llm = new Counting();
    const p = pipeline({ classifierLlm: llm });
    await p.run('q', scopeFromToken('dana'), 'brief me on Hollis Partners', 'c1');
    const before = llm.calls;
    const r = await p.run('q', scopeFromToken('dana'), 'do they have any open quotes?', 'c2');
    expect(llm.calls).toBe(before);
    expect(r.answer?.written ?? '').toContain('Klinger Collective');
  });

  it('still asks the model where the name is lower case, unknown, or something else is asked beside it', async () => {
    for (const asked of [
      'open quotes for williams collective',
      'any open quotes for Nobody Real Holdings?',
      'what open quotes does Williams Collective have and how are their sales?',
    ]) {
      const llm = new Counting();
      await pipeline({ classifierLlm: llm }).run('q', scopeFromToken('dana'), asked, 'c1');
      expect(llm.calls, asked).toBe(1);
    }
  });
});
