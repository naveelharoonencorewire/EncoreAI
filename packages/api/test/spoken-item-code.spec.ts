import { describe, it, expect } from 'vitest';
import { catalogNumberOf, productSubject, splitItemCode } from '@nudge/shared';

// read aloud, SIEM-A6X30175050 reaches the model as "SIEM A6X30175050", and unless that is read as their code a different part is described

describe('a code a rep reads out has a space where their record has a hyphen', () => {
  it('reads the spoken form as their code', () => {
    const p = productSubject('SIEM A6X30175050');
    expect(p?.manufacturer).toBe('Siemens');
    expect(p?.searchFor).toBe('Siemens A6X30175050');
    expect(p?.isCategory).toBe(false);
  });

  it('still reads the written form', () => {
    expect(productSubject('SIEM-A6X30175050')?.searchFor).toBe('Siemens A6X30175050');
  });

  it('leaves a code whose prefix is padded before the hyphen alone, which is most of their catalogue', () => {
    // their own rows are written "ABB -2TLA020051R5100", so the hyphen stays the separator wherever there is one
    expect(splitItemCode('ABB -2TLA020051R5100')?.prefix).toBe('ABB');
    expect(catalogNumberOf('ABB -2TLA020051R5100')).toBe('2TLA020051R5100');
  });

  it('still reads a trailing marker off the end', () => {
    expect(splitItemCode('OMNI-FF222CT-99/1L   (M)')?.prefix).toBe('OMNI');
  });

  it('refuses a leading separator, which names no prefix at all', () => {
    expect(splitItemCode('-LEADING')).toBeNull();
    expect(splitItemCode(' LEADING')).toBeNull();
  });
});

describe('two ordinary words are not a product code', () => {
  it('does not read a maker and a noun as one of their codes', () => {
    for (const said of ['Lutron Vive system', 'Square D breaker', 'Hoffman enclosure', 'Acuity lighting']) {
      expect(productSubject(said), said).toBeNull();
    }
  });

  it('is only ever their code because the first word is a prefix their own map carries', () => {
    expect(productSubject('NOTAPREFIX 12345')).toBeNull();
  });

  it('still calls a line with no number in it a category rather than searching for it', () => {
    expect(productSubject('SIEM LIGHTING')?.isCategory).toBe(true);
  });
});

// recognition can put hyphens INSIDE the number, "SIEM A6X-301750-50", so cutting at the first hyphen makes the prefix "SIEM A6X"
describe('the separator is whichever one actually ends the prefix', () => {
  it('reads a spoken code whose number carries hyphens of its own', () => {
    const p = productSubject('SIEM A6X-301750-50');
    expect(p?.manufacturer).toBe('Siemens');
    expect(p?.searchFor).toBe('Siemens A6X-301750-50');
  });

  it('still prefers the hyphen where that is what ends the prefix', () => {
    expect(splitItemCode('SIEM-A6X-301750-50')?.prefix).toBe('SIEM');
    expect(catalogNumberOf('SIEM-A6X-301750-50')).toBe('A6X-301750-50');
  });

  it('does not leave the other separator on the front of the number', () => {
    expect(catalogNumberOf('ABB -2TLA020051R5100')).toBe('2TLA020051R5100');
    expect(catalogNumberOf('SIEM A6X30175050')).toBe('A6X30175050');
  });

  it('keeps a prefix nothing recognises on its first separator, so an unknown code reads as it always did', () => {
    expect(splitItemCode('OMNI-FF222CT-99/1L   (M)')?.prefix).toBe('OMNI');
    expect(splitItemCode('NOTAPREFIX-12345')?.prefix).toBe('NOTAPREFIX');
  });
});
