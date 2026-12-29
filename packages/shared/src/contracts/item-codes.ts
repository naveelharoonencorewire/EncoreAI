import { manufacturerOf, MANUFACTURER_BY_PREFIX, prefixCut } from './manufacturer-prefixes';
import type { PrefixedManufacturer } from './manufacturer-prefixes';

// many codes end in a bare letter in brackets, and plenty carry two as in "(N)(C)", so one pass is not enough
const TRAILING_MARKER = /(\(\s*[A-Za-z]\s*\)\s*)+$/;

export interface ItemCodeParts {
  prefix: string;
  catalogNumber: string | null;
}

// a catalog number carries at least one digit, and a line that carries none is a lot or a category, with nothing to look up
function looksLikeCatalogNumber(text: string): boolean {
  return /[0-9]/.test(text);
}

export function splitItemCode(itemCode: string): ItemCodeParts | null {
  const cut = prefixCut(itemCode);
  if (cut < 1) return null;
  const prefix = itemCode.slice(0, cut).trim().toUpperCase();
  if (prefix.length === 0) return null;
  const rest = itemCode
    .slice(cut + 1)
    // the other separator sits right behind the chosen one in "ABB -2TLA020051R5100", and it is not part of the number
    .replace(/^[-\s]+/, '')
    .replace(TRAILING_MARKER, '')
    // many codes pad with runs of spaces, which reach a search as though they were part of the number
    .replace(/\s+/g, ' ')
    .trim();
  return { prefix, catalogNumber: rest.length > 0 && looksLikeCatalogNumber(rest) ? rest : null };
}

export function catalogNumberOf(itemCode: string): string | null {
  return splitItemCode(itemCode)?.catalogNumber ?? null;
}

export interface ProductSubject {
  searchFor: string;
  manufacturer: string;
  // the maker's own site as the map has it, kept for tiering and NOT for steering a search, since some rows still carry a site from an old acquisition
  domain: string | null;
  isCategory: boolean;
}

// their data writes a prefix in capitals, so "Sola HD power supplies" is a rep naming a maker and only "SOLA LOT" can be a category line
function prefixInCapitals(heard: string): boolean {
  const prefix = heard.slice(0, prefixCut(heard)).trim();
  return /[A-Z]/.test(prefix) && prefix === prefix.toUpperCase();
}

export function productSubject(heard: string): ProductSubject | null {
  const maker = manufacturerOf(heard);
  if (!maker) return null;
  const catalogNumber = catalogNumberOf(heard);
  if (catalogNumber === null && !prefixInCapitals(heard)) return null;
  return {
    searchFor: catalogNumber ? `${maker.manufacturer} ${catalogNumber}` : heard,
    manufacturer: maker.manufacturer,
    domain: maker.domain,
    isCategory: catalogNumber === null,
  };
}

export const NOT_A_PRODUCT = 'That line is a category rather than a single product, so there is no specification to look up for it.';

// a rep says "Hoffman", their code says ERIC, and both have to reach nVent or a spoken brand passes nothing and takes whatever the web offers
const BRAND_TOKENS = new Map<string, PrefixedManufacturer>();

const NOT_A_BRAND = new Set([
  'electric',
  'electrical',
  'online',
  'company',
  'corp',
  'inc',
  'industrial',
  'automation',
  'products',
  'group',
  'usa',
  'com',
  'net',
  'org',
  // words a rep says about any product, so "this product line" or "power supplies" never names B-Line or Hammond Power Solutions
  'line',
  'power',
  'solutions',
  'sensors',
  'industries',
  'signal',
  'federal',
  'lamps',
  'lighting',
  'manufacturing',
  'canada',
  'ideal',
  'sea',
  'connectivity',
]);

// a domain label runs the brand and a suffix together, so hoffmanonline never splits into the word a rep actually says
const GLUED_SUFFIXES = ['online', 'electric', 'electrical', 'automation', 'products', 'usa', 'corp', 'inc', 'group', 'direct'];

function unglue(label: string): string[] {
  const cut = GLUED_SUFFIXES.find((s) => label.length > s.length + 2 && label.endsWith(s));
  return cut ? [label, label.slice(0, -cut.length)] : [label];
}

function brandTokens(m: PrefixedManufacturer): string[] {
  const fromName = m.manufacturer.toLowerCase().split(/[^a-z0-9]+/i);
  const fromDomain = (m.domain ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .flatMap(unglue);
  // the whole name joined, so a maker whose words are all ordinary, as Federal Signal is, is still known by both said together
  const whole = m.manufacturer
    .toLowerCase()
    .replace(/\b(inc|corp|co|llc)\b\.?/g, '')
    .replace(/[^a-z0-9]+/g, '');
  return [...fromName, ...fromDomain, whole].filter((w) => w.length > 2 && !NOT_A_BRAND.has(w));
}

function tokens(): ReadonlyMap<string, PrefixedManufacturer> {
  if (BRAND_TOKENS.size === 0) {
    for (const maker of MANUFACTURER_BY_PREFIX.values()) {
      for (const word of brandTokens(maker)) {
        // first writer wins, so a token two makers share stays with the one the map lists first and never flips
        if (!BRAND_TOKENS.has(word)) BRAND_TOKENS.set(word, maker);
      }
    }
  }
  return BRAND_TOKENS;
}

// up to three words joined, so "Sola HD" and "B Line" reach the names their makers write as one word
export function makerSaidAloud(heard: string): PrefixedManufacturer | null {
  const held = tokens();
  const words = heard
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    for (let n = 1; n <= 3 && i + n <= words.length; n++) {
      const hit = held.get(words.slice(i, i + n).join(''));
      if (hit) return hit;
    }
  }
  return null;
}
