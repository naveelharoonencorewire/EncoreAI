import { describe, expect, it } from 'vitest';
import { publisherOf, sourceLabel } from '@nudge/shared';
import type { ResearchFinding, SourceTier } from '@nudge/shared';

function finding(tier: SourceTier, url: string, sourceName: string): ResearchFinding {
  return { claim: 'rated to 600 volts', tier, sourceName, url, publishedAt: null, fetchedAt: new Date().toISOString() };
}

describe('a rep hears who published it, not what the page is called', () => {
  it('names the maker off a document in the library of the maker', () => {
    // not "according to OCHRANA A BEZPECNOST", which is the PDF title on ABB's own document library
    const f = finding('manufacturer', 'https://library.e.abb.com/public/09e5c2b6/Vybero.pdf', 'OCHRANA A BEZPECNOST');
    expect(sourceLabel(f)).toBe('ABB');
  });

  it('does not read a truncated page title at a rep', () => {
    // not "according to Technical Product Deta", cut off mid-word, off a Siemens datasheet
    const f = finding(
      'manufacturer',
      'https://support.industry.siemens.com/teddatasheet/?caller=SIOS',
      'Data sheet\n6EP1434-2BA20\n | Technical Product Deta',
    );
    expect(sourceLabel(f)).toBe('Siemens');
  });

  it('names the seller for a listing', () => {
    expect(sourceLabel(finding('distributor', 'https://www.newark.com/siemens/6ep1434-2ba20/', 'x | Newark Electronics'))).toBe('Newark');
    expect(sourceLabel(finding('distributor', 'https://www.mouser.com/ProductDetail/Siemens/', 'y | Mouser'))).toBe('Mouser');
  });

  it('keeps the publisher off the title where the title is the only place it is', () => {
    // a trade or informal page is published by whoever the headline says, and the address is only the platform it sits on
    const f = finding('informal', 'https://www.linkedin.com/posts/mercury-marine_ces', 'CES is officially underway | Mercury Marine');
    expect(sourceLabel(f)).toBe('Mercury Marine');
  });

  it('reads a country site as the company rather than as the country', () => {
    expect(publisherOf('https://shop.in.abb.com/2cds273001r0254/')).toBe('ABB');
    expect(publisherOf('https://www.siemens.co.uk/products/x')).toBe('Siemens');
    expect(publisherOf('https://www.te.com.cn/chn-en/x')).toBe('TE');
  });

  it('says a short name as letters and a long one as a word', () => {
    expect(publisherOf('https://abb.com/x')).toBe('ABB');
    expect(publisherOf('https://www.grainger.com/x')).toBe('Grainger');
  });

  it('never reads a newline or a pipe out loud', () => {
    const f = finding('manufacturer', 'https://support.industry.siemens.com/x', 'Data sheet\n6EP1434\n | Technical Product Deta');
    expect(sourceLabel(f)).not.toContain('\n');
    expect(sourceLabel(f)).not.toContain('|');
  });
});
