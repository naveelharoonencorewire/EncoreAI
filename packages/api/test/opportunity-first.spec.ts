import { describe, it, expect } from 'vitest';
import type { GeneratedAnswer } from '@nudge/shared';
import { opportunityFirst } from '../src/pipeline/stacked-parts';

// asked for the largest opportunity, the groups an account buys nothing in came first though the largest opportunity was a group it already buys a little of

const answer = (written: string): GeneratedAnswer => ({ spoken: written, written, factualClaims: [], suggestedTalkingPoints: [] });
const gaps = answer('## Whitten Solutions - product groups they buy nothing in');
const ranked = answer('- Electronics: purchased $787 over the last 24 months, potential $356,275.');

describe('the order of the parts when the rep asks for the largest opportunity', () => {
  it('puts the ranked opportunities before the groups they buy nothing in', () => {
    const q = "What product lines should Whitten Solutions be buying? What's my largest opportunity? Then next largest?";
    expect(opportunityFirst(q, 'product_groups', gaps, [ranked], ['revenue'])).toEqual([ranked, gaps]);
  });

  it('keeps the order the rep asked in otherwise', () => {
    expect(opportunityFirst('What product lines should they be buying?', 'product_groups', gaps, [ranked], ['revenue'])).toEqual([
      gaps,
      ranked,
    ]);
    expect(opportunityFirst("What's my largest opportunity?", 'customer_briefing', gaps, [ranked], ['revenue'])).toEqual([gaps, ranked]);
    expect(opportunityFirst("What's my largest opportunity?", 'product_groups', gaps, [ranked], ['period_sales'])).toEqual([gaps, ranked]);
  });
});
