import { describe, expect, it } from 'vitest';
import { categoriesForWords, categoriesNearWords } from '../src/tools/category-words';

const NAMES = ['WIRE/COPPER', 'MISC WIRE/THHN', 'WIRE/ALUMINUM', 'Lighting', 'Plumbing Supplies', 'Building Supplies'];

describe('a kind of product named in words', () => {
  it('matches a category holding every word, in any order and any case', () => {
    expect(categoriesForWords('copper wire', NAMES)).toEqual(['WIRE/COPPER']);
    expect(categoriesForWords('Wire Copper', NAMES)).toEqual(['WIRE/COPPER']);
    expect(categoriesForWords('thhn wire', NAMES)).toEqual(['MISC WIRE/THHN']);
  });

  it('keeps every category one word matches, so the tool can ask which', () => {
    expect(categoriesForWords('wire', NAMES)).toEqual(['WIRE/COPPER', 'MISC WIRE/THHN', 'WIRE/ALUMINUM']);
    expect(categoriesForWords('supplies', NAMES)).toEqual(['Plumbing Supplies', 'Building Supplies']);
  });

  it('reads a plural said for a singular name', () => {
    expect(categoriesForWords('copper wires', NAMES)).toEqual(['WIRE/COPPER']);
  });

  it('needs every word, so a word the name lacks rules the category out', () => {
    expect(categoriesForWords('copper cable', NAMES)).toEqual([]);
    expect(categoriesForWords('aluminum copper wire', NAMES)).toEqual([]);
  });

  it('falls back to part of a name when no category holds the words whole', () => {
    expect(categoriesForWords('light', NAMES)).toEqual(['Lighting']);
  });

  it('finds no category for a word one letter off, which is offered and never answered', () => {
    expect(categoriesForWords('coper wire', NAMES)).toEqual([]);
  });

  it('matches nothing for nothing asked', () => {
    expect(categoriesForWords('  ', NAMES)).toEqual([]);
    expect(categoriesForWords('/', NAMES)).toEqual([]);
  });
});

describe('a kind of product named with a word misspelled', () => {
  it('finds the category whose words are each within one letter of the words asked', () => {
    expect(categoriesNearWords('coper wire', NAMES)).toEqual(['WIRE/COPPER']);
    expect(categoriesNearWords('cooper wires', NAMES)).toEqual(['WIRE/COPPER']);
    expect(categoriesNearWords('wure', NAMES)).toEqual(['WIRE/COPPER', 'MISC WIRE/THHN', 'WIRE/ALUMINUM']);
  });

  it('keeps a word of three letters or fewer exact, since one letter off is most of it', () => {
    expect(categoriesNearWords('thn wire', NAMES)).toEqual([]);
    expect(categoriesNearWords('wir', NAMES)).toEqual([]);
  });

  it('needs every word near, so two letters off or a word the name lacks rules it out', () => {
    expect(categoriesNearWords('copr wire', NAMES)).toEqual([]);
    expect(categoriesNearWords('coper cable', NAMES)).toEqual([]);
  });

  it('matches nothing for nothing asked', () => {
    expect(categoriesNearWords('  ', NAMES)).toEqual([]);
  });
});
