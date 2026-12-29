import { describe, it, expect } from 'vitest';
import { topNotice } from '@nudge/shared';
import type { GroupPerformanceRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// five growing groups must not be read out as "the first 5 of 156 product groups" when most of the 156 have not grown at all

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };
const scope = scopeFromToken('dana');
const answers = new AnswerGenerationService(new FakeLlmProvider());

// twenty groups: eight grew, nine fell and three have no prior year
class TwentyGroups extends MockDataProvider {
  override async getGroupPerformance(): Promise<GroupPerformanceRow[]> {
    const row = (name: string, now: number, before: number | null): GroupPerformanceRow => ({
      name,
      sales: now,
      costs: now * 0.8,
      grossProfit: now * 0.2,
      items: 3,
      currentYear: now,
      previousYear: before,
    });
    return [
      ...Array.from({ length: 8 }, (_, i) => row(`Grew ${i}`, 1000 + i * 100, 500)),
      ...Array.from({ length: 9 }, (_, i) => row(`Fell ${i}`, 400 - i * 10, 900)),
      ...Array.from({ length: 3 }, (_, i) => row(`New ${i}`, 300, null)),
    ];
  }
}

class ThreeGrew extends MockDataProvider {
  override async getGroupPerformance(): Promise<GroupPerformanceRow[]> {
    const row = (name: string, now: number, before: number): GroupPerformanceRow => ({
      name,
      sales: now,
      costs: now * 0.8,
      grossProfit: now * 0.2,
      items: 3,
      currentYear: now,
      previousYear: before,
    });
    return [
      row('Up A', 900, 500),
      row('Up B', 800, 500),
      row('Up C', 700, 500),
      ...Array.from({ length: 10 }, (_, i) => row(`Down ${i}`, 100, 500)),
    ];
  }
}

const run = (data: MockDataProvider, view: 'growth' | 'decline' | 'size') =>
  router(data).runGroupPerformance({ customer: williams, scope, view });

describe('how many groups a direction list says it holds', () => {
  it('counts the groups that moved that way, not every group the account has', async () => {
    const grew = await run(new TwentyGroups(), 'growth');
    const fell = await run(new TwentyGroups(), 'decline');
    expect(grew.groupCount).toBe(20);
    expect(grew.inView).toBe(8);
    expect(fell.inView).toBe(9);
    expect(grew.partial).toBe(true);
  });

  it('declares no cap when every group that grew is shown, however many groups the account has', async () => {
    const list = await run(new ThreeGrew(), 'growth');
    expect(list.groups).toHaveLength(3);
    expect(list.groupCount).toBe(13);
    expect(list.partial).toBe(false);
  });

  it('serves the count of groups that grew, so the model may say it', async () => {
    const list = await run(new TwentyGroups(), 'growth');
    // a phrase and not a label, since a label like "Product groups that grew: 111" is read out as it stands
    expect(answers.groupPerformance(list).factualClaims).toContain('8 product groups that grew');
  });

  it('keeps a size list counted against every group', async () => {
    const list = await run(new TwentyGroups(), 'size');
    expect(list.inView).toBe(20);
    expect(answers.groupPerformance(list).factualClaims.filter((c) => c.startsWith('Product groups'))).toEqual(['Product groups: 20']);
  });
});

describe('the note on a capped list the tool cannot page', () => {
  const note = topNotice(5, 8, 'product groups that grew');

  it('names the top few against the count that moved', () => {
    expect(note).toContain('top 5 of 8 product groups that grew');
  });

  it('neither says there is nothing further nor tells the model what is missing, which it reads out as a refusal', () => {
    expect(note).not.toMatch(/last of them|NOT in it|outside that range/);
  });
});
