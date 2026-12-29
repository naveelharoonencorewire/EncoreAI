import { describe, it, expect } from 'vitest';
import type { GeneratedAnswer, RecommendationBundle } from '@nudge/shared';
import { ValidationService } from '../src/validation/validation.service';

// a number check splitting "$12,345" into 12 and 345 passes an amount stitched together from two served figures as grounded

const customer = { custId: 1, name: 'Williams Collective', customerType: null };

function bundle(): RecommendationBundle {
  return {
    customer,
    asOf: 'June 2025',
    line: null,
    lineBought: null,
    application: null,
    pool: null,
    strengths: [],
    gaps: [],
    makersTheyBuy: [],
    whispers: [],
    facts: [
      { value: 12_345, display: 'Sales: $12,345' },
      { value: 67, display: 'Orders: 67' },
    ],
    partial: false,
  };
}

function answer(text: string): GeneratedAnswer {
  return { spoken: text, written: text, factualClaims: [], suggestedTalkingPoints: [] };
}

describe('a served amount is one figure, not its fragments', () => {
  const v = new ValidationService();

  it('rejects an amount recombined from two served figures', () => {
    const r = v.validateRecommendation(answer('Williams Collective had sales of $67,345.'), bundle());
    expect(r.ok).toBe(false);
    expect(r.violations.some((x) => x.includes('67345'))).toBe(true);
  });

  it('still rejects an amount that was never served at all', () => {
    expect(v.validateRecommendation(answer('Williams Collective had sales of $99,999.'), bundle()).ok).toBe(false);
  });

  it('accepts the served amount however it is written', () => {
    for (const said of ['$12,345', '12,345', '12345']) {
      expect(v.validateRecommendation(answer(`Williams Collective had sales of ${said} on 67 orders.`), bundle()).ok).toBe(true);
    }
  });

  it('keeps a decimal amount whole', () => {
    const b = bundle();
    b.facts = [{ value: 1_234.5, display: 'Sales: $1,234.50' }];
    expect(v.validateRecommendation(answer('Williams Collective sales were $1,234.50.'), b).ok).toBe(true);
    expect(v.validateRecommendation(answer('Williams Collective sales were $1,234.'), b).ok).toBe(false);
  });
});
