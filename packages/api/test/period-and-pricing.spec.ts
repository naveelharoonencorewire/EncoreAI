import { describe, it, expect } from 'vitest';
import { PERIOD_BUCKETS, windowFromText } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' };
const northgate = { custId: 165, name: 'Northgate Utilities', customerType: 'Utility' };

function answers(): AnswerGenerationService {
  return new AnswerGenerationService(new FakeLlmProvider());
}

describe('a period window never reaches a year', () => {
  it('spans one, three and six buckets and no more', () => {
    // a year is the annual rollup's to answer, so no window spans the whole series
    expect(PERIOD_BUCKETS.last_month).toBe(1);
    expect(PERIOD_BUCKETS.last_quarter).toBe(3);
    expect(PERIOD_BUCKETS.last_6_months).toBe(6);
    expect(Math.max(...Object.values(PERIOD_BUCKETS))).toBeLessThan(12);
  });

  it('compares the window against the one of equal length behind it', async () => {
    const summary = await router().runPeriod({
      customer: williams,
      scope: scopeFromToken('dana'),
      window: 'last_quarter',
      byGroup: false,
    });
    const fact = (key: string): number | null => summary.facts.find((f) => f.key === key)?.value ?? null;
    // the three newest buckets against the three behind them, not against a year
    expect(fact('period_sales')).toBe(92_000 + 88_000 + 95_000);
    expect(fact('period_previous_sales')).toBe(91_000 + 87_000 + 90_000);
    expect(fact('period_change')).toBe(7_000);
  });

  it('leaves the annual question with the revenue summary', async () => {
    const r = await pipeline().run('q1', scopeFromToken('dana'), 'what were the annual sales for Williams Collective', 'c1');
    expect(r.intent).toBe('revenue_facts');
  });

  it('splits by product group only when the question asked for it', async () => {
    const scope = scopeFromToken('dana');
    const r = router();
    const plain = await r.runPeriod({ customer: williams, scope, window: 'last_month', byGroup: false });
    const split = await r.runPeriod({ customer: williams, scope, window: 'last_month', byGroup: true });
    expect(plain.groups).toEqual([]);
    expect(split.groups.length).toBeGreaterThan(0);
    expect(split.groups[0].name).toBe('Plumbing Supplies');
  });

  it('keeps margin behind the Pricing feed', async () => {
    const scope = { ...scopeFromToken('priya'), allowedCategories: ['Revenue' as const] };
    const summary = await router().runPeriod({ customer: williams, scope, window: 'last_month', byGroup: false });
    const keys = summary.facts.map((f) => f.key);
    expect(keys).toContain('period_sales');
    expect(keys).not.toContain('period_margin');
    expect(keys).not.toContain('period_gross_profit');
  });

  it('validates: every figure traces to a served one', async () => {
    const summary = await router().runPeriod({
      customer: williams,
      scope: scopeFromToken('dana'),
      window: 'last_6_months',
      byGroup: true,
    });
    const v = new ValidationService().validatePeriod(answers().period(summary), summary);
    expect(v.violations).toEqual([]);
  });
});

describe('where the price is short', () => {
  it('names only the groups actually behind their model price', async () => {
    // one fixture group already earns more than the model, and calling that a shortfall would be a wrong reading of a right figure
    const risk = await router().runPricingRisk({ customer: williams, scope: scopeFromToken('dana') });
    expect(risk.gaps.map((g) => g.name)).toEqual(['Lighting', 'Plumbing Supplies']);
    expect(risk.gaps[0].facts.find((f) => f.key === 'gap_shortfall')?.display).toBe('$14,000');
  });

  it('is gated whole on the Pricing feed', async () => {
    const scope = { ...scopeFromToken('priya'), allowedCategories: ['Revenue' as const] };
    const risk = await router().runPricingRisk({ customer: williams, scope });
    expect(risk.facts).toEqual([]);
    expect(risk.gaps).toEqual([]);
  });

  it('answers the account question and still says it cannot name the items', async () => {
    const r = await pipeline().run('p1', scopeFromToken('dana'), 'where am I priced too low for Williams Collective', 'c2');
    expect(r.intent).toBe('pricing_risk');
    expect(r.tool).toBe('GetPricingRisk');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written).toContain('Lighting');
  });

  it('validates: every figure traces to a served one', async () => {
    const risk = await router().runPricingRisk({ customer: williams, scope: scopeFromToken('dana') });
    const v = new ValidationService().validatePricingRisk(answers().pricingRisk(risk), risk);
    expect(v.violations).toEqual([]);
  });
});

describe('frequently ordered items use their threshold, not an invented one', () => {
  it('says in the title what the threshold is', async () => {
    const list = await router().runFrequentItems({ customer: williams, scope: scopeFromToken('dana') });
    expect(list.title).toContain('13 times a year');
    expect(list.source).toBe('WebCustFreq');
    expect(list.items[0].label).toContain('Plumbing Supplies');
  });

  it('follows the Operations feed', async () => {
    const scope = { ...scopeFromToken('dana'), allowedCategories: ['Revenue' as const] };
    const list = await router().runFrequentItems({ customer: williams, scope });
    expect(list.items).toEqual([]);
  });

  it('says nothing clears the threshold rather than saying it has no figures', async () => {
    // most accounts have no item that clears their bar, so the empty case is the common one and has to read correctly
    const list = await router().runFrequentItems({
      customer: { custId: 999, name: 'Quiet Account', customerType: 'OEM' },
      scope: scopeFromToken('dana'),
    });
    const answer = answers().frequentItems(list);
    expect(answer.written).toContain('ordered often enough to flag');
    expect(answer.written).not.toContain("I don't have item figures");
  });

  it('routes the question rather than refusing it as a gap', async () => {
    const r = await pipeline().run('f1', scopeFromToken('dana'), 'which items are ordered too frequently for Williams Collective', 'c3');
    expect(r.intent).toBe('frequent_items');
    expect(r.tool).toBe('GetFrequentItems');
    expect(r.outcome).toBe('answered');
  });
});

describe('the peer breadth benchmark', () => {
  it('quotes the cohort figures when the cohort is real', async () => {
    const summary = await router().runRevenue({
      customer: williams,
      scope: scopeFromToken('dana'),
      focus: 'product_breadth',
    });
    const keys = summary.facts.map((f) => f.key);
    // both tables count the items and they agree, so the rep hears the count once
    const counts = keys.filter((k) => k === 'num_items_purchased' || k === 'distinct_items_bought');
    expect(counts).toHaveLength(1);
    expect(keys).toContain('peer_average_items');
    expect(keys).toContain('peer_good_items');
  });

  it('suppresses them for the untyped cohort, where the average is 2.4 items', async () => {
    // most of their accounts sit in that bucket, and comparing against it tells a rep nothing
    const summary = await router().runRevenue({
      customer: northgate,
      scope: scopeFromToken('dana'),
      focus: 'product_breadth',
    });
    const keys = summary.facts.map((f) => f.key);
    expect(keys.filter((k) => k === 'num_items_purchased' || k === 'distinct_items_bought')).toHaveLength(1);
    expect(keys).not.toContain('peer_average_items');
    expect(keys).not.toContain('peer_good_items');
  });
});

describe('the item views never share a cache entry', () => {
  it('keeps the period ranking and the lapsed list apart', async () => {
    // a shared entry answers what has fallen away with the previous question's top sellers verbatim
    const r = router();
    const scope = scopeFromToken('dana');
    const period = await r.runItems({ customer: williams, scope, sort: 'sales', window: 'last_quarter' });
    const lapsed = await r.runItems({ customer: williams, scope, sort: 'sales', view: 'lapsed' });
    const top = await r.runItems({ customer: williams, scope, sort: 'sales' });
    expect(period.title).toContain('last quarter');
    expect(lapsed.title).toContain('have not bought');
    expect(top.title).toContain('top items by sales');
    const titles = new Set([period.title, lapsed.title, top.title]);
    expect(titles.size).toBe(3);
    expect(lapsed.items.map((i) => i.label)).not.toEqual(period.items.map((i) => i.label));
  });

  it('keeps two different windows apart', async () => {
    const r = router();
    const scope = scopeFromToken('dana');
    const q = await r.runItems({ customer: williams, scope, sort: 'sales', window: 'last_quarter' });
    const m = await r.runItems({ customer: williams, scope, sort: 'sales', window: 'last_month' });
    expect(q.title).not.toBe(m.title);
    expect(q.items[0].facts[0].value).not.toBe(m.items[0].facts[0].value);
  });
});

describe('a window their tables cannot produce', () => {
  it('maps a counted window to the nearest one held rather than the widest', () => {
    // the model reaches for six months for every one of these, so the mapping is done in code
    expect(windowFromText('sales in the last two weeks')).toBe('last_month');
    expect(windowFromText('sales in the last three months')).toBe('last_quarter');
    expect(windowFromText('sales in the last seven months')).toBe('last_6_months');
  });

  it('reads a spoken number as well as a digit', () => {
    expect(windowFromText('the last 3 months')).toBe('last_quarter');
    expect(windowFromText('the last six weeks')).toBe('last_month');
  });

  it('leaves a named window alone, so the model keeps the ones it gets right', () => {
    // except the last quarter, which the model dropped half the time when it asked back, and which can only mean the one window
    expect(windowFromText('sales last quarter')).toBe('last_quarter');
    expect(windowFromText('sales last month')).toBeNull();
    expect(windowFromText('how are they doing')).toBeNull();
  });

  // seven months snapped to the nearest of their three windows comes back as six, which is a month of sales short
  it('answers a seven month question with seven months of their columns', async () => {
    const p = pipeline();
    // the account comes first so the turn under test is only about the window
    await p.run('w1', scopeFromToken('dana'), 'brief me on Williams Collective', 'c0');
    const r = await p.run('w1', scopeFromToken('dana'), 'what were their sales in the last seven months', 'c1');
    expect(r.outcome).toBe('answered');
    // seven whole calendar months back from the last complete one, named as they are, since they are no window
    expect(r.answer?.written).toContain('December 2024 to June 2025');
    // the rep is never shown a figure under a period nobody holds
    expect(r.answer?.written).not.toContain('the last six months');
  });
});
