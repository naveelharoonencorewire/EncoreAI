import { describe, expect, it } from 'vitest';
import { TOOLS } from '@nudge/shared';
import { GOLDEN } from '../eval/golden-cases';

// the golden set is the offline proof each tool still answers with its figures, so a tool no case expects can break with the set still green
describe('the golden set', () => {
  it('has a case that expects each of the sixteen tools', () => {
    const expected = new Set(GOLDEN.map((c) => c.expect.tool));
    expect(TOOLS.filter((t) => !expected.has(t))).toEqual([]);
  });

  it('gives every case a name of its own', () => {
    expect(new Set(GOLDEN.map((c) => c.id)).size).toBe(GOLDEN.length);
  });
});
