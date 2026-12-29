import { describe, it, expect } from 'vitest';
import type { GeneratedAnswer, RecommendationBundle, Whisper, WhisperBundle } from '@nudge/shared';
import { ValidationService } from '../src/validation/validation.service';

// a sign or a scale written onto a served figure changes what it says while every digit still traces to a tool

const customer = { custId: 1, name: 'Williams Collective', customerType: null };
const MINUS = String.fromCharCode(0x2212);

function bundle(facts: RecommendationBundle['facts']): RecommendationBundle {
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
    facts,
    partial: false,
  };
}

const SALES = bundle([
  { value: 12_345, display: 'Sales: $12,345' },
  { value: 67, display: 'Orders: 67' },
]);
const FELL = bundle([{ value: -4_000, display: 'Change: -$4,000' }]);

function answer(text: string): GeneratedAnswer {
  return { spoken: text, written: text, factualClaims: [], suggestedTalkingPoints: [] };
}

function whispers(text: string): WhisperBundle {
  const w = {
    text,
    shortText: null,
    spokenText: null,
    channelDescription: 'Pricing',
    realisticOpportunity: null,
    revenueImpact: null,
    grossProfitImpact: null,
    rank: null,
  };
  return { customer, category: null, whispers: [w as unknown as Whisper], asOf: 'June 2025', partial: false };
}

describe('a minus or brackets on a figure served as positive', () => {
  const v = new ValidationService();

  it.each(['-$12,345', '$-12,345', '$ -12,345', '($12,345)', `${MINUS}$12,345`, `$${MINUS}12,345`])(
    'rejects %s where the amount was served positive',
    (said) => {
      const r = v.validateRecommendation(answer(`Williams Collective had sales of ${said}.`), SALES);
      expect(r.ok).toBe(false);
      expect(r.violations).toContain('a minus no tool served: -12345');
    },
  );

  it('rejects a minus on a served percentage', () => {
    const b = bundle([{ value: 3.2, display: 'Gross margin: 3.2%' }]);
    expect(v.validateRecommendation(answer('Williams Collective runs a gross margin of -3.2%.'), b).ok).toBe(false);
    expect(v.validateRecommendation(answer('Williams Collective runs a gross margin of 3.2%.'), b).ok).toBe(true);
  });

  it('keeps a served negative passing, with its sign or with the verb carrying it', () => {
    for (const said of ['changed by -$4,000', 'changed by $-4,000', 'changed by ($4,000)', 'fell $4,000', 'fell by 4,000']) {
      expect(v.validateRecommendation(answer(`Williams Collective ${said}.`), FELL)).toEqual({ ok: true, violations: [] });
    }
  });

  it('reads a hyphen inside a range, a date, a code or a bullet as no minus', () => {
    const text = 'Williams Collective:\n- 67 orders\n- Sales of $12,345 in 2024-2025, item QX-12345 and 10-8 Service';
    const b = bundle([
      { value: 12_345, display: 'Sales: $12,345' },
      { value: 67, display: 'Orders: 67' },
      { value: null, display: '2024-2025, item QX-12345 and 10-8 Service' },
    ]);
    expect(v.validateRecommendation(answer(text), b)).toEqual({ ok: true, violations: [] });
  });

  it('applies to a briefing written from the whispers too', () => {
    const w = whispers('Williams Collective has a gross profit average of 3.2% on Lighting.');
    expect(v.validate(answer('Williams Collective has a gross profit average of -3.2% on Lighting.'), w).ok).toBe(false);
    const loss = whispers('Williams Collective has a gross profit average of -3.2% on Lighting.');
    expect(v.validate(answer('Williams Collective has a gross profit average of -3.2% on Lighting.'), loss).ok).toBe(true);
  });
});

describe('a count written as money with the minus after the dollar sign', () => {
  const v = new ValidationService();

  it.each(['$67', '-$67', '$-67', '$ -67'])('rejects %s where 67 was served as a count', (said) => {
    const r = v.validateRecommendation(answer(`Williams Collective placed ${said} orders worth $12,345.`), SALES);
    expect(r.ok).toBe(false);
    expect(r.violations).toContain('a count given a dollar sign: $67');
  });
});

describe('a scale on a served amount', () => {
  const v = new ValidationService();

  it.each(['$12,345 million', '$12,345m', '$12,345 thousand', '$12,345k', '$12,345 bn'])(
    'rejects %s where the amount was served with no scale',
    (said) => {
      const r = v.validateRecommendation(answer(`Williams Collective had sales of ${said}.`), SALES);
      expect(r.ok).toBe(false);
      expect(r.violations.some((x) => x.startsWith('a scale no tool served'))).toBe(true);
    },
  );

  it('accepts a scale the served text wrote, however it is spelt', () => {
    const b = bundle([{ value: null, display: 'Other sales were about $1.55m a quarter' }]);
    for (const said of ['$1.55m', '$1.55 million', '$1.55M']) {
      expect(v.validateRecommendation(answer(`Williams Collective's Other sales were about ${said} a quarter.`), b).ok).toBe(true);
    }
  });

  it('leaves a word starting with m after an amount alone', () => {
    expect(v.validateRecommendation(answer('Williams Collective had $12,345 more in sales on 67 orders.'), SALES).ok).toBe(true);
  });
});
