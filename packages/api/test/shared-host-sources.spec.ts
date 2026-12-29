import { describe, expect, it } from 'vitest';
import type * as sql from 'mssql';
import { FEED_DISTRIBUTOR_DOMAINS, MANUFACTURER_DOMAINS, NOTHING_QUOTABLE, onASharedHost, TIER_RULES } from '@nudge/shared';
import type { ResearchFinding, SourceTier } from '@nudge/shared';
import { tierOf } from '../src/research/web-search';
import { admissible } from '../src/research/research.provider';
import { researchAnswer } from '../src/research/research-answer';
import { researchOutcome } from '../src/research/research-trace';
import { deriveDistributors } from '../tools/reference-data/distributors';

// a page anyone can publish is nobody's own, and a listing its sellers wrote can say what is on offer but never what a part is rated to

const NOW = new Date('2026-10-26T12:00:00.000Z');

const at = (url: string, tier: SourceTier = 'distributor'): ResearchFinding => ({
  claim: 'rated to 600 volts',
  tier,
  sourceName: 'a listing',
  url,
  publishedAt: null,
  fetchedAt: NOW.toISOString(),
});

describe('a page on a shared host is no organisation', () => {
  it.each([
    'https://docs.google.com/document/d/abc/edit',
    'https://sites.google.com/a/texasps.net/texas-plumbing-supply/home',
    'https://books.google.com/books?id=1',
    'https://www.google.de/search?q=x',
    'https://sites.google.co.uk/view/parts',
    'https://lh3.googleusercontent.com/spec.png',
    'https://contoso.sharepoint.com/sites/x/spec.pdf',
    'https://partsguy.wixsite.com/shop',
    'https://someone.github.io/datasheets',
  ])('reads %s as unknown', (url) => {
    expect(tierOf(url, MANUFACTURER_DOMAINS)).toBe('unknown');
  });

  it('stays unknown when a list or the rep names the host, so a regenerate cannot bring it back', () => {
    expect(tierOf('https://docs.google.com/x', ['google.com'], 'google.com')).toBe('unknown');
  });

  it('is still the maker when the product asked about is the host company own', () => {
    expect(tierOf('https://support.google.com/googlenest/answer/1', MANUFACTURER_DOMAINS, null, 'Google')).toBe('manufacturer');
  });

  it('leaves the distributors, the forums and the blogs where they were', () => {
    expect(tierOf('https://www.grainger.com/product/1', MANUFACTURER_DOMAINS)).toBe('distributor');
    expect(tierOf('https://www.goodfriendelectric.com/x', MANUFACTURER_DOMAINS)).toBe('distributor');
    expect(tierOf('https://www.youtube.com/watch?v=1', MANUFACTURER_DOMAINS)).toBe('informal');
    expect(tierOf('https://parts.blogspot.com/x', MANUFACTURER_DOMAINS)).toBe('informal');
    expect(tierOf('https://storage.googleapis.com/x', MANUFACTURER_DOMAINS)).toBe('unknown');
  });

  it('is in no generated distributor list', () => {
    expect(FEED_DISTRIBUTOR_DOMAINS.filter((d) => onASharedHost(`https://${d}/`))).toEqual([]);
  });

  it('is dropped by the generator, which names the record it dropped', async () => {
    const rows = [
      { DistributorName: 'A Plumbing Supply', WebsiteURL: 'https://sites.google.com/a/aps.net/home' },
      { DistributorName: 'Real Electric', WebsiteURL: 'https://www.realelectric-supply.com/' },
    ];
    const pool = { request: () => ({ query: async () => ({ recordset: rows }) }) } as unknown as sql.ConnectionPool;
    const made = await deriveDistributors(pool);
    expect(made.contents).toContain(`'realelectric-supply.com'`);
    expect(made.contents).not.toContain('google');
    expect(made.summary).toContain('1 on a shared host: A Plumbing Supply (google.com)');
  });
});

describe('a marketplace listing backs no technical claim', () => {
  const markets = [
    'https://www.amazon.com/dp/B000123',
    'https://www.ebay.com/itm/12345',
    'https://www.amazon.co.uk/dp/B000123',
    'https://sell.en.alibaba.com/product/1.html',
    'https://www.walmart.com/ip/1',
  ];

  it.each(markets)('keeps %s a distributor and refuses it for a rating', (url) => {
    expect(tierOf(url, MANUFACTURER_DOMAINS)).toBe('distributor');
    expect(admissible([at(url)], 'technical')).toEqual([]);
  });

  it('still lets it say what is on offer, and leaves a distributor listing admitted for a rating', () => {
    const amazon = at(markets[0]);
    expect(admissible([amazon], 'background')).toEqual([amazon]);
    expect(admissible([amazon], 'technical', true)).toEqual([amazon]);
    const grainger = at('https://www.grainger.com/product/1');
    expect(admissible([grainger], 'technical')).toEqual([grainger]);
  });

  it('answers a rating from a marketplace alone with nothing quotable, and the record agrees', () => {
    const input = { subject: 'Siemens Q120', needs: 'technical' as const, findings: [at(markets[0])], now: NOW };
    expect(researchAnswer(input).spoken).toBe(NOTHING_QUOTABLE);
    expect(researchOutcome(input, null)).toBe('nothing_quotable');
  });

  it('serves the listing when the rep asked whether the part can be had', () => {
    const input = { subject: 'Siemens Q120', needs: 'technical' as const, askedAboutSupply: true, findings: [at(markets[0])], now: NOW };
    expect(researchAnswer(input).spoken).toContain('rated to 600 volts');
    expect(researchOutcome(input, null)).toBe('answered');
  });

  it('serves a distributor listing for a rating with the listing caveat', () => {
    const input = { subject: 'Siemens Q120', needs: 'technical' as const, findings: [at('https://www.grainger.com/product/1')], now: NOW };
    expect(researchAnswer(input).spoken).toContain(TIER_RULES.distributor.spoken);
  });
});
