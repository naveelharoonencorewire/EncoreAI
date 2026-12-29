import { describe, it, expect } from 'vitest';
import type { GeneratedAnswer, WhisperBundle } from '@nudge/shared';
import { ValidationService } from '../src/validation/validation.service';

const bundle: WhisperBundle = {
  customer: { custId: 1, name: 'Williams Collective', customerType: 'Government' },
  category: 'Revenue',
  whispers: [
    {
      id: '1-203',
      custId: 1,
      customerName: 'Williams Collective',
      category: 'Revenue',
      channelId: 203,
      channelDescription: 'Reversing Sales Declines in Product Lines',
      text: 'Sales of Power Generation were $3,641 in the most recent quarter.',
      spokenText: null,
      shortText: 'Power Generation dropped to $3,641.',
      productCategory: 'Power Generation',
      opportunityGap: null,
      realisticOpportunity: 80269,
      revenueImpact: 80269,
      grossProfitImpact: null,
      rank: 1,
      evidence: { asOf: 'June 2025', source: 'NudgeWhispers' },
    },
  ],
  asOf: 'June 2025',
  partial: false,
};

function answer(text: string): GeneratedAnswer {
  return { spoken: text, written: text, factualClaims: [], suggestedTalkingPoints: [] };
}

describe('ValidationService', () => {
  const v = new ValidationService();

  it('passes an answer grounded in the whispers', () => {
    expect(v.validate(answer('Williams Collective: Power Generation fell to $3,641 last quarter.'), bundle).ok).toBe(true);
  });

  it('allows re-voicing the framing as long as the figures are exact', () => {
    // different wording and the same number, which is the grounded-paraphrase rule
    const reworded = 'Worth a word with Williams Collective: their Power Generation line slid to $3,641.';
    expect(v.validate(answer(reworded), bundle).ok).toBe(true);
  });

  it('rejects a hallucinated number', () => {
    expect(v.validate(answer('Williams Collective sales are up 99%.'), bundle).ok).toBe(false);
  });

  it('rejects a missing customer name', () => {
    expect(v.validate(answer('Power Generation fell to $3,641.'), bundle).ok).toBe(false);
  });
});
