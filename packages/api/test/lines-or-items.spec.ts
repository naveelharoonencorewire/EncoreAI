import { describe, it, expect } from 'vitest';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// how many product lines and how many SKUs are two questions with two answers, and the heading says two years since both counts cover two years

const scope = scopeFromToken('dana');

describe('product lines and SKUs are two questions', () => {
  it('answers product lines with the group counts over two years', async () => {
    const r = await pipeline().run(
      'l1',
      scope,
      'How many product lines does Williams Collective buy? How many should they be buying?',
      'l1',
    );
    const written = r.answer?.written ?? '';
    expect(r.tool).toBe('GetRevenueSummary');
    expect(written.split('\n')[0]).toContain('over the last two years');
    expect(written).toContain('Product groups purchased over the last two years');
    expect(written).toContain('Potential product groups');
    expect(written).not.toContain('Distinct items');
    expect(written).not.toContain('A typical account of this type buys');
    expect(written).not.toContain('a target for how many items');
    expect(r.spans.find((s) => s.stage === 'validate')?.status).toBe('ok');
  });

  it('answers SKUs with the item counts over two years, the span their item columns hold', async () => {
    const r = await pipeline().run('l2', scope, 'How many skus does Williams Collective buy? How many should they be buying?', 'l2');
    const written = r.answer?.written ?? '';
    expect(written.split('\n')[0]).toContain('over the last two years');
    expect(written).not.toContain('over the last year');
    expect(written).toMatch(/Distinct items (?:purchased|bought) over the last two years/);
    expect(written).toContain('A typical account of this type buys over the last two years');
    expect(written).not.toContain('Product groups purchased');
    expect(written).not.toContain('Potential product groups');
    expect(written).toMatch(/Distinct items|A typical account of this type buys/);
    // the first label already says the period, so the line read out says it once
    const spoken = r.answer?.spoken ?? '';
    expect(spoken).toMatch(/Distinct items (?:purchased|bought) over the last two years \d/);
    expect(spoken).not.toContain('over the last two years, over the last two years');
  });

  it('answers both when both are asked', async () => {
    const r = await pipeline().run('l3', scope, 'How many product lines and items does Williams Collective buy?', 'l3');
    const written = r.answer?.written ?? '';
    expect(written).toContain('Product groups purchased');
    expect(written).toMatch(/Distinct items|A typical account of this type buys/);
  });
});
