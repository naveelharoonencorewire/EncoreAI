import { describe, it, expect } from 'vitest';
import type { RecommendationBundle } from '@nudge/shared';
import { tidiedRecommendation } from '../src/answer/recommendation-answer';

// a recommendation with no makers on record said so unasked, and put item codes in the question meant for the customer

const bundle = (makers: string[] = []): RecommendationBundle =>
  ({
    customer: { custId: 1, name: 'Gannon Technologies', customerType: 'Government' },
    line: 'Lighting',
    pool: makers.length > 0 ? { makers: makers.map((m) => ({ manufacturer: m })) } : null,
    makersTheyBuy: [],
  }) as unknown as RecommendationBundle;

const p05 = {
  spoken: 'Gannon Technologies already buys Lighting heavily. Ask them: "Can we look at where item 7290 or item 22283 could be expanded?"',
  written:
    'The items already in the account are item 7290 and item 22283, and there are no makers shown for Lighting. Their records do not show which makers supply that line. Ask them: "Can we review your Lighting needs and look at where item 7290 or item 22283 could be expanded?"',
};

describe('a recommendation the server tidies', () => {
  it('takes out a note that no maker is on record when the rep never asked about makers', () => {
    const r = tidiedRecommendation(p05, bundle(), 'I want to sell lighting to Gannon Technologies');
    expect(r.written).toContain('The items already in the account are item 7290 and item 22283.');
    expect(r.written).not.toMatch(/maker/i);
  });

  it('keeps it when the rep asked which makers or brands to lead with', () => {
    const r = tidiedRecommendation(p05, bundle(), 'which brands of lighting should I lead with at Gannon Technologies?');
    expect(r.written).toContain('Their records do not show which makers supply that line.');
  });

  it('puts the line in the question to the customer in place of item codes', () => {
    const r = tidiedRecommendation(p05, bundle(), 'I want to sell lighting to Gannon Technologies');
    expect(r.written).toContain('Ask them: "Which Lighting items would you add to your next order?"');
    expect(r.spoken).toContain('Ask them: "Which Lighting items would you add to your next order?"');
    expect(r.written).toContain('item 7290');
  });

  it('replaces a question that asks the customer about item codes in words', () => {
    const draft = { spoken: 'x', written: 'Ask them: "Can we look at the item codes you already buy most often?"' };
    expect(tidiedRecommendation(draft, bundle(), 'sell lighting').written).toBe(
      'Ask them: "Which Lighting items would you add to your next order?"',
    );
  });

  it('leaves a question with no code, and a maker line where makers were served', () => {
    const draft = { spoken: 'x', written: 'Eaton is not yet in the door. Ask them: "Which Lighting jobs are coming up?"' };
    expect(tidiedRecommendation(draft, bundle(['Eaton']), 'sell lighting').written).toBe(draft.written);
  });
});
