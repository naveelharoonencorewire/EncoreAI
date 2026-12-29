import * as sql from 'mssql';
import { host } from './shared';
import type { Artefact } from './shared';

const STRIP = `UPPER(REPLACE(REPLACE(REPLACE(REPLACE(SUBSTRING(ItemCode, CHARINDEX('-', ItemCode) + 1, 200), '-', ''), ' ', ''), '/', ''), '.', ''))`;

// the feed carries one record per region and per selling arm, so the parent brand is the part before the first separator
function family(name: string): string {
  return name.split(' - ')[0].trim();
}

// names the feed uses where a manufacturer was never identified, which must never be read out as a brand
const PLACEHOLDER = /^(NP Manufacturer|IDEA Volumetrics Manufacturer|Unknown)/i;

// a prefix names a brand only when the items behind it agree, since catalog numbers collide across makers
const MIN_SHARE = 80;
const MIN_MATCHES = 5;

// a maker's second site, where the feed names one and a search comes back with the other, or the page reads as anonymous and its claims are dropped
const ALSO_THEIRS: readonly string[] = [
  'schneider-electric.com',
  'bannerengineering.com',
  'phoenixcontact.com',
  'sick.com',
  'turck.us',
  'turck.com',
  // the feed spells it weidmuller.com and their own site is weidmueller.com
  'weidmueller.com',
];

// the platform's own site is among the feed's manufacturer records, and a page there is never a maker's
const NOT_A_MAKER: ReadonlySet<string> = new Set(['idea4industry.com', 'ideademo.com']);

interface Vote {
  n: number;
  site: string | null;
  best: number;
}

export interface PrefixRow {
  prefix: string;
  manufacturer: string;
  domain: string | null;
  matches: number;
  share: number;
  runnerUp: string | null;
  sales: number;
}

export interface ManufacturerResult {
  artefact: Artefact;
  review: PrefixRow[];
}

export interface VoteRow {
  prefix: unknown;
  name: unknown;
  site: unknown;
  n: unknown;
}

export function rankPrefixes(recordset: readonly VoteRow[], salesBy: ReadonlyMap<string, number>): PrefixRow[] {
  const votes = new Map<string, Map<string, Vote>>();
  for (const x of recordset) {
    const name = String(x.name ?? '').trim();
    if (!name || PLACEHOLDER.test(name)) continue;
    const p = String(x.prefix).trim();
    const f = family(name);
    if (!votes.has(p)) votes.set(p, new Map());
    const bucket = votes.get(p) as Map<string, Vote>;
    const prev = bucket.get(f) ?? { n: 0, site: null, best: 0 };
    const n = Number(x.n);
    const site = host(x.site);
    // a record naming no website must never outrank one that does, and an equal match count has to break the same way on every run
    const wins = site !== null && (prev.site === null || n > prev.best || (n === prev.best && site < prev.site));
    bucket.set(f, {
      n: prev.n + n,
      site: wins ? site : prev.site,
      best: site !== null ? Math.max(prev.best, n) : prev.best,
    });
  }

  return [...votes.entries()]
    .map(([prefix, bucket]) => {
      // the name breaks a tie, since the order rows arrive in is the database's business and not a fact about the brand
      const ranked = [...bucket.entries()].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]));
      const total = ranked.reduce((a, b) => a + b[1].n, 0);
      const [name, top] = ranked[0];
      return {
        prefix,
        manufacturer: name,
        domain: top.site,
        matches: top.n,
        share: Math.round((top.n / total) * 1000) / 10,
        runnerUp: ranked[1]?.[0] ?? null,
        sales: salesBy.get(prefix) ?? 0,
      };
    })
    .sort((a, b) => b.sales - a.sales || a.prefix.localeCompare(b.prefix));
}

export async function deriveManufacturers(pool: sql.ConnectionPool, entity: number): Promise<ManufacturerResult> {
  const r = await pool.request().input('e', sql.Int, entity).query(`
    WITH mine AS (
      SELECT DISTINCT ItemCode, RTRIM(LEFT(ItemCode, CHARINDEX('-', ItemCode) - 1)) AS prefix, ${STRIP} AS ck
        FROM NudgeRevenueItemTable WHERE Entity = @e AND CHARINDEX('-', ItemCode) > 1
    )
    SELECT m.prefix, a.ManufacturerName AS name, a.WebsiteURL AS site, COUNT(*) AS n
      FROM mine m
      JOIN feed_at.dbo.Product pr ON pr.StrippedCatalogNumber = m.ck
      LEFT JOIN feed_at.dbo.Manufacturer_Account a ON a.PublicIdofManufacturer = pr.PublicIdofManufacturer
     GROUP BY m.prefix, a.ManufacturerName, a.WebsiteURL`);

  const s = await pool.request().input('e', sql.Int, entity).query(`
    SELECT RTRIM(LEFT(ItemCode, CHARINDEX('-', ItemCode) - 1)) AS prefix, SUM(AnnualSales) AS sales
      FROM NudgeRevenueItemTable WHERE Entity = @e AND CHARINDEX('-', ItemCode) > 1
     GROUP BY RTRIM(LEFT(ItemCode, CHARINDEX('-', ItemCode) - 1))`);
  const salesBy = new Map(s.recordset.map((x) => [String(x.prefix).trim(), Number(x.sales) || 0]));

  const all = await pool
    .request()
    .input('e', sql.Int, entity)
    .query(`SELECT SUM(AnnualSales) AS total FROM NudgeRevenueItemTable WHERE Entity = @e`);
  const grand = Number(all.recordset[0].total) || 0;

  const sites = await pool.request().query(`
    SELECT DISTINCT WebsiteURL FROM feed_at.dbo.Manufacturer_Account
     WHERE WebsiteURL IS NOT NULL AND LTRIM(RTRIM(WebsiteURL)) <> ''`);
  const fromTheFeed = sites.recordset
    .map((x) => host(x.WebsiteURL))
    .filter((d): d is string => d !== null && d.includes('.') && !NOT_A_MAKER.has(d));
  const everyDomain = [...new Set([...fromTheFeed, ...ALSO_THEIRS])].sort();

  const rows = rankPrefixes(r.recordset, salesBy);

  const confident = rows.filter((x) => x.share >= MIN_SHARE && x.matches >= MIN_MATCHES);
  const review = rows.filter((x) => !(x.share >= MIN_SHARE && x.matches >= MIN_MATCHES));
  const pc = (v: number): string => (grand === 0 ? '0.0' : ((v / grand) * 100).toFixed(1));
  const sum = (list: readonly PrefixRow[]): number => list.reduce((a, b) => a + b.sales, 0);

  return {
    review,
    artefact: {
      file: 'manufacturer-prefixes.ts',
      count: confident.length,
      summary:
        `entity ${entity}: ${confident.length} confident prefixes carrying ${pc(sum(confident))}% of sales, ` +
        `${review.length} for review carrying ${pc(sum(review))}%, ${everyDomain.length} manufacturer domains`,
      contents: emit(confident, everyDomain),
    },
  };
}

function emit(rows: readonly PrefixRow[], everyDomain: readonly string[]): string {
  const entries = rows.map(
    (r) => `  ['${r.prefix}', { manufacturer: ${JSON.stringify(r.manufacturer)}, domain: ${r.domain ? `'${r.domain}'` : 'null'} }],`,
  );
  const domains = everyDomain.map((d) => `  '${d}',`);
  return [
    '// GENERATED by tools/reference-data, do not edit; every row cleared 80% agreement over at least 5 matched catalog numbers',
    '',
    'export interface PrefixedManufacturer {',
    '  manufacturer: string;',
    '  domain: string | null;',
    '}',
    '',
    '// their item codes carry a manufacturer prefix ahead of the first hyphen, which is the only part of the code that names a brand',
    'export const MANUFACTURER_BY_PREFIX: ReadonlyMap<string, PrefixedManufacturer> = new Map([',
    ...entries,
    ']);',
    '',
    "// every manufacturer site the feed names, not only those a prefix reaches, since a page is the maker's own however the item was mapped",
    'export const MANUFACTURER_DOMAINS: readonly string[] = [',
    ...domains,
    '];',
    '',
    '// a record writes the separator as a hyphen and a microphone as a space, and the number itself carries hyphens, so both are candidates',
    'function separators(itemCode: string): number[] {',
    "  const at = [itemCode.indexOf('-'), itemCode.search(/\\s/)].filter((i) => i > 0);",
    '  return [...new Set(at)].sort((a, b) => a - b);',
    '}',
    '',
    'function prefixAt(itemCode: string, cut: number): string {',
    '  return itemCode.slice(0, cut).trim().toUpperCase();',
    '}',
    '',
    '// the map decides which separator ended the prefix, since "SIEM A6X-301750-50" cut at its first hyphen gives a prefix of "SIEM A6X"',
    'export function prefixCut(itemCode: string): number {',
    '  const at = separators(itemCode);',
    '  return at.find((cut) => MANUFACTURER_BY_PREFIX.has(prefixAt(itemCode, cut))) ?? at[0] ?? -1;',
    '}',
    '',
    '// everything after the separator is the catalog number, so the brand is whatever sits in front of it',
    'export function manufacturerOf(itemCode: string): PrefixedManufacturer | null {',
    '  const cut = prefixCut(itemCode);',
    '  if (cut < 1) return null;',
    '  return MANUFACTURER_BY_PREFIX.get(prefixAt(itemCode, cut)) ?? null;',
    '}',
    '',
  ].join('\n');
}
