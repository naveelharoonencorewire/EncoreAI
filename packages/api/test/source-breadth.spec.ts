import { describe, expect, it } from 'vitest';
import { classify, FEED_DISTRIBUTOR_DOMAINS, KNOWN_DOMAINS, SOURCE_TIERS, TIER_RULES } from '@nudge/shared';
import { allowed } from '../src/research/research.provider';
import { tierOf } from '../src/research/web-search';

describe('an unrecognised page is not filed with the trade press', () => {
  it('gives a page nothing recognises its own tier', () => {
    expect(tierOf('https://some-parts-blog.invalid/x', [])).toBe('unknown');
    expect(tierOf('https://www.nasdaq.com/press-release/x', [])).toBe('unknown');
  });

  it('still files a named publication as the trade press', () => {
    expect(tierOf('https://www.ecmweb.com/article/x', [])).toBe('trade_press');
  });

  it('lets the publication answer a rating question and never the unrecognised page', () => {
    // in a shared tier holding any page at all, the only safe rule is to refuse the lot
    expect(allowed('trade_press', 'technical')).toBe(true);
    expect(allowed('unknown', 'technical')).toBe(false);
  });

  it('keeps the unrecognised page usable for news and background', () => {
    expect(allowed('unknown', 'background')).toBe(true);
    expect(allowed('unknown', 'people')).toBe(true);
  });

  it('holds it to the shortest freshness of any tier, since nothing is known about how it changes', () => {
    for (const t of SOURCE_TIERS) expect(TIER_RULES.unknown.rank >= TIER_RULES[t].rank).toBe(true);
  });
});

describe('a distributor listing is recognised beyond the handful of names it started with', () => {
  it('reads the electrical distributors a rep would actually be sold against', () => {
    for (const host of ['borderstates.com', 'sonepar.com', 'gexpro.com', 'elliottelectric.com', 'vanmeterinc.com']) {
      expect(classify(`https://www.${host}/product/x`, [])).toBe('distributor');
    }
  });

  it('reads the component distributors, which is where a rating is most often actually published', () => {
    for (const host of ['digikey.com', 'mouser.com', 'newark.com', 'alliedelec.com']) {
      expect(classify(`https://www.${host}/product/x`, [])).toBe('distributor');
    }
  });

  it('lets that listing answer a product question, with what it is standing on said out loud', () => {
    expect(allowed('distributor', 'technical')).toBe(true);
    expect(TIER_RULES.distributor.technicalClaim).toBe('second_hand');
  });

  it('never lets any of them say what this distributor can supply', () => {
    // a competitor stocking a line proves nothing about what a rep here can ship, however lenient the rest gets
    for (const t of SOURCE_TIERS) expect(allowed(t, 'availability')).toBe(t === 'seller');
  });

  it('reads the distributors off their own account records rather than a hand-typed list', () => {
    // their distributor records carry websites, and the association members are the ones a rep here is actually sold against
    expect(FEED_DISTRIBUTOR_DOMAINS.length).toBeGreaterThan(300);
    for (const host of ['kirbyrisk.com', 'frostelectric.com', 'granitecityelectric.com']) {
      expect(classify(`https://www.${host}/product/x`, [])).toBe('distributor');
    }
  });

  it('takes a provincial and a registry suffix at the level the name is registered at', () => {
    // qc.ca and us.com are suffixes, so truncating to the last two labels would make both of them a distributor
    expect(FEED_DISTRIBUTOR_DOMAINS).not.toContain('qc.ca');
    expect(FEED_DISTRIBUTOR_DOMAINS).not.toContain('us.com');
    expect(classify('https://www.dubo.qc.ca/x', [])).toBe('distributor');
  });

  it('leaves their own demo account and the test row out of it', () => {
    expect(FEED_DISTRIBUTOR_DOMAINS).not.toContain('idea4industry.com');
    expect(FEED_DISTRIBUTOR_DOMAINS).not.toContain('aro123test.com');
  });

  it('keeps every list free of a domain that appears in another one', () => {
    const all = Object.values(KNOWN_DOMAINS).flat();
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('a country site is the same company and an unrelated suffix is not', () => {
  it('still reaches the country page of the maker, which is why the rule exists', () => {
    const mfr = ['siemens.com', 'te.com', 'abb.com'];
    for (const url of ['https://siemens.de/x', 'https://te.com.cn/x', 'https://siemens.co.uk/x']) {
      expect(classify(url, mfr)).toBe('manufacturer');
    }
  });

  it('does not treat a different suffix as a country', () => {
    // newark.com is a distributor and newark.gov is a city, and a loose rule reads the second as the first
    expect(classify('https://newark.gov/permits', [])).toBeNull();
    expect(classify('https://www.ferguson.org/about', [])).toBeNull();
    expect(classify('https://abb.org/x', ['abb.com'])).toBeNull();
  });

  it('will not let a subdomain entry claim a bare domain that merely starts the same', () => {
    expect(classify('https://sea.org/x', ['sea.siemens.com'])).toBeNull();
  });
});
