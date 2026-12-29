import { describe, it, expect } from 'vitest';
import { peerItemLines, productLineFrom } from '@nudge/shared';
import type { RecommendationBundle } from '@nudge/shared';

// asked which lighting products to sell, the group alone is no answer, and high bays must not bring back two other groups

const offered = ['Lighting', 'Plumbing Supplies', 'Electronics'];

describe('the group a named product is filed under', () => {
  it('is read back only when it is one of their groups, spelled their way', () => {
    expect(productLineFrom({ product: 'high bays', group: 'lighting' }, offered)).toEqual({ product: 'high bays', group: 'Lighting' });
    expect(productLineFrom({ product: 'high bays', group: 'Luminaires' }, offered)).toBeNull();
    expect(productLineFrom({ product: null, group: null }, offered)).toBeNull();
  });
});

function bundle(narrower: string | null, described: boolean): RecommendationBundle {
  return {
    customer: { custId: 1, name: 'Adkins Systems', customerType: 'Retrofitter' },
    asOf: 'June 2025',
    line: 'Lighting',
    application: null,
    pool: null,
    strengths: [],
    gaps: [],
    narrowerThanLine: narrower,
    lineBought: null,
    makersTheyBuy: [],
    whispers: [],
    peerItems: [
      { code: '7290', description: described ? 'LED high bay 150W' : null, accounts: 21, theyBuy: false },
      { code: '7306', description: null, accounts: 21, theyBuy: true },
    ],
    facts: [],
    partial: false,
  };
}

describe('the items other accounts of the type buy', () => {
  it('are offered by code with how many of the type buy each', () => {
    const lines = peerItemLines(bundle(null, false)).join('\n');
    expect(lines).toContain('- item 7290: bought by 21 other Retrofitter accounts');
    expect(lines).toContain('- item 7306: bought by 21 other Retrofitter accounts, and this account already buys it');
  });

  it('say plainly that a narrower product cannot be found when items carry no description', () => {
    expect(peerItemLines(bundle('high bays', false)).join('\n')).toContain('nothing here says which Lighting items are high bays');
  });

  it('say nothing of the kind where an item is described', () => {
    expect(peerItemLines(bundle('high bays', true)).join('\n')).not.toContain('nothing here says');
  });
});
