import { describe, it, expect } from 'vitest';
import { groupNamedIn, leaderGroups, matchPortfolioGroup } from '../src/data/portfolio-group';

// a group written with a slash is said with the word slash, typed or spoken

const NAMES = ['Wire/Cable', 'Wire Management', 'Control', 'Cable Tray'];

describe('a product group said as wire slash cable', () => {
  it('matches the group written Wire/Cable', () => {
    const groups = NAMES.map((name) => ({ name, accounts: 10 }));
    expect(matchPortfolioGroup(groups, 'wire slash cable')?.name).toBe('Wire/Cable');
    expect(matchPortfolioGroup(groups, 'Wire Slash Cable')?.name).toBe('Wire/Cable');
  });

  it('reads the group as its largest buyers', () => {
    expect(leaderGroups(NAMES, 'wire slash cable').read).toEqual(['Wire/Cable']);
  });

  it('finds the group named in the question', () => {
    expect(groupNamedIn(NAMES, 'Who are my largest customers in product group wire slash cable?')).toBe('Wire/Cable');
  });

  it('still reads the slash as written', () => {
    expect(leaderGroups(NAMES, 'wire/cable').read).toEqual(['Wire/Cable']);
  });
});
