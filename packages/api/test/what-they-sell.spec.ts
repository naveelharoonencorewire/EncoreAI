import { describe, it, expect } from 'vitest';
import { asksAPublicFact, asksWhatTheySell } from '@nudge/shared';
import type { ProductGroupList } from '@nudge/shared';
import { productGroupsAnswer, withWhatTheySell } from '../src/answer/group-answer';
import { ValidationService } from '../src/validation/validation.service';

function groups(filter: ProductGroupList['filter'], names: string[] = ['Plumbing Supplies', 'Lighting']): ProductGroupList {
  return {
    customer: { custId: 7, name: 'Adkins Systems', customerType: null },
    source: 'test',
    filter,
    groups: names.map((name) => ({ name, buying: true })) as ProductGroupList['groups'],
    buyingCount: names.length,
    potentialCount: 18,
    asOf: '2026-07-31',
    partial: false,
  };
}

describe('a question about what the account sells', () => {
  it.each([
    'what types of products do they sell',
    'what kind of products does Adkins Systems sell',
    'what are they selling',
    'what products does it sell?',
  ])('is read as the account selling: %s', (text) => {
    expect(asksWhatTheySell(text)).toBe(true);
  });

  it.each([
    'what types of products do they buy',
    'what could I sell them',
    'what should we be selling to them',
    'which product lines can you sell them',
    'what should I sell them next',
  ])('is not read as the account selling: %s', (text) => {
    expect(asksWhatTheySell(text)).toBe(false);
  });

  it('says the groups are what they buy from the rep and names the words that look up what they sell', () => {
    const list = groups('buying');
    const a = withWhatTheySell(productGroupsAnswer(list), list, 'what types of products do they sell');
    for (const form of [a.spoken, a.written]) {
      expect(form).toContain("That's what Adkins Systems buys from you.");
      expect(form).toContain('"look up what they sell"');
    }
    expect(a.written.startsWith(productGroupsAnswer(list).written)).toBe(true);
  });

  it('adds nothing when they asked what they buy', () => {
    const list = groups('buying');
    expect(withWhatTheySell(productGroupsAnswer(list), list, 'what types of products do they buy')).toEqual(productGroupsAnswer(list));
  });

  it('adds nothing to the groups they buy nothing in, or to an empty list', () => {
    const gap = groups('gap');
    expect(withWhatTheySell(productGroupsAnswer(gap), gap, 'what do they not sell')).toEqual(productGroupsAnswer(gap));
    const none = groups('buying', []);
    expect(withWhatTheySell(productGroupsAnswer(none), none, 'what do they sell')).toEqual(productGroupsAnswer(none));
  });

  it('is a fact only the published record holds, so looking it up asks no question about the source', () => {
    expect(asksAPublicFact('look up what they sell')).toBe(true);
    expect(asksAPublicFact('look up what I could sell them')).toBe(false);
  });

  it('still passes the product groups check, since the line carries no figure', () => {
    const list = groups('buying');
    const a = withWhatTheySell(productGroupsAnswer(list), list, 'what types of products do they sell');
    expect(new ValidationService().validateProductGroups(a, list).ok).toBe(true);
  });
});
