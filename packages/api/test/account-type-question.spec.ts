import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// asked what type of customer an account is, the rep had the whole briefing before the one line that answers it

const priya = scopeFromToken('priya');

// routed as the live classifier routes it, to the briefing with the account named
class AsLive extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'customer_briefing',
      requiresClarification: false,
      entities: { ...c.entities, customerName: 'Williams Collective' },
    };
  }
}

describe('a question about what type of customer an account is', () => {
  it('is answered with the account and its type, not the whole briefing', async () => {
    const r = await pipeline({ llm: new AsLive() }).run(randomUUID(), priya, 'What type of customer is Williams Collective?', 't1');
    expect(r.outcome).toBe('answered');
    const written = r.answer?.written ?? '';
    expect(written).toMatch(/Government/);
    expect(written.split('\n').filter((l) => l.trim().length > 0).length).toBeLessThanOrEqual(3);
    expect(r.answer?.spoken).toMatch(/^Williams Collective is a Government/);
  });

  it('keeps the count of that type under it when the rep asks how many they have', async () => {
    const r = await pipeline({ llm: new AsLive() }).run(
      randomUUID(),
      priya,
      'What type of customer is Williams Collective? How many customers of that type do I have?',
      't2',
    );
    const written = r.answer?.written ?? '';
    expect(written).toMatch(/Government/);
    expect(written).toMatch(/Accounts of this type/);
  });

  it('still gives the whole briefing when the rep asks for one', async () => {
    const r = await pipeline({ llm: new AsLive() }).run(randomUUID(), priya, 'Give me a briefing on Williams Collective', 't3');
    expect((r.answer?.written ?? '').split('\n').filter((l) => l.trim().length > 0).length).toBeGreaterThan(3);
  });
});
