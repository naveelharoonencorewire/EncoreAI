import type { SourceTier } from './research';
import { FEED_DISTRIBUTOR_DOMAINS } from './distributor-domains';
import { MANUFACTURER_BY_PREFIX, MANUFACTURER_DOMAINS } from './manufacturer-prefixes';

const INDEPENDENT = [
  'ul.com',
  'ulsolutions.com',
  'productiq.ulprospector.com',
  'nema.org',
  'nfpa.org',
  'ashrae.org',
  'ieee.org',
  'iec.ch',
  'ansi.org',
  'designlights.org',
  'energystar.gov',
  'energy.gov',
  'nist.gov',
  'osha.gov',
  'cpsc.gov',
  'csagroup.org',
  'intertek.com',
  'etlsemko.com',
];

// the national sellers and the component houses, which their own distributor records do not carry because those are the members of their association
export const NATIONAL_DISTRIBUTOR_DOMAINS = [
  'grainger.com',
  'amazon.com',
  'ebay.com',
  'homedepot.com',
  'lowes.com',
  'zoro.com',
  'mcmaster.com',
  'globalindustrial.com',
  'platt.com',
  'rexelusa.com',
  'wesco.com',
  'graybar.com',
  'cesco.com',
  'alibaba.com',
  'walmart.com',
  'borderstates.com',
  'sonepar.com',
  'gexpro.com',
  'anixter.com',
  'elliottelectric.com',
  'vanmeterinc.com',
  'usesi.com',
  'ferguson.com',
  'mscdirect.com',
  'fastenal.com',
  'motionindustries.com',
  // component distributors host the maker's own datasheet, which is where a rating question is most often actually answered
  'digikey.com',
  'mouser.com',
  'newark.com',
  'alliedelec.com',
  'galco.com',
];

const DISTRIBUTOR = [...NATIONAL_DISTRIBUTOR_DOMAINS, ...FEED_DISTRIBUTOR_DOMAINS];

// whoever sells there writes the listing, so it can say what is on offer and never backs a rating
export const MARKETPLACE_DOMAINS = ['amazon.com', 'ebay.com', 'alibaba.com', 'walmart.com'];

// anyone can publish on these, so a page there is no maker's, standards body's or distributor's own however a record names it
export const SHARED_HOSTS = [
  'google.com',
  'googleusercontent.com',
  'sharepoint.com',
  'wix.com',
  'wixsite.com',
  'squarespace.com',
  'weebly.com',
  'godaddysites.com',
  'business.site',
  'github.com',
  'github.io',
  'yelp.com',
];

const TRADE_PRESS = [
  'ecmweb.com',
  'tedmag.com',
  'electricalcontractor.com',
  // where Electrical Contractor Magazine actually publishes, which reads as anonymous with only the title above listed
  'ecmag.com',
  'csemag.com',
  'plantengineering.com',
  'controleng.com',
  'automationworld.com',
  'ledsmagazine.com',
];

const INFORMAL = [
  'reddit.com',
  'quora.com',
  'youtube.com',
  'facebook.com',
  'x.com',
  'twitter.com',
  'linkedin.com',
  'stackexchange.com',
  'mikeholt.com',
  'diychatroom.com',
  'electriciantalk.com',
  'medium.com',
  'blogspot.com',
  'wordpress.com',
  'wikipedia.org',
];

const KNOWN: [readonly string[], SourceTier][] = [
  [INDEPENDENT, 'independent'],
  [DISTRIBUTOR, 'distributor'],
  [TRADE_PRESS, 'trade_press'],
  [INFORMAL, 'informal'],
];

// parsed by hand without URL, since this package carries no platform library and is used from both sides
export function hostOf(url: string): string | null {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]+)/i.exec(url.trim());
  if (!m) return null;
  const host = (m[1].split('@').pop() ?? '')
    .replace(/:[0-9]+$/, '')
    .replace(/^www\./i, '')
    .toLowerCase();
  return host || null;
}

// only a bare registrable domain gets the country rule, since the first label of sea.siemens.com is "sea" and would match sea.org
function registrable(domain: string): string | null {
  const parts = domain.split('.');
  return parts.length === 2 && parts[0].length > 0 ? parts[0] : null;
}

const A_PUBLIC_SUFFIX = /^(co|com|net|org|gov|ac)$/;

function baseDomain(host: string): string | null {
  const parts = host.split('.').filter(Boolean);
  if (parts.length < 2) return null;
  const last = parts[parts.length - 1];
  const second = parts[parts.length - 2];
  if (parts.length > 2 && last.length === 2 && A_PUBLIC_SUFFIX.test(second)) return parts.slice(-3).join('.');
  return `${second}.${last}`;
}

// the feed names some makers by a country or product subdomain, so ca.rockwellautomation.com is listed and the maker's own documentation site is not
function sameCompany(host: string, domain: string): boolean {
  if (domain.split('.').length < 3) return false;
  const a = baseDomain(host);
  const b = baseDomain(domain);
  return a !== null && a === b;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// compiled once per domain, since building the pattern on each call makes a full sweep take seconds
const COUNTRY_PATTERNS = new Map<string, RegExp | null>();

// a country code only, since allowing any short suffix makes newark.gov a distributor and abb.org a manufacturer
function countryPattern(domain: string): RegExp | null {
  const held = COUNTRY_PATTERNS.get(domain);
  if (held !== undefined) return held;
  const label = registrable(domain);
  const built = label === null ? null : new RegExp(`(^|\\.)${escapeRe(label)}\\.(?:(?:com|co|net|org)\\.)?[a-z]{2}$`);
  COUNTRY_PATTERNS.set(domain, built);
  return built;
}

function matches(host: string, domain: string): boolean {
  if (host === domain || host.endsWith(`.${domain}`)) return true;
  // te.com.cn and siemens.de are the same company as te.com and siemens.com, and dropping them loses the maker's own page
  return countryPattern(domain)?.test(host) ?? false;
}

const ORDINARY_WORDS = new Set(['lighting', 'led', 'usa', 'sea', 'www']);

const MAKER_WORDS = new Set(
  MANUFACTURER_DOMAINS.flatMap((d) => {
    const labels = d.toLowerCase().split('.');
    // a subdomain's company is the label before the suffix, since lighting.philips.com would otherwise make every lighting question a maker lookup that is refused
    return labels.length > 2 ? [labels[0], labels[labels.length - 2]] : [labels[0]];
  }).filter((w) => w.length > 2 && !ORDINARY_WORDS.has(w)),
);

// a maker whose site is a parent's, such as SolaHD on appleton.emerson.com, is known only by its own name, which a rep may split as "Sola HD"
const MAKER_NAMES = new Set(
  [...MANUFACTURER_BY_PREFIX.values()]
    .map((m) =>
      m.manufacturer
        .toLowerCase()
        .replace(/\b(inc|corp|co|llc)\b\.?/g, '')
        .replace(/[^a-z0-9]+/g, ''),
    )
    .filter((n) => n.length >= 5),
);

export function makerWordsIn(text: string): string[] {
  const words = String(text ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const found = new Set(words.filter((w) => MAKER_WORDS.has(w)));
  for (let i = 0; i < words.length; i++) {
    for (let n = 1; n <= 3 && i + n <= words.length; n++) {
      const joined = words.slice(i, i + n).join('');
      if (MAKER_NAMES.has(joined)) found.add(joined);
    }
  }
  return [...found];
}

export function namesAMaker(text: string): boolean {
  return makerWordsIn(text).length > 0;
}

export function onASharedHost(url: string): boolean {
  const host = hostOf(url);
  return host !== null && SHARED_HOSTS.some((d) => matches(host, d));
}

const TEST_LABEL = /^(?:uat|staging|stage|stg|dev|test|testing|qa|preprod|sandbox)\d*$|^(?:uat|staging|dev|test|qa)-/;

// a maker's test site, such as uat.appleton.emerson.com, is a copy a rep can't rely on and a link a customer can't open
export function onATestHost(url: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  const labels = host.split('.');
  return labels.length > 2 && labels.slice(0, -2).some((l) => TEST_LABEL.test(l));
}

export function isMarketplace(url: string): boolean {
  const host = hostOf(url);
  return host !== null && MARKETPLACE_DOMAINS.some((d) => matches(host, d));
}

export function classify(url: string, manufacturerDomains: readonly string[] = [], sellerDomain: string | null = null): SourceTier | null {
  const host = hostOf(url);
  if (!host) return null;
  // first, so no list a record or a regenerate feeds in can hand a shared host an organisation's tier
  if (onASharedHost(url)) return null;
  if (sellerDomain && matches(host, sellerDomain.toLowerCase())) return 'seller';
  for (const domain of manufacturerDomains) {
    if (matches(host, domain.toLowerCase())) return 'manufacturer';
  }
  for (const [list, tier] of KNOWN) {
    for (const domain of list) {
      if (matches(host, domain)) return tier;
    }
  }
  // last, so a distributor or a trade title named in one of the lists above can never be taken for a maker by sharing a domain with one
  for (const domain of manufacturerDomains) {
    if (sameCompany(host, domain.toLowerCase())) return 'manufacturer';
  }
  return null;
}

export const KNOWN_DOMAINS: Readonly<Record<Exclude<SourceTier, 'seller' | 'manufacturer' | 'unknown'>, readonly string[]>> = {
  independent: INDEPENDENT,
  distributor: DISTRIBUTOR,
  trade_press: TRADE_PRESS,
  informal: INFORMAL,
};
