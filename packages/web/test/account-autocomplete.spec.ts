// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { accountQuery, insertAccount, updateMentions } from '../src/account-autocomplete';

const account = { custId: 1, name: 'Williams Collective', accountNumber: 'W-1', customerType: 'Government' };

describe('account completion while editing a question', () => {
  it('opens an empty @ search and supports multiword names', () => {
    expect(accountQuery('Brief @', 7, [])).toMatchObject({ query: '', start: 6 });
    expect(accountQuery('Brief @Williams Col', 19, [])?.query).toBe('Williams Col');
  });
  it('never treats ordinary words as a query without an @', () => {
    for (const value of ['Brief Wil', 'Williams', 'What is revenue for Williams Collective']) {
      expect(accountQuery(value, value.length, [])).toBeNull();
    }
  });
  it('does not treat email addresses, a one-letter fragment, or the middle of a word as a query', () => {
    for (const value of ['someone@example.com', 'a', 'contact user@']) expect(accountQuery(value, value.length, [])).toBeNull();
    expect(accountQuery('Williams', 3, [])).toBeNull();
  });
  it('supports unicode names and account numbers', () => {
    expect(accountQuery('Ask @Acuña', 10, [])?.query).toBe('Acuña');
    expect(accountQuery('Ask @209245-03', 14, [])?.query).toBe('209245-03');
  });
  it('replaces @ text, preserves the rest of the question, and binds the selected ID', () => {
    const text = 'Compare @Wil with Patrick';
    const result = insertAccount(text, accountQuery(text, 12, [])!, account, []);
    expect(result.text).toBe('Compare Williams Collective with Patrick');
    expect(result.mentions).toEqual([{ custId: 1, start: 8, end: 27 }]);
  });
  it('keeps two independent selections and adjusts their offsets after preceding edits', () => {
    const old = 'Williams Collective and Patrick';
    const mentions = [
      { custId: 1, start: 0, end: 19 },
      { custId: 165, start: 24, end: 31 },
    ];
    expect(updateMentions(old, 'Compare ' + old, mentions)).toEqual([
      { custId: 1, start: 8, end: 27 },
      { custId: 165, start: 32, end: 39 },
    ]);
  });
  it('drops identity when selected text is edited or removed, preserving untouched selections', () => {
    const old = 'Williams Collective and Patrick';
    const mentions = [
      { custId: 1, start: 0, end: 19 },
      { custId: 165, start: 24, end: 31 },
    ];
    expect(updateMentions(old, 'Williams Collectivx and Patrick', mentions)).toEqual([mentions[1]]);
    expect(updateMentions(old, '', mentions)).toEqual([]);
  });
  it('does not reopen suggestions inside a completed mention', () => {
    expect(accountQuery(account.name, account.name.length, [{ custId: 1, start: 0, end: 19 }])).toBeNull();
  });
  it('invalidates a selection when letters are attached to either end of its name', () => {
    const mentions = [{ custId: 1, start: 0, end: account.name.length }];
    expect(updateMentions(account.name, account.name + 'X', mentions)).toEqual([]);
    expect(updateMentions(account.name, 'X' + account.name, mentions)).toEqual([]);
    expect(updateMentions(account.name, account.name + "'s revenue", mentions)).toEqual(mentions);
  });
});
