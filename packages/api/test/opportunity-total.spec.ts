import { describe, it, expect } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

describe('the total is computed, not refused and not guessed', () => {
  it('adds the open opportunities up', async () => {
    // asked for this a model obeying its rules answers "I can't add or combine figures", which is useless, so the addition happens in code instead
    const group = await router().runOpportunityTotal({ customer: williams, scope: scopeFromToken('dana') });
    expect(group.facts.length).toBeGreaterThan(0);
    const byKey = Object.fromEntries(group.facts.map((f) => [f.key, f.value]));
    expect(byKey.opportunity_total).toBeGreaterThan(0);
    expect(byKey.opportunity_lines).toBeGreaterThan(0);
  });

  it('sums the same basis the rep was quoted', async () => {
    // the whisper text quotes the gap, so the total sums gaps, since summing the realistic figure instead gives a total its own parts do not add to
    const data = new MockDataProvider();
    const group = await router(data).runOpportunityTotal({
      customer: williams,
      scope: scopeFromToken('dana'),
    });
    const whispers = await data.getWhispers(1, ['Revenue']);
    const expected = whispers
      .filter((w) => w.productCategory && (w.opportunityGap ?? 0) > 0)
      .reduce((s, w) => s + (w.opportunityGap ?? 0), 0);
    const total = group.facts.find((f) => f.key === 'opportunity_total')!;
    expect(total.value).toBe(Math.round(expected));
  });

  it('sums the wallet share gap alone, whichever row comes first on a line', async () => {
    // a quarterly fall and a concentration row carry a gap on the same line, so adding whichever came first would make the total depend on the order
    const data = new MockDataProvider();
    const own = await data.getWhispers(1, ['Revenue']);
    const wallet = own.find((w) => w.channelId === 201 && w.productCategory && (w.opportunityGap ?? 0) > 0)!;
    const fall = { ...wallet, id: 'fall', channelId: 203, opportunityGap: 900000, realisticOpportunity: 900000 };
    const concentrated = { ...wallet, id: 'concentrated', channelId: 206, opportunityGap: 5000000, realisticOpportunity: 9000000 };
    data.getWhispers = async () => [concentrated, fall, wallet];
    const group = await router(data).runOpportunityTotal({ customer: williams, scope: scopeFromToken('dana') });
    const byKey = Object.fromEntries(group.facts.map((f) => [f.key, f.value]));
    expect(byKey.opportunity_total).toBe(Math.round(wallet.opportunityGap!));
    expect(byKey.opportunity_realistic).toBe(Math.round(wallet.realisticOpportunity ?? 0));
    expect(byKey.opportunity_lines).toBe(1);
  });

  it('counts one product line once, however many whispers mention it', async () => {
    const group = await router().runOpportunityTotal({ customer: williams, scope: scopeFromToken('dana') });
    const lines = group.facts.find((f) => f.key === 'opportunity_lines')!.value!;
    const data = new MockDataProvider();
    const categories = new Set(
      (await data.getWhispers(1, ['Revenue']))
        .filter((w) => w.productCategory && (w.opportunityGap ?? 0) > 0)
        .map((w) => w.productCategory),
    );
    expect(lines).toBe(categories.size);
  });

  it('validates: the total traces to a fact like any other figure', async () => {
    const group = await router().runOpportunityTotal({ customer: williams, scope: scopeFromToken('dana') });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).returns(group);
    expect(new ValidationService().validateMetrics(answer, group).violations).toEqual([]);
  });

  it('gives a rep without the Revenue feed nothing to total', async () => {
    // otherwise a total becomes a side channel onto gated figures
    const scope = { ...scopeFromToken('dana'), allowedCategories: [] };
    const group = await router().runOpportunityTotal({ customer: williams, scope });
    expect(group.facts).toEqual([]);
  });
});

describe('a rep asking for a total gets one', () => {
  it.each([
    'give me a total of the potential revenue for Williams Collective',
    'what is the total opportunity for Williams Collective',
    'add up the potential for Williams Collective',
  ])('%s', async (question) => {
    const r = await pipeline().run('s1', scopeFromToken('dana'), question, 'c1');
    expect(r.intent).toBe('opportunity_total');
    expect(r.tool).toBe('GetOpportunityTotal');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').not.toContain("can't add");
  });

  it('does not steal a question that is not about totalling', async () => {
    const r = await pipeline().run('s2', scopeFromToken('dana'), 'what are their total orders for Williams Collective', 'c2');
    expect(r.intent).toBe('revenue_facts');
  });
});
