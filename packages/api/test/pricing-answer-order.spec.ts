import { describe, expect, it } from 'vitest';
import { buildModelGaps } from '../src/data/pricing-risk-facts';

// the sentence runs sales, gross profit, the rate, the rate it should be, and only then what has been lost

const row = { name: 'PLC', currentProfit: 127_846, modelProfit: 175_117, sales: 761_379 };

describe('a pricing gap reads in the order it was asked for', () => {
  it('leads with what the group is worth and ends with the shortfall', () => {
    const [gap] = buildModelGaps([row]);
    expect(gap.facts.map((f) => f.key)).toEqual([
      'gap_sales',
      'gap_current',
      'gap_current_margin',
      'gap_model_margin',
      'gap_model',
      'gap_shortfall',
    ]);
  });

  it('serves the model price as a rate, which is what a rep argues a price off', () => {
    const [gap] = buildModelGaps([row]);
    const today = gap.facts.find((f) => f.key === 'gap_current_margin');
    const model = gap.facts.find((f) => f.key === 'gap_model_margin');
    expect(today?.display).toBe('16.8%');
    expect(model?.display).toBe('23.0%');
  });

  it('still ranks the groups by the shortfall rather than by what leads the line', () => {
    const gaps = buildModelGaps([
      { name: 'Small', currentProfit: 10, modelProfit: 20, sales: 5_000_000 },
      { name: 'Big', currentProfit: 100, modelProfit: 5_000, sales: 1_000 },
    ]);
    expect(gaps.map((g) => g.name)).toEqual(['Big', 'Small']);
  });

  it('leaves the rates off when the group has no sales to divide by', () => {
    // a rate against zero sales is not a figure, and serving it would put an invented percentage in front of a rep
    const [gap] = buildModelGaps([{ name: 'Empty', currentProfit: 10, modelProfit: 20, sales: 0 }]);
    expect(gap.facts.map((f) => f.key)).not.toContain('gap_current_margin');
    expect(gap.facts.map((f) => f.key)).toContain('gap_shortfall');
  });
});
