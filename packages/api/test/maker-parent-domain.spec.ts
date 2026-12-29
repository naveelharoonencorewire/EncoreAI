import { describe, expect, it } from 'vitest';
import { classify, KNOWN_DOMAINS, MANUFACTURER_DOMAINS } from '@nudge/shared';

// the feed names seven makers by a country or product subdomain, so the maker's own documentation site would read as an anonymous page

const maker = (url: string): string | null => classify(url, MANUFACTURER_DOMAINS);

describe('a maker named by a subdomain still owns its own site', () => {
  // Rockwell is listed as ca.rockwellautomation.com, and a technical claim has to trace to the maker's documentation or it is dropped
  it('reads the parent site and the documentation site as the maker', () => {
    expect(maker('https://www.rockwellautomation.com/en-us/products/hardware.html')).toBe('manufacturer');
    expect(maker('https://literature.rockwellautomation.com/idc/groups/literature/documents/td/1769-td001_-en-p.pdf')).toBe('manufacturer');
  });

  it('does the same for the others the feed names that way', () => {
    for (const url of [
      'https://www.emerson.com/en-us/catalog',
      'https://www.philips.com/a-w/about/news',
      'https://na.panasonic.com/us/products',
      'https://www.mersen.com/products',
    ]) {
      expect(maker(url), url).toBe('manufacturer');
    }
  });

  it('leaves a maker named in full exactly as it was', () => {
    expect(maker('https://www.lutron.com/en-US/Products/Pages/Vive.aspx')).toBe('manufacturer');
    expect(maker('https://www.abb.com/products/drives')).toBe('manufacturer');
  });

  // the widening runs last on purpose, so a distributor or a trade title can never be taken for a maker by sharing a domain with one
  it('takes nothing away from a tier that names its own domain', () => {
    for (const [tier, list] of Object.entries(KNOWN_DOMAINS)) {
      for (const domain of list as readonly string[]) {
        expect(maker(`https://www.${domain}/`), domain).toBe(tier);
        expect(maker(`https://shop.${domain}/a`), domain).toBe(tier);
      }
    }
  });

  // a second label under a country code is the suffix and not the company, or two unrelated firms under co.uk become one
  it('does not read two companies under a country suffix as one', () => {
    const domains = ['one.example.co.uk'];
    expect(classify('https://www.other.co.uk/', domains)).toBeNull();
    expect(classify('https://shop.example.co.uk/', domains)).toBe('manufacturer');
  });
});
