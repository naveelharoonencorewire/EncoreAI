import { describe, expect, it } from 'vitest';
import { catalogNumberOf, classify, listingCaveat, MANUFACTURER_DOMAINS, sellerDomainFor, splitItemCode, TIER_RULES } from '@nudge/shared';
import { researchAnswer } from '../src/research/research-answer';
import type { ResearchFinding, SourceTier } from '@nudge/shared';

const SELLER = 'standardelectricsupply.com';

describe('a country site is the same company as the parent site', () => {
  it('reads a manufacturer country domain as the manufacturer', () => {
    expect(classify('https://www.te.com/en/x', ['te.com'])).toBe('manufacturer');
    expect(classify('https://www.te.com.cn/chn-en/x', ['te.com'])).toBe('manufacturer');
    expect(classify('https://www.siemens.de/produkt/x', ['siemens.com'])).toBe('manufacturer');
  });

  it('still refuses a domain that merely ends in the same letters, which is the whole danger', () => {
    expect(classify('https://somete.com/x', ['te.com'])).toBeNull();
    expect(classify('https://not-te.com.cn/x', ['te.com'])).toBeNull();
    expect(classify('https://some-parts-blog.invalid/breakers', MANUFACTURER_DOMAINS)).toBeNull();
  });

  it('never applies the country rule to a subdomain entry, or sea.siemens.com would claim sea.org', () => {
    expect(classify('https://sea.org/anything', ['sea.siemens.com'])).toBeNull();
    expect(classify('https://sea.siemens.com/x', ['sea.siemens.com'])).toBe('manufacturer');
  });
});

describe('their own website is the seller, not an anonymous page', () => {
  it('reads the site of the signed-in distributor as the seller', () => {
    expect(classify(`https://www.${SELLER}/product/FF222CT`, MANUFACTURER_DOMAINS, SELLER)).toBe('seller');
  });

  it('is the only tier that may settle whether they carry a line', () => {
    // they are themselves one of the distributors in their own account records, so their page is a listing like any other until the seller is named
    expect(classify(`https://www.${SELLER}/product/x`, MANUFACTURER_DOMAINS)).toBe('distributor');
    expect(TIER_RULES.distributor.mayEstablishAvailability).toBe(false);
    expect(TIER_RULES.seller.mayEstablishAvailability).toBe(true);
  });

  it('knows the domain for a distributor who has one and admits it for one who does not', () => {
    expect(sellerDomainFor(1002)).toBe(SELLER);
    expect(sellerDomainFor(9999)).toBeNull();
  });

  it('changes nothing when no seller domain is known', () => {
    expect(classify('https://www.te.com/x', ['te.com'], null)).toBe('manufacturer');
  });
});

describe('an item code is not a catalog number until it is cleaned', () => {
  it('strips the trailing marker their codes carry', () => {
    expect(catalogNumberOf('PULS-CP20.241-R2')).toBe('CP20.241-R2');
    expect(catalogNumberOf('OMNI-FF222CT-99/1L   (M)')).toBe('FF222CT-99/1L');
    // plenty of their codes carry two markers, and stripping only the last one leaves the other inside the search
    expect(catalogNumberOf('TB  -ANB2505V2   (N)(C)')).toBe('ANB2505V2');
    expect(catalogNumberOf('SQD -9070T500D1B42 (S)   (N)')).toBe('9070T500D1B42');
    expect(catalogNumberOf('SOTH-SEOOW-14-4-250FT REEL-BLACK(M)')).toBe('SEOOW-14-4-250FT REEL-BLACK');
  });

  it('keeps the prefix, which is what names the manufacturer', () => {
    expect(splitItemCode('OMNI-FF222CT-99/1L   (M)')?.prefix).toBe('OMNI');
  });

  it('refuses to treat a description as something to look up', () => {
    // a line can be a lot with no product behind it, and searching for it finds nothing
    expect(catalogNumberOf('SQD -LOT DISTRIBUTION EQUIPMENT (C)')).toBeNull();
  });

  it('returns nothing for a code with no prefix at all', () => {
    expect(catalogNumberOf('NOHYPHEN')).toBeNull();
    expect(splitItemCode('-LEADING')).toBeNull();
  });
});

describe('a listing answers a spec question, and never over the manufacturer', () => {
  const NOW = new Date('2026-08-26T12:00:00.000Z');
  const at = (tier: SourceTier, claim: string): ResearchFinding => ({
    claim,
    tier,
    sourceName: `${tier} source`,
    url: `https://example.invalid/${tier}`,
    publishedAt: null,
    fetchedAt: NOW.toISOString(),
  });

  it('answers from a distributor listing rather than withholding it', () => {
    const a = researchAnswer({ subject: 'a breaker', needs: 'technical', findings: [at('distributor', 'rated to 600 volts')], now: NOW });
    expect(a.spoken).toContain('600 volts');
    expect(a.spoken).toContain(listingCaveat('distributor'));
  });

  it('lets the manufacturer outrank their own listing on a rating, which the overall order does not', () => {
    const a = researchAnswer({
      subject: 'a breaker',
      needs: 'technical',
      findings: [at('seller', 'their catalogue says 480 volts'), at('manufacturer', 'the datasheet says 600 volts')],
      now: NOW,
    });
    expect(a.spoken).toContain('600 volts');
    expect(a.spoken).not.toContain('480 volts');
    expect(a.spoken).not.toContain(listingCaveat('seller'));
  });

  it('adds no listing caveat when the manufacturer answered', () => {
    const a = researchAnswer({ subject: 'a breaker', needs: 'technical', findings: [at('manufacturer', 'rated to 600 volts')], now: NOW });
    expect(a.spoken).not.toContain('checking against the datasheet');
  });
});
