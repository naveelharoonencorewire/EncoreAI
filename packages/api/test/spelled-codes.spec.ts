import { describe, expect, it } from 'vitest';
import { normaliseSpokenSalesQuestion } from '@nudge/shared';

// codes the rep spells out, as recognition wrote them in the 17:48 microphone test, shown and sent as letters and digits

describe('a spelled-out item code in a spoken question', () => {
  it.each([
    ["It's T H H N one two G R N", "It's THHN 12 GRN"],
    ['Sorry, I meant T H H N G R N', 'Sorry, I meant THHNGRN'],
    ['Can you give me the sales for T H H N green', 'Can you give me the sales for THHN green'],
    ['how much T H H N 12 G R N', 'how much THHN 12 GRN'],
    ['of T H H N one two G R N, three thousand units', 'of THHN 12 GRN, three thousand units'],
    ['of T H H N one two G R N three thousand units', 'of THHN 12 GRN three thousand units'],
  ])('writes "%s" as "%s"', (heard, shown) => {
    expect(normaliseSpokenSalesQuestion(heard)).toBe(shown);
  });

  // the 18:19 microphone test, where recognition wrote the account number as spaced numerals
  it.each([
    [
      'For customer 0  2 8 8 6 4 0 0, how much number 12 AWG THHN wire did they buy all year, all colors combined',
      'For customer 02886400, how much number 12 AWG THHN wire did they buy all year, all colors combined',
    ],
    ['The customer number is 0 2 8 8 6 4 0 0', 'The customer number is 02886400'],
    ['For customer zero, two, eight, eight, six, four, zero, zero how much', 'For customer 02886400 how much'],
    // the 24 November tests: digit words run together, a hesitation after "customer", and digits heard in uneven groups
    ['For customer ZEROTWOEIGHTEIGHT 6 4 0 0. How much', 'For customer 02886400. How much'],
    ['Sorry, I meant customer uh ZERO TWO EIGHT EIGHT 6 4 0 0', 'Sorry, I meant customer 02886400'],
    ['Hey Nudge, um, customer uh 02 8 8 6 4 00. How much', 'Hey Nudge, um, customer 02886400. How much'],
    ['For a customer , 0, 2, 8, 8, 6, 4, 0, 0, um, how much', 'For a customer 02886400, um, how much'],
    ['[tongue click] For customer 02886400, how much of the [lip smack ]THHN', 'For customer 02886400, how much of the THHN'],
  ])('writes the account number in "%s" as one number', (heard, shown) => {
    expect(normaliseSpokenSalesQuestion(heard)).toBe(shown);
  });

  it('leaves ordinary words and digit words alone', () => {
    for (const said of [
      'I meant the top one two accounts',
      'A big order',
      'For customer 02886400, how much did they buy',
      'customer Nineveh Supply bought',
      'customer one two three units',
    ]) {
      expect(normaliseSpokenSalesQuestion(said)).toBe(said);
    }
  });
});
