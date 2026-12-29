import { describe, it, expect } from 'vitest';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

describe('one table read four ways', () => {
  it('ranks by sales when the question is about size', async () => {
    const list = await router().runGroupPerformance({
      customer: williams,
      scope: scopeFromToken('dana'),
      view: 'size',
    });
    expect(list.groups[0].name).toBe('Plumbing Supplies');
    const sales = list.groups.map((g) => g.sales);
    expect([...sales].sort((a, b) => b - a)).toEqual(sales);
  });

  it('leads with the biggest riser on a growth question and the biggest faller on a decline one', async () => {
    const scope = scopeFromToken('dana');
    const r = router();
    const growth = await r.runGroupPerformance({ customer: williams, scope, view: 'growth' });
    const decline = await r.runGroupPerformance({ customer: williams, scope, view: 'decline' });
    expect(growth.groups[0].name).toBe('Plumbing Supplies');
    expect(growth.groups[0].changeValue).toBe(80_000);
    expect(decline.groups[0].name).toBe('Lighting');
    expect(decline.groups[0].changeValue).toBe(-180_000);
  });

  it('never lists a growing group under a decline question', async () => {
    // where every group at the account has grown, none may be read back as moving the wrong way
    const scope = scopeFromToken('dana');
    const r = router();
    const growth = await r.runGroupPerformance({ customer: williams, scope, view: 'growth' });
    const decline = await r.runGroupPerformance({ customer: williams, scope, view: 'decline' });
    expect(growth.groups.every((g) => (g.changeValue ?? 0) > 0)).toBe(true);
    expect(decline.groups.every((g) => (g.changeValue ?? 0) < 0)).toBe(true);
    expect(decline.groups).toHaveLength(1);
  });

  it('says nothing is down rather than saying it holds nothing', async () => {
    const list = await router().runGroupPerformance({
      customer: { custId: 165, name: 'Northgate Utilities', customerType: 'Utility' },
      scope: scopeFromToken('dana'),
      view: 'growth',
    });
    // the account has groups and one of them grew, so the empty case is forced by asking the other way
    const flat = { ...list, groups: [], view: 'decline' as const };
    const answer = new AnswerGenerationService(new FakeLlmProvider()).groupPerformance(flat);
    expect(answer.written).toContain('is down on last year');
    expect(answer.written).not.toContain("I don't have");
  });

  it('takes the share of every group, not of the five it reads out', async () => {
    // the top five are what a rep hears, and a share of those alone would overstate every one of them
    const list = await router().runGroupPerformance({
      customer: williams,
      scope: scopeFromToken('dana'),
      view: 'concentration',
    });
    const total = list.totals.find((f) => f.key === 'group_total_sales');
    expect(total?.value).toBe(1_103_200);
    const share = list.totals.find((f) => f.key === 'top_group_share');
    expect(share?.display).toBe('54.4%');
  });
});

describe('the margin inside a group answer follows the Pricing feed', () => {
  it('gives a rep without Pricing the sales but never the margin', async () => {
    // priya has Revenue and not Pricing, and without this priya reads the margin the Pricing whisper gate hides
    const scope = { ...scopeFromToken('priya'), allowedCategories: ['Revenue' as const] };
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size' });
    const keys = list.groups.flatMap((g) => g.facts.map((f) => f.key));
    expect(keys).toContain('group_sales');
    expect(keys).not.toContain('group_margin');
    expect(keys).not.toContain('group_gross_profit');
  });

  it('gives a rep without the Revenue feed nothing at all', async () => {
    const scope = { ...scopeFromToken('dana'), allowedCategories: [] };
    const list = await router().runGroupPerformance({ customer: williams, scope, view: 'size' });
    expect(list.groups).toEqual([]);
    const answer = new AnswerGenerationService(new FakeLlmProvider()).groupPerformance(list);
    expect(answer.written).toContain("I don't have a product-group breakdown");
    expect(answer.written).not.toContain('Plumbing');
  });
});

describe('every figure in the answer traces to a served one', () => {
  it.each(['size', 'growth', 'decline', 'concentration', 'margin'] as const)('%s', async (view) => {
    const list = await router().runGroupPerformance({
      customer: williams,
      scope: scopeFromToken('dana'),
      view,
    });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).groupPerformance(list);
    const v = new ValidationService().validateGroupPerformance(answer, list);
    expect(v.violations).toEqual([]);
  });
});

describe('a rep asking in words gets there', () => {
  it.each([
    ['what are the largest product groups', 'size'],
    ['which product categories are growing', 'growth'],
    ['which product groups are shrinking', 'decline'],
    ['how concentrated are their sales', 'concentration'],
  ])('%s', async (question, view) => {
    const r = await pipeline().run('g1', scopeFromToken('dana'), `${question} for Williams Collective`, 'c1');
    expect(r.intent).toBe('group_performance');
    expect(r.tool).toBe('GetProductGroupPerformance');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain(
      view === 'concentration' ? 'how concentrated' : view === 'size' ? 'largest' : view === 'growth' ? 'growth' : 'wrong way',
    );
  });

  it('leaves the naming question with the list that names them', async () => {
    // the two intents are a hair apart, and the figures one taking this would answer a different question
    const r = await pipeline().run('g2', scopeFromToken('dana'), 'what product groups is Williams Collective not buying', 'c2');
    expect(r.intent).toBe('product_groups');
  });

  it('leaves a count question with the revenue summary', async () => {
    const r = await pipeline().run('g3', scopeFromToken('dana'), 'how many product groups does Williams Collective buy from', 'c3');
    expect(r.intent).toBe('revenue_facts');
  });

  it('leaves top items with the item list', async () => {
    const r = await pipeline().run('g4', scopeFromToken('dana'), 'what are the top items for Williams Collective', 'c4');
    expect(r.intent).toBe('item_facts');
  });
});
