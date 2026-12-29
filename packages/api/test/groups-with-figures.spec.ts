import { describe, it, expect } from 'vitest';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// asked what an account buys by category, a rep was read three names with no figure against them and no period

const scope = scopeFromToken('dana');
const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };

describe('the groups an account buys carry what they spent', () => {
  it('serves a figure against a group they buy', async () => {
    const list = await router().runProductGroups({ customer: williams, scope, filter: 'buying' });
    expect(list.groups.length).toBeGreaterThan(0);
    for (const g of list.groups) expect(g.sales?.display, g.name).toMatch(/^\$/);
  });

  // a group they do not buy has nothing to show, and a zero beside it would read as a figure nobody served
  it('leaves a gap group without one', async () => {
    const list = await router().runProductGroups({ customer: williams, scope, filter: 'gap' });
    for (const g of list.groups) expect(g.sales, g.name).toBeNull();
  });

  it('writes the figure and the period into the answer', async () => {
    const list = await router().runProductGroups({ customer: williams, scope, filter: 'buying' });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).productGroups(list);
    expect(answer.written).toMatch(/\$[\d,]+/);
    expect(answer.written).toMatch(/two years/i);
  });

  // every figure a rep can see has to trace to one the tool served, which is what the validator checks
  it('serves the figure it shows as a claim', async () => {
    const list = await router().runProductGroups({ customer: williams, scope, filter: 'buying' });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).productGroups(list);
    const shown = answer.written.match(/\$[\d,]+/g) ?? [];
    const claimed = answer.factualClaims.join(' ');
    for (const s of shown) expect(claimed, s).toContain(s);
  });
});
