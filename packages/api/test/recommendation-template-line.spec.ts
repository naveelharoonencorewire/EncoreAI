import { describe, it, expect } from 'vitest';
import { GROUP_SALES_PERIOD } from '@nudge/shared';
import type { RecommendationBundle } from '@nudge/shared';
import { recommendationTemplateAnswer } from '../src/answer/recommendation-answer';
import { ValidationService } from '../src/validation/validation.service';

function bundle(line: string | null, lineBought: string | null, gaps: string[] = ['Lighting']): RecommendationBundle {
  return {
    customer: { custId: 7, name: 'Shelton Enterprises', customerType: null },
    asOf: 'June 2025',
    line,
    application: null,
    pool: null,
    strengths: [
      { name: 'Plumbing Supplies', thisYear: '$120,400', lastYear: '$98,200' },
      { name: 'Electronics', thisYear: '$6,100', lastYear: null },
    ] as RecommendationBundle['strengths'],
    gaps,
    lineBought,
    makersTheyBuy: [],
    whispers: [],
    facts: [
      { value: null, display: 'Plumbing Supplies: $120,400 this year against $98,200 last year, up on last year' },
      { value: null, display: 'Electronics: $6,100 this year' },
      ...(line && lineBought ? [{ value: null, display: `${line}: ${lineBought} ${GROUP_SALES_PERIOD}` }] : []),
    ],
    partial: false,
  };
}

describe('the recommendation fallback when the recommendation landed on one line', () => {
  it('opens on that line and its two year figure, not on their biggest group', () => {
    const a = recommendationTemplateAnswer(bundle('Electronics', '$13,563'));
    expect(a.spoken.startsWith('Electronics is the line to grow with Shelton Enterprises')).toBe(true);
    expect(a.spoken).toContain('$13,563');
    expect(a.written.split('\n')[1]).toBe(`- Electronics, the line to grow: $13,563 ${GROUP_SALES_PERIOD}`);
  });

  it('says they buy nothing in it when it is one of their gaps', () => {
    const a = recommendationTemplateAnswer(bundle('Lighting', null));
    expect(a.spoken.startsWith('Lighting is the line to bring to Shelton Enterprises, and they buy nothing in it yet.')).toBe(true);
  });

  it('claims nothing about buying when the line is neither bought nor a listed gap', () => {
    const a = recommendationTemplateAnswer(bundle('Control', null, []));
    expect(a.spoken.startsWith('Control is the line to bring to Shelton Enterprises.')).toBe(true);
    expect(a.spoken).not.toContain('nothing in it');
  });

  it('keeps the old opening when no line was chosen', () => {
    expect(recommendationTemplateAnswer(bundle(null, null)).spoken.startsWith('Here is what Shelton Enterprises buys.')).toBe(true);
  });

  it.each([
    ['Electronics', '$13,563'],
    ['Lighting', null],
    [null, null],
  ] as const)('passes the recommendation check with line %s', (line, bought) => {
    const b = bundle(line, bought);
    expect(new ValidationService().validateRecommendation(recommendationTemplateAnswer(b), b).ok).toBe(true);
  });
});
