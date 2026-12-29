import { describe, it, expect } from 'vitest';
import type { GroupPerformanceRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { GROUP_TOP_N } from '../src/data/group-facts';
import { router } from './support/pipeline';

// a size answer written only for "which is biggest" gives one group to a rep who asked for their top three

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };
const scope = scopeFromToken('dana');

const answers = new AnswerGenerationService(new FakeLlmProvider());

// more groups than the view shows, so the cap has something to declare
class ManyGroups extends MockDataProvider {
  override async getGroupPerformance(custId: number): Promise<GroupPerformanceRow[]> {
    const real = await super.getGroupPerformance(custId);
    const first = real[0];
    if (!first) return real;
    return [
      ...real,
      ...Array.from({ length: GROUP_TOP_N }, (_, i) => ({ ...first, name: `Extra group ${i}`, sales: 10 - i, currentYear: 10 - i })),
    ];
  }
}

describe('a question about their biggest product groups', () => {
  it('names several rather than the largest alone', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size' });
    const spoken = answers.groupPerformance(list).spoken;
    for (const name of list.groups.slice(0, 3).map((g) => g.name)) {
      expect(spoken, `${name} was never said`).toContain(name);
    }
  });

  it('says each one with the figure that ranked it', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size' });
    const spoken = answers.groupPerformance(list).spoken;
    const second = list.groups[1];
    const figure = second.facts.find((f) => f.key === 'group_sales')?.display;
    expect(figure).toBeTruthy();
    expect(spoken).toContain(figure as string);
  });

  it('says every figure out of the list it was served', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size' });
    const answer = answers.groupPerformance(list);
    expect(new ValidationService().validateGroupPerformance(answer, list).violations).toEqual([]);
  });

  it('leaves a single-group account reading as one group', async () => {
    class OneGroup extends MockDataProvider {
      override async getGroupPerformance(custId: number): Promise<GroupPerformanceRow[]> {
        return (await super.getGroupPerformance(custId)).slice(0, 1);
      }
    }
    const full = await router().runGroupPerformance({ customer: williams, scope, view: 'size' });
    const list = await router(new OneGroup()).runGroupPerformance({ customer: williams, scope, view: 'size' });
    const spoken = answers.groupPerformance(list).spoken;
    expect(list.groups).toHaveLength(1);
    expect(spoken).toContain(list.groups[0].name);
    // no second group exists to name, so none of the others may appear
    for (const other of full.groups.slice(1)) expect(spoken).not.toContain(other.name);
  });

  it('leaves the other views answering with the one that wins', async () => {
    // "which group has the worst margin" is a question about one group, and widening it would answer something else
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'margin_low' });
    const spoken = answers.groupPerformance(list).spoken;
    expect(spoken).toContain(list.groups[0].name);
    expect(spoken).not.toContain(list.groups[1].name);
  });
});

describe('a product group list that was cut', () => {
  it('declares the cap, since the count of groups is a figure the tool really read', async () => {
    const list = await router(new ManyGroups()).runGroupPerformance({ customer: williams, scope, view: 'size' });
    expect(list.groups.length).toBeLessThan(list.groupCount);
    expect(list.partial).toBe(true);
  });

  it('serves that count, so the model may say how many there are', async () => {
    const list = await router(new ManyGroups()).runGroupPerformance({ customer: williams, scope, view: 'size' });
    const answer = answers.groupPerformance(list);
    expect(answer.factualClaims.join(' ')).toContain(String(list.groupCount));
  });

  it('declares no cap when every group is shown', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size' });
    expect(list.groups).toHaveLength(list.groupCount);
    expect(list.partial).toBe(false);
  });
});
