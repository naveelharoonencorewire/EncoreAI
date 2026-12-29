import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification, Whisper, WhisperCategory } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// their ranking table can hold one row for an account whose own whisper rows hold six, so a top five read off it alone gave one

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };
const scope = scopeFromToken('dana');

class OneRanked extends MockDataProvider {
  override async getRankedWhispers(custId: number): Promise<Whisper[]> {
    return (await super.getRankedWhispers(custId, 1)).map((w) => ({ ...w, id: `ranked-${w.id}` }));
  }
}

class OnlyOne extends OneRanked {
  override async getWhispers(custId: number, categories: WhisperCategory[]): Promise<Whisper[]> {
    const [one] = await super.getRankedWhispers(custId);
    return one && categories.includes(one.category) ? [{ ...one, id: 'own-row' }] : [];
  }
}

const key = (w: Whisper): string => `${w.channelId}|${w.text}`;

describe('a top few the ranking falls short of', () => {
  it('is filled from their own whisper rows, the ranked one first and none twice', async () => {
    const data = new OneRanked();
    const [lead] = await data.getRankedWhispers(williams.custId);
    const bundle = await new SalesToolRouter(data, new CacheService()).run({
      tool: 'GetCustomerBriefing',
      customer: williams,
      category: null,
      scope,
      ranked: true,
      topN: 5,
    });
    expect(bundle.whispers.length).toBeGreaterThan(1);
    expect(bundle.whispers.length).toBeLessThanOrEqual(5);
    expect(key(bundle.whispers[0])).toBe(key(lead));
    expect(new Set(bundle.whispers.map(key)).size).toBe(bundle.whispers.length);
  });

  it('counts one whisper once when both reads hold it', async () => {
    const bundle = await new SalesToolRouter(new OnlyOne(), new CacheService()).run({
      tool: 'GetCustomerBriefing',
      customer: williams,
      category: null,
      scope,
      ranked: true,
      topN: 5,
    });
    expect(bundle.whispers).toHaveLength(1);
    expect(bundle.total).toBe(1);
  });
});

function readsAsBriefing(): FakeLlmProvider {
  return new (class extends FakeLlmProvider {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      return {
        ...c,
        intent: 'customer_briefing',
        recommendedTool: 'GetCustomerBriefing',
        requiresClarification: false,
        entities: { ...c.entities, customerName: 'Williams Collective' },
      };
    }
  })();
}

describe('asked for more than the account holds', () => {
  it('says how many there are', async () => {
    const r = await pipeline({ llm: readsAsBriefing(), data: new OnlyOne() }).run(
      randomUUID(),
      scope,
      'Provide me with the top 5 opportunities for Williams Collective',
      randomUUID(),
    );
    const line = "There is only one whisper for Williams Collective, so that's all of them.";
    expect(r.answer?.written).toContain(line);
    expect(r.answer?.spoken).toContain(line);
  });

  it('says how many there are when it holds more than the number asked', async () => {
    const r = await pipeline({ llm: readsAsBriefing(), data: new OneRanked() }).run(
      randomUUID(),
      scope,
      'Provide me with the top 2 opportunities for Williams Collective',
      randomUUID(),
    );
    expect(r.answer?.written).toMatch(/These are the top 2 of \d+ whispers for Williams Collective, the largest first\./);
  });

  it('says nothing when it holds the number asked', async () => {
    const r = await pipeline({ llm: readsAsBriefing(), data: new OnlyOne() }).run(
      randomUUID(),
      scope,
      'What is the top opportunity for Williams Collective?',
      randomUUID(),
    );
    expect(r.answer?.written).not.toContain('only one whisper');
  });
});
