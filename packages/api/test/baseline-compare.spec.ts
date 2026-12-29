import { describe, expect, it } from 'vitest';
import { addToBaseline, compareToBaseline, comparisonLines } from '../eval/baseline-compare';

const BASE = { runs: 3, recorded: '2026-11-19', cases: { steady: 3, flaky: 2, broke: 3, better: 1, always: 1, retired: 3 } };

describe('comparing a run with its baseline case by case', () => {
  it('fails only a case whose drop chance cannot explain', () => {
    const c = compareToBaseline(BASE, { steady: 3, flaky: 1, broke: 0, better: 3, always: 1, added: 2 }, 3);
    expect(c.dropped.map((l) => l.split('  ').pop())).toEqual(['broke']);
    expect(c.wobbled.map((l) => l.split('  ').pop())).toEqual(['flaky']);
    expect(c.gained.map((l) => l.split('  ').pop())).toEqual(['better']);
    expect(c.missed.map((l) => l.split('  ').pop())).toEqual(['always']);
    expect(c.fresh).toEqual(['2/3  added']);
    expect(c.gone).toEqual(['retired']);
  });

  it('prints a case that went from 3 of 3 to none with its chance', () => {
    const lines = comparisonLines(compareToBaseline(BASE, { broke: 0 }, 3));
    expect(lines).toContain('  DROPPED 3/3 -> 0/3  (chance 0.008)  broke');
  });

  it('adds runs to the baseline, counting a case it never had from zero', () => {
    expect(addToBaseline({ runs: 3, recorded: 'x', cases: { a: 3 } }, { a: 1, b: 1 }, 1, '2026-11-20')).toEqual({
      runs: 4,
      recorded: '2026-11-20',
      cases: { a: 4, b: 1 },
    });
  });
});
