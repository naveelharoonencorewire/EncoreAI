import { describe, expect, it } from 'vitest';
import { codesEndingIn, itemFromWords, itemTokens } from '../src/tools/item-words';

// item words as speech recognition wrote them, read only against the codes this account buys

const BOUGHT = [
  'THHN12WHT',
  'THHN12GRN',
  'THHN12BLK',
  'THHN12RED',
  'THHN12BLU',
  'THHN10GRN',
  'THHN500',
  'THHN500BLU',
  'THHAFRAME',
  'GNR7171',
  'EMT075',
];
const TWELVES = BOUGHT.filter((c) => c.startsWith('THHN12'));

describe('item words read against the codes an account buys', () => {
  it.each([
    'number twelve AWG THHN wire',
    'number 12 AWG THHN wire',
    '#12 AWG THHN',
    'number twelve AWG THNN wire',
    'number 12 AWG, THHN wire',
    'number twelve AWG T HHN wire',
    'T H H N twelve',
    'THN 12',
    'thin twelve gauge wire',
    'THH 12',
    // the 19:17 microphone test: AWG run into the type, and the type split in two
    'number twelve AWGTHHN wire',
    'number twelve AWGTH NN wire',
    // the 19:43 test: AWG spelled out straight into the type's letters
    'number twelve a w g t h n n wire',
    // the 24 November test: hesitations between the item words
    'the um, twelve-gauge uh, THHN',
    'the uh, [lip smack ]the uh, 12 gauge THHN',
  ])('finds the #12 THHN family, and never the 500 MCM codes, from "%s"', (said) => {
    expect(itemFromWords(said, BOUGHT)).toEqual({ ask: 'THHN12', codes: TWELVES });
  });

  it('joins a type heard as two words only when the first alone starts no single family of theirs', () => {
    const both = [...TWELVES, 'THWN12BLK'];
    expect(itemFromWords('TH HN twelve', both)).toEqual({ ask: 'THHN12', codes: TWELVES });
    expect(itemFromWords('TH WN twelve', both)).toEqual({ ask: 'THWN12BLK', codes: ['THWN12BLK'] });
    expect(itemFromWords('TH twelve', both)).toBeNull();
  });

  it.each(['THHN 12 GRN', 'THHN twelve green', 'T H H N 12 G R N', 'T H H N one two G R N', 'number 12 THHN wire in green', 'THHN12GRN'])(
    'finds the one green code from "%s"',
    (said) => {
      expect(itemFromWords(said, BOUGHT)).toEqual({ ask: 'THHN12GRN', codes: ['THHN12GRN'] });
    },
  );

  it('offers the sizes to choose from when a colour is named without one', () => {
    expect(itemFromWords('THHN green', BOUGHT)).toEqual({ choose: ['THHN12GRN', 'THHN10GRN'] });
  });

  it('keeps Generac apart from green', () => {
    expect(itemFromWords('GNR', BOUGHT)).toEqual({ ask: 'GNR7171', codes: ['GNR7171'] });
    expect(itemFromWords('THHN 12 GNR', BOUGHT)).toEqual({ ask: 'THHN12GRN', codes: ['THHN12GRN'] });
  });

  it('finds nothing for a size they do not buy, rather than a wider family', () => {
    expect(itemFromWords('number 99 AWG THHN wire', BOUGHT)).toBeNull();
    expect(itemFromWords('XQZ 12', BOUGHT)).toBeNull();
  });

  it('takes an exact code as itself', () => {
    expect(itemFromWords('EMT075', BOUGHT)).toEqual({ ask: 'EMT075', codes: ['EMT075'] });
  });

  it('narrows a family by a colour or a spoken ending, and never by a word said in passing', () => {
    expect(codesEndingIn(TWELVES, itemTokens('how much of that was THHN green'))).toEqual(['THHN12GRN']);
    expect(codesEndingIn(TWELVES, itemTokens('the green one'))).toEqual(['THHN12GRN']);
    expect(codesEndingIn(TWELVES, itemTokens('G R N'))).toEqual(['THHN12GRN']);
    expect(codesEndingIn(TWELVES, itemTokens('GNR'))).toEqual(['THHN12GRN']);
    expect(codesEndingIn(TWELVES, itemTokens('and the white'))).toEqual(['THHN12WHT']);
    // as recognition wrote them in the 17:48 microphone test
    expect(codesEndingIn(TWELVES, itemTokens('Can you give me the sales for T H H N green'))).toEqual(['THHN12GRN']);
    expect(codesEndingIn(TWELVES, itemTokens('Sorry, I meant T H H N G R N'))).toEqual(['THHN12GRN']);
    expect(codesEndingIn(TWELVES, itemTokens("It's T H H N one two G R N"))).toEqual(['THHN12GRN']);
    expect(codesEndingIn(TWELVES, itemTokens('how much LED lighting'))).toEqual([]);
    expect(codesEndingIn(TWELVES, itemTokens('over the last twelve months'))).toEqual([]);
  });
});
