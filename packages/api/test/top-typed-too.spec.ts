import { describe, it, expect } from 'vitest';
import type { Classification, WhisperCategory } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { ClassifyInput } from '../src/llm/llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { topNotToo } from '../src/pipeline/words';
import { pipeline } from './support/pipeline';

class Heard extends FakeLlmProvider {
  heard: string[] = [];
  override classify(input: ClassifyInput): Promise<Classification> {
    this.heard.push(input.text);
    return super.classify(input);
  }
}

class NoWalletGaps extends MockDataProvider {
  override getWhispers(custId: number, categories: WhisperCategory[]): ReturnType<MockDataProvider['getWhispers']> {
    return super.getWhispers(
      custId,
      categories.filter((c) => c !== 'Revenue'),
    );
  }
}

describe('"too" typed for "top" before what is ranked', () => {
  it.each([
    ['what are too opportunities for customer NORTHGATE SUPPLY', 'what are top opportunities for customer NORTHGATE SUPPLY'],
    ['give me the too 3 revenue insights', 'give me the top 3 revenue insights'],
    ['Too accounts to call this week', 'Top accounts to call this week'],
  ])('%s', (typed, read) => {
    expect(topNotToo(typed)).toBe(read);
  });

  it.each(['too many accounts to call', 'is that too much', 'me too', 'they buy too few items', 'too late for opportunities'])(
    'leaves "%s"',
    (t) => {
      expect(topNotToo(t)).toBe(t);
    },
  );

  it('puts the corrected question to the router', async () => {
    const llm = new Heard();
    await pipeline({ llm }).run('s1', scopeFromToken('dana'), 'what are too opportunities for Williams Collective', 'c1');
    expect(llm.heard[0]).toBe('what are top opportunities for Williams Collective');
  });
});

describe('the opportunity total is never voiced as returns', () => {
  it('says there is nothing to add up, not that returns are missing', async () => {
    const r = await pipeline({ data: new NoWalletGaps() }).run(
      's2',
      scopeFromToken('dana'),
      'give me a total of the potential revenue for Williams Collective',
      'c2',
    );
    expect(r.intent).toBe('opportunity_total');
    expect(r.answer?.written ?? '').not.toMatch(/returns/i);
    expect(r.answer?.written ?? '').toMatch(/add up/i);
  });

  it('frames a total as opportunity, not as returns', async () => {
    const r = await pipeline().run('s3', scopeFromToken('dana'), 'give me a total of the potential revenue for Williams Collective', 'c3');
    expect(r.outcome).toBe('answered');
    expect(`${r.answer?.spoken ?? ''}\n${r.answer?.written ?? ''}`).not.toMatch(/returns/i);
  });
});
