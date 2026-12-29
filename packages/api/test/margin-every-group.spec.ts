import { describe, it, expect } from 'vitest';
import type { GroupPerformanceRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { GROUP_TOP_N } from '../src/data/group-facts';

// margin by product line asks for every line, and five of sixteen answered it in part

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };
const scope = scopeFromToken('dana');
const answers = new AnswerGenerationService(new FakeLlmProvider());

// more groups with sales than a ranking shows, and one bought only the year before, which has no margin to give
class ManyGroups extends MockDataProvider {
  override async getGroupPerformance(custId: number): Promise<GroupPerformanceRow[]> {
    const real = await super.getGroupPerformance(custId);
    const first = real[0];
    if (!first) return real;
    const extra = Array.from({ length: GROUP_TOP_N + 2 }, (_, i) => ({
      ...first,
      name: `Extra group ${i}`,
      sales: 100 - i,
      grossProfit: 20,
      currentYear: 100 - i,
    }));
    return [...real, ...extra, { ...first, name: 'Bought last year only', sales: 0, grossProfit: 0, costs: 0, currentYear: 0 }];
  }
}

const router = (): SalesToolRouter => new SalesToolRouter(new ManyGroups(), new CacheService());

describe('margin by product group', () => {
  it('lists every group with a margin when no count was asked for', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'margin' });
    const names = list.groups.map((g) => g.name);
    expect(list.groups.length).toBeGreaterThan(GROUP_TOP_N);
    for (let i = 0; i < GROUP_TOP_N + 2; i++) expect(names).toContain(`Extra group ${i}`);
    expect(names).not.toContain('Bought last year only');
    expect(list.partial).toBe(false);
  });

  it('keeps to a count the rep named', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'margin', topN: 3 });
    expect(list.groups.length).toBe(3);
    expect(list.partial).toBe(true);
  });

  it('serves every figure it writes', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'margin' });
    const answer = answers.groupPerformance(list);
    expect(new ValidationService().validateGroupPerformance(answer, list).violations).toEqual([]);
  });

  it('leaves the largest groups at five', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size' });
    expect(list.groups.length).toBe(GROUP_TOP_N);
    expect(list.partial).toBe(true);
  });
});
