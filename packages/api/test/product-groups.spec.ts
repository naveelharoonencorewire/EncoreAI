import { describe, it, expect } from 'vitest';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

describe('the product-group list answers "which", not just "how many"', () => {
  it('names every group and splits buying from gap', async () => {
    const list = await router().runProductGroups({
      customer: williams,
      scope: scopeFromToken('dana'),
      filter: 'all',
    });
    expect(list.potentialCount).toBe(18);
    expect(list.buyingCount).toBe(10);
    expect(list.groups).toHaveLength(18);
    expect(list.groups.filter((g) => g.buying)).toHaveLength(10);
  });

  it('agrees with the counts GetRevenueSummary reports', async () => {
    // these come from two different tables, and a rep hearing "10 of 18" then a list of a different length would rightly stop trusting both
    const r = router();
    const scope = scopeFromToken('dana');
    const [groups, revenue] = await Promise.all([
      r.runProductGroups({ customer: williams, scope, filter: 'all' }),
      r.runRevenue({ customer: williams, scope, focus: 'product_breadth' }),
    ]);
    const fact = (key: string): number | null => revenue.facts.find((f) => f.key === key)?.value ?? null;
    expect(fact('product_groups_purchased')).toBe(groups.buyingCount);
    expect(fact('potential_product_groups')).toBe(groups.potentialCount);
  });

  it('returns only the gap when asked for it, keeping the counts whole', async () => {
    const list = await router().runProductGroups({
      customer: williams,
      scope: scopeFromToken('dana'),
      filter: 'gap',
    });
    expect(list.groups.every((g) => !g.buying)).toBe(true);
    expect(list.groups).toHaveLength(8);
    // the counts describe the whole account, so a rep asking what they are not buying still has "8 of 18" to make sense of it
    expect(list.buyingCount).toBe(10);
    expect(list.potentialCount).toBe(18);
  });

  it('leads the gap with the biggest target, not the alphabet', async () => {
    // the rows share a zero spend, so SQL can only order them by name and the largest target is buried
    const list = await router().runProductGroups({
      customer: williams,
      scope: scopeFromToken('dana'),
      filter: 'gap',
    });
    expect(list.groups[0].name).toBe('Electronics');
    const targets = list.groups.map((g) => g.target?.value ?? 0);
    expect([...targets].sort((a, b) => b - a)).toEqual(targets);
  });

  it('returns only what they buy when asked for that', async () => {
    const list = await router().runProductGroups({
      customer: williams,
      scope: scopeFromToken('dana'),
      filter: 'buying',
    });
    expect(list.groups).toHaveLength(10);
    expect(list.groups.every((g) => g.buying)).toBe(true);
  });
});

describe('the category spend is shown with the period it actually covers', () => {
  it('quotes the spend against twenty four months and never against a year', async () => {
    // the column sums to both annual rollups together, so calling it last year would double what they spent
    const list = await router().runProductGroups({
      customer: williams,
      scope: scopeFromToken('dana'),
      filter: 'all',
    });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).productGroups(list);
    const text = `${answer.spoken}\n${answer.written}`;
    expect(text.toLowerCase()).not.toContain('last year');
    // the target is still never quoted, being the whisper's own figure rounded
    expect(text.toLowerCase()).not.toContain('target');
    expect(text).toContain('two years');
    expect(text).toMatch(/\$[\d,]+/);
    expect(text).toContain('Electronics');
  });

  it('validates: every figure spoken traces to a count or a target', async () => {
    const list = await router().runProductGroups({
      customer: williams,
      scope: scopeFromToken('dana'),
      filter: 'all',
    });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).productGroups(list);
    const v = new ValidationService().validateProductGroups(answer, list);
    expect(v.violations).toEqual([]);
    expect(v.ok).toBe(true);
  });
});

describe('the Revenue feed gates the list, as it gates the counts', () => {
  it('gives a rep without the Revenue feed nothing, and does not hint it exists', async () => {
    const scope = { ...scopeFromToken('dana'), allowedCategories: [] };
    const list = await router().runProductGroups({ customer: williams, scope, filter: 'all' });
    expect(list.groups).toEqual([]);
    expect(list.potentialCount).toBe(0);
    const answer = new AnswerGenerationService(new FakeLlmProvider()).productGroups(list);
    expect(answer.written).toContain("I don't have product groups");
    expect(answer.written).not.toContain('Electronics');
  });
});

describe('a rep asking in words gets there', () => {
  it.each([
    ['what are the eighteen potential product groups', 'all'],
    ['which product groups do they buy', 'buying'],
    ['what product groups are they not buying', 'gap'],
    ['where is the whitespace in their product categories', 'gap'],
  ])('%s', async (question, filter) => {
    const r = await pipeline().run('s1', scopeFromToken('dana'), `${question} for Williams Collective`, 'c1');
    expect(r.intent).toBe('product_groups');
    expect(r.tool).toBe('GetCustomerProductGroups');
    expect(r.outcome).toBe('answered');
    // the filter decides whether the rep hears the gap or the whole list
    if (filter === 'gap') expect(r.answer?.written).toContain('buy nothing in');
    if (filter === 'buying') expect(r.answer?.written).toContain('they buy');
  });

  it('still sends a COUNT question to the revenue summary, not the list', async () => {
    // "how many" is already answered elsewhere and must not be stolen by this intent
    const r = await pipeline().run('s2', scopeFromToken('dana'), 'how many product groups does Williams Collective buy from', 'c2');
    expect(r.intent).toBe('revenue_facts');
    expect(r.tool).toBe('GetRevenueSummary');
  });

  it('answers the follow-up rather than refusing it', async () => {
    // "18 potential product groups" followed by asking which must get the list, not a refusal
    const p = pipeline();
    await p.run('s3', scopeFromToken('dana'), 'how many product groups does Williams Collective buy from', 'c3');
    const r = await p.run('s3', scopeFromToken('dana'), 'what are they', 'c4');
    expect(r.answer?.written ?? '').not.toContain("can't break down");
  });
});

// read aloud, the whole list must not name a group the account buys nothing in beside the count of those it buys
describe('the whole list read aloud', () => {
  it('names only the groups the account buys and points at the screen for the rest', async () => {
    const full = await router().runProductGroups({ customer: williams, scope: scopeFromToken('dana'), filter: 'all' });
    const bought = full.groups.filter((g) => g.buying).slice(0, 3);
    const gaps = full.groups.filter((g) => !g.buying);
    const list = { ...full, groups: [...bought, ...gaps], buyingCount: bought.length };
    const spoken = new AnswerGenerationService(new FakeLlmProvider()).productGroups(list).spoken;
    for (const g of bought) expect(spoken).toContain(g.name);
    for (const g of gaps) expect(spoken, g.name).not.toContain(g.name);
    expect(spoken).toContain('The ones they buy nothing in are on screen.');
  });
});
