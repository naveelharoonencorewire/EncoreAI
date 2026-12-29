import { describe, expect, it } from 'vitest';
import { findingsFrom } from '../src/research/web-search';
import type { UrlCitation } from '../src/research/web-search';

const AT = '2026-09-14T12:00:00.000Z';

function cite(url: string, start: number, end: number): UrlCitation {
  return { type: 'url_citation', url, title: 'a page', start_index: start, end_index: end };
}

// the claim is the run of text before the citation, so the text has to be long enough to carry one
const TEXT = 'A Hoffman enclosure carries a five year warranty. ';

describe('the site the search was steered to is the documentation of the maker itself', () => {
  it('reads the site of the maker itself as the manufacturer even when it is not on the shipped list', () => {
    // steering to nVent reaches nvent.com, which is not on the shipped list, so its own technical PDF would tier as unknown
    const out = findingsFrom(
      TEXT,
      [cite('https://www.nvent.com/assets/Tech-00078.pdf', TEXT.length, TEXT.length)],
      AT,
      ['hoffmanonline.com'],
      null,
      'nVent',
    );
    expect(out[0].tier).toBe('manufacturer');
  });

  it('still reads the shipped list, since most searches name no maker', () => {
    const out = findingsFrom(TEXT, [cite('https://hoffmanonline.com/p', TEXT.length, TEXT.length)], AT, ['hoffmanonline.com'], null, null);
    expect(out[0].tier).toBe('manufacturer');
  });

  it('does not promote a page that merely mentions the maker', () => {
    // a distributor selling nVent is still a distributor, and this is the whole risk of matching on a name
    const out = findingsFrom(
      TEXT,
      [cite('https://www.somedistributor.com/nvent/enclosures', TEXT.length, TEXT.length)],
      AT,
      ['hoffmanonline.com'],
      null,
      'nVent',
    );
    expect(out[0].tier).not.toBe('manufacturer');
  });

  it('does not promote anything when no maker was named', () => {
    const out = findingsFrom(TEXT, [cite('https://www.nvent.com/p', TEXT.length, TEXT.length)], AT, ['hoffmanonline.com'], null, null);
    expect(out[0].tier).toBe('unknown');
  });

  it('leaves the site of the signed-in distributor as the seller, which outranks everything about supply', () => {
    const out = findingsFrom(
      TEXT,
      [cite('https://standardelectricsupply.com/p', TEXT.length, TEXT.length)],
      AT,
      [],
      'standardelectricsupply.com',
      'nVent',
    );
    expect(out[0].tier).toBe('seller');
  });
});
