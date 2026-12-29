import { describe, it, expect } from 'vitest';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// asked what an account bought, a rep gets what they bought, since gross profit answers a question nobody asked

const scope = scopeFromToken('dana');
const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' as string | null };

const labels = (facts: readonly { label: string }[]): string => facts.map((f) => f.label).join(' | ');

describe('a sales question is answered with sales', () => {
  it('leaves gross profit out of a headline read', async () => {
    const m = await router().runRevenue({ customer: williams, focus: 'headline', scope });
    const said = labels(m.facts);
    expect(said).not.toMatch(/gross profit/i);
    expect(said).not.toMatch(/gross margin/i);
    expect(said).toMatch(/sales/i);
  });

  // the windowed read is the one a rep gets for "what did I sell in the last six months", so it must not carry the profit
  it('leaves it out of a windowed revenue read', async () => {
    const m = await router().runRevenue({ customer: williams, focus: 'headline', scope, window: 'last_6_months' });
    const said = labels(m.facts);
    expect(said).not.toMatch(/gross profit/i);
    expect(said).not.toMatch(/gross margin/i);
    expect(said).toMatch(/sales/i);
  });

  it('leaves it out of a period read as well', async () => {
    const m = await router().runPeriod({ customer: williams, scope, window: 'last_month', byGroup: false });
    const said = labels(m.facts);
    expect(said).not.toMatch(/gross profit/i);
    expect(said).not.toMatch(/gross margin/i);
    expect(said).toMatch(/sales/i);
  });

  // asking how the margin moved over time is answered by the period read and by nothing else, so it has to survive
  it('still answers a margin question over a window', async () => {
    const m = await router().runPeriod({ customer: williams, scope, window: 'last_month', byGroup: false, wantsMargin: true });
    expect(labels(m.facts)).toMatch(/gross profit|gross margin/i);
  });

  // the figure is still theirs and still served the moment the question is about it, which is the whole of the rule
  it('still answers a margin question with margin', async () => {
    const m = await router().runRevenue({ customer: williams, focus: 'margin', scope });
    expect(labels(m.facts)).toMatch(/gross margin|gross profit/i);
  });
});
