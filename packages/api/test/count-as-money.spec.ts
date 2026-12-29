import { describe, it, expect } from 'vitest';
import type { GeneratedAnswer, RecommendationBundle, Whisper, WhisperBundle } from '@nudge/shared';
import { ValidationService } from '../src/validation/validation.service';

// a count from their own sentence written with a dollar sign is money nothing served, though its digits were served

const customer = { custId: 162320, name: 'GREENHECK FAN COMPANY', customerType: null };
const SENTENCE =
  "Another opportunity is with Reducing Same Sku Ordered too Frequently. They've placed 7655 orders for ABB -OHBS2AJ1, over the last year, worth a total of $168,812. They should consider consolidate orders.";

function bundle(): RecommendationBundle {
  return {
    customer,
    asOf: 'February 2026',
    line: null,
    lineBought: null,
    application: null,
    pool: null,
    strengths: [],
    gaps: [],
    makersTheyBuy: [{ manufacturer: 'ABB', sales: 4_734_276, accounts: 1, items: 1 }],
    whispers: [],
    facts: [
      { value: null, display: SENTENCE },
      { value: 4_734_276, display: 'ABB already supplies $4,734,276 of what they buy' },
      { value: 7655, display: '7,655' },
    ],
    partial: false,
  };
}

function answer(text: string): GeneratedAnswer {
  return { spoken: text, written: text, factualClaims: [], suggestedTalkingPoints: [] };
}

describe('a count written as money', () => {
  const v = new ValidationService();

  it('rejects "$7655 orders" where the count was served as 7655 orders', () => {
    const r = v.validateRecommendation(
      answer('GREENHECK FAN COMPANY has $7655 orders for ABB -OHBS2AJ1 over the last year worth $168,812.'),
      bundle(),
    );
    expect(r.ok).toBe(false);
    expect(r.violations).toContain('a count given a dollar sign: $7655');
  });

  it('accepts the count without the sign, and the amounts with it', () => {
    const r = v.validateRecommendation(
      answer('GREENHECK FAN COMPANY placed 7,655 orders for ABB -OHBS2AJ1 over the last year worth $168,812, and ABB supplies $4,734,276.'),
      bundle(),
    );
    expect(r).toEqual({ ok: true, violations: [] });
  });

  it('accepts an amount served as a value with a money display, written in full or bare', () => {
    for (const said of ['$4,734,276', '$4734276', '4,734,276']) {
      expect(v.validateRecommendation(answer(`GREENHECK FAN COMPANY buys ${said} from ABB.`), bundle()).ok).toBe(true);
    }
  });

  it('holds the whisper path to the same rule, with the impact figures as amounts', () => {
    const whisper = {
      text: SENTENCE,
      shortText: null,
      spokenText: null,
      channelDescription: 'Order consolidation',
      realisticOpportunity: null,
      revenueImpact: 195_966,
      grossProfitImpact: null,
      rank: 3,
    } as unknown as Whisper;
    const b = { customer, asOf: 'February 2026', whispers: [whisper] } as unknown as WhisperBundle;
    expect(v.validate(answer('GREENHECK FAN COMPANY placed $7655 orders.'), b).violations).toContain('a count given a dollar sign: $7655');
    expect(v.validate(answer('GREENHECK FAN COMPANY placed 7655 orders, about $195,966 a year.'), b).ok).toBe(true);
    expect(v.validate(answer('GREENHECK FAN COMPANY is ranked $3.'), b).ok).toBe(false);
  });
});
