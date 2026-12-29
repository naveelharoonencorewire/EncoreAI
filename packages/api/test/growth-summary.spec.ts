import { describe, it, expect } from 'vitest';
import type { GroupPerformanceRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// a growth answer listing four rises of a few hundred dollars never said the account as a whole had fallen

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };
const scope = scopeFromToken('dana');
const answers = new AnswerGenerationService(new FakeLlmProvider());

// every group up on last year, so the whole account rose too
class AllUp extends MockDataProvider {
  override async getGroupPerformance(custId: number): Promise<GroupPerformanceRow[]> {
    return (await super.getGroupPerformance(custId)).map((r) => ({ ...r, previousYear: (r.currentYear ?? 0) - 100 }));
  }
}

describe('where growth is coming from', () => {
  it('says first that the rises do not make up for a fall across the account', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'growth' });
    const a = answers.groupPerformance(list);
    const lines = a.written.split('\n');
    expect(lines[1]).toBe(
      "3 product groups grew, by $84,100 in all, while sales across all groups fell $95,900 on last year, so the rises don't make up for the falls.",
    );
    expect(a.spoken).toContain('fell $95,900 on last year');
    expect(a.written).not.toContain('- Growth across the groups that grew');
    expect(new ValidationService().validateGroupPerformance(a, list).violations).toEqual([]);
  });

  it('says the account rose when it did', async () => {
    const list = await router(new AllUp()).runGroupPerformance({ customer: williams, scope, view: 'growth' });
    const a = answers.groupPerformance(list);
    expect(a.written.split('\n')[1]).toMatch(
      /^\d+ product groups grew, by \$[\d,]+ in all, and sales across all groups rose \$[\d,]+ on last year\.$/,
    );
    expect(new ValidationService().validateGroupPerformance(a, list).violations).toEqual([]);
  });

  it('leaves the other views without it', async () => {
    for (const view of ['size', 'decline', 'margin'] as const) {
      const list = await router().runGroupPerformance({ customer: williams, scope, view });
      expect(answers.groupPerformance(list).written).not.toContain('product groups grew');
    }
  });
});
