import { describe, it, expect } from 'vitest';
import { buyingButNot, SPOKEN_PORTFOLIO_VIEWS } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { toPortfolioEntry } from '../src/data/portfolio-facts';
import { pipeline } from './support/pipeline';

describe('buying one group and not another is read from the words', () => {
  it('reads the shouted question and the plain forms of it', () => {
    expect(buyingButNot('WHOS BUYIN WIRE BUT NOT GEAR???')).toEqual({ have: 'WIRE', lacking: 'GEAR' });
    expect(buyingButNot('which accounts buy lighting and not controls')).toEqual({ have: 'lighting', lacking: 'controls' });
    expect(buyingButNot('Which of my accounts buy Plumbing Supplies but nothing in Lighting?')).toEqual({
      have: 'Plumbing Supplies',
      lacking: 'Lighting',
    });
    expect(buyingButNot('who buys wire and nothing in gear')).toEqual({ have: 'wire', lacking: 'gear' });
    expect(buyingButNot("Accounts that buy Plumbing Supplies and don't buy Lighting")).toEqual({
      have: 'Plumbing Supplies',
      lacking: 'Lighting',
    });
    expect(buyingButNot('which customers buy wire but dont buy any gear')).toEqual({ have: 'wire', lacking: 'gear' });
    expect(buyingButNot('who buys wire and does not purchase gear')).toEqual({ have: 'wire', lacking: 'gear' });
    expect(buyingButNot('which accounts buy wire but never bought gear')).toEqual({ have: 'wire', lacking: 'gear' });
    expect(buyingButNot('what does Williams Collective buy')).toBeNull();
    expect(buyingButNot('they buy wire but not much of it')).toBeNull();
  });

  it('is never offered to voice, whose tool carries one group', () => {
    expect(SPOKEN_PORTFOLIO_VIEWS).not.toContain('group_gap');
  });
});

describe('the accounts buying one group and nothing in another are listed', () => {
  it('lists the buyers of the first group who buy none of the second', async () => {
    // asked who buys wire but not gear, the answer is accounts and not an essay about contractors with no account in it
    const r = await pipeline().run('x1', scopeFromToken('dana'), 'who is buying Lighting but not Plumbing Supplies', 'c1');
    expect(r.tool).toBe('GetPortfolio');
    expect(r.answer?.written ?? '').toContain('## your accounts buying Lighting and nothing in Plumbing Supplies');
    expect(r.answer?.written ?? '').toContain('Hollis Partners');
    expect(r.answer?.written ?? '').not.toContain('Williams Collective');
    // the figure is buying in the first group, and labelled as the account's whole year it would read as a far smaller account
    expect(r.answer?.written ?? '').toContain('Hollis Partners (311807-01) - Sales in this group');
    // the count is of the accounts listed, not of every buyer of the first group
    expect(r.answer?.written ?? '').toMatch(/\d+ of your accounts buy Lighting, and 1 of them buys nothing in Plumbing Supplies\./);
  });

  it('says so when every buyer of the first buys the second too', async () => {
    const r = await pipeline().run('x2', scopeFromToken('dana'), 'who is buying Plumbing Supplies but not Lighting', 'c1');
    expect(r.answer?.written ?? '').toContain('buys Lighting too');
  });

  it('says which group it did not know rather than guessing one', async () => {
    const r = await pipeline().run('x3', scopeFromToken('dana'), 'who is buying Lighting but not Zeppelins', 'c1');
    expect(r.answer?.written ?? '').toContain("I don't know which product group you mean");
  });
});

describe('a count the category table leaves empty is not quoted', () => {
  it('drops orders and items of 0 beside sales in the group, which many of their rows carry', () => {
    const row = {
      name: 'FUJIFILM HEALTHCARE',
      rank: 543022,
      currentSales: 543022,
      previousSales: null,
      change: null,
      opportunity: null,
      accounts: null,
      orders: 0,
      items: 0,
    };
    for (const view of ['group_gap', 'group_leaders'] as const) {
      const keys = toPortfolioEntry(row, view).facts.map((f) => f.key);
      expect(keys).toEqual(['group_sales']);
    }
  });

  it('keeps them when they are there', () => {
    const row = {
      name: 'POWER SOLUTIONS LLC',
      rank: 1,
      currentSales: 64501020,
      previousSales: null,
      change: null,
      opportunity: null,
      accounts: null,
      orders: 5356,
      items: 5141533,
    };
    expect(toPortfolioEntry(row, 'group_leaders').facts.map((f) => f.key)).toEqual(['group_sales', 'group_orders', 'group_items']);
  });
});
