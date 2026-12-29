import { describe, it, expect } from 'vitest';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { SalesToolRouter } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

function answerFor(list: Awaited<ReturnType<SalesToolRouter['runGroupPerformance']>>) {
  return new AnswerGenerationService(new FakeLlmProvider()).groupPerformance(list);
}

describe('a group answer carries the figure that was asked for and no others', () => {
  it('answers a size question in sales alone', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope: scopeFromToken('dana'), view: 'size' });
    for (const group of list.groups) {
      expect(group.facts.map((f) => f.key)).toEqual(['group_sales']);
    }
  });

  it('hands the spoken path no figure it did not report', async () => {
    // the claims list is what the realtime model is given to quote, so a figure in there is a figure a rep can hear
    const list = await router().runGroupPerformance({ customer: williams, scope: scopeFromToken('dana'), view: 'size' });
    const claims = answerFor(list).factualClaims.join(' ');
    expect(claims).toContain('Sales');
    expect(claims).not.toContain('Gross margin');
    expect(claims).not.toContain('Gross profit');
    expect(claims).not.toContain('Change on last year');
    expect(claims).not.toContain('Items bought');
  });

  it('keeps the change on a direction question, where the change is the answer', async () => {
    const scope = scopeFromToken('dana');
    const r = router();
    const growth = await r.runGroupPerformance({ customer: williams, scope, view: 'growth' });
    const decline = await r.runGroupPerformance({ customer: williams, scope, view: 'decline' });
    // last year and the percent ride beside it, so a rep asking which way it moved is not left to work them out
    expect(growth.groups[0].facts.map((f) => f.key)).toEqual(['group_change', 'group_change_pct', 'group_sales', 'group_previous_year']);
    expect(decline.groups[0].facts.map((f) => f.key)).toEqual(['group_change', 'group_change_pct', 'group_sales', 'group_previous_year']);
    expect(decline.groups[0].facts.some((f) => /profit|margin/i.test(f.label))).toBe(false);
  });
});

describe('a margin question is still a question the build answers', () => {
  it('leads on the margin rather than on the size of the group', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope: scopeFromToken('dana'), view: 'margin' });
    expect(list.groups[0].name).toBe('Plumbing Supplies');
    expect(list.groups[0].facts.map((f) => f.key)).toEqual(['group_margin', 'group_gross_profit', 'group_sales']);
    expect(answerFor(list).spoken).toContain('20.0%');
  });

  it('refuses a rep without Pricing rather than answering them in sales', async () => {
    // the near miss is a margin question coming back with revenue figures, which reads as an answer and is not one
    const scope = { ...scopeFromToken('priya'), allowedCategories: ['Revenue' as const] };
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'margin' });
    expect(list.groups).toEqual([]);
    const written = answerFor(list).written;
    expect(written).toContain('margin figures by product group');
    expect(written).not.toContain('Plumbing');
  });

  it('routes the words a rep would use to the margin reading', async () => {
    const r = await pipeline().run('m1', scopeFromToken('dana'), 'what are the margins by product group for Williams Collective', 'c1');
    expect(r.intent).toBe('group_performance');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('what they earn by product group');
  });

  it('ranks by the rate when the question asked which is worst, not by what the group is worth', async () => {
    // Tools is the smallest group in the fixture and the second worst rate, so a sales sort cannot produce this order by accident
    const list = await router().runGroupPerformance({ customer: williams, scope: scopeFromToken('dana'), view: 'margin_low' });
    expect(list.groups.map((g) => g.name)).toEqual(['Lighting', 'Tools', 'Plumbing Supplies', 'Power Generation']);
    expect(answerFor(list).spoken).toContain('16.0%');
  });

  it('ranks the other way when the question asked which is best', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope: scopeFromToken('dana'), view: 'margin_high' });
    expect(list.groups[0].name).toBe('Power Generation');
    expect(answerFor(list).spoken).toContain('22.0%');
  });

  it('keeps the sales beside the rate, since the worst rate can sit on a group worth nothing', async () => {
    const list = await router().runGroupPerformance({ customer: williams, scope: scopeFromToken('dana'), view: 'margin_low' });
    const tools = list.groups.find((g) => g.name === 'Tools');
    expect(tools?.facts.map((f) => f.key)).toContain('group_sales');
    expect(answerFor(list).written).toContain('$3,200');
  });

  it('never carries the rate for a rep the feed hides margin from', async () => {
    // marginValue is a sort key and travels to the browser with the list, so the Pricing gate has to reach it too
    const scope = { ...scopeFromToken('priya'), allowedCategories: ['Revenue' as const] };
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size' });
    expect(list.groups.every((g) => g.marginValue === null)).toBe(true);
  });

  it.each([
    ['which product group has the worst margin', 'where they earn least'],
    ['which product group has the best margin', 'where they earn most'],
  ])('%s', async (question, title) => {
    const r = await pipeline().run('m3', scopeFromToken('dana'), `${question} for Williams Collective`, 'c3');
    expect(r.intent).toBe('group_performance');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain(title);
  });

  it('does not read a growth question as a margin one because the word appears', async () => {
    const r = await pipeline().run('m2', scopeFromToken('dana'), 'which product groups are growing for Williams Collective', 'c2');
    expect(r.answer?.written).toContain('where their growth is coming from');
  });
});
