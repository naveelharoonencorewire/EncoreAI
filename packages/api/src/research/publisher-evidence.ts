import { comparedProducts, hostOf, namesAModel, onASharedHost, onATestHost } from '@nudge/shared';
import type { ResearchFinding } from '@nudge/shared';
import type { PageReader } from '../common/trade-figures.monitor';
import type { ResearchRequest } from './research.provider';

const MAX_PAGES = 8;
const WORD = /[a-z\d]+(?:-[a-z\d]+)*/gi;

function escape(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function productIdentity(req: ResearchRequest): { brands: string[]; models: string[] } {
  const brands = new Set<string>(req.maker ? [req.maker.toLowerCase()] : []);
  const models = new Set<string>();
  const sides = req.ask === 'comparison' ? (comparedProducts(req.question) ?? []) : [];
  for (const phrase of [req.subject, ...sides, req.question]) {
    const words =
      phrase
        .toLowerCase()
        .replace(/[\u2010-\u2015\u2212]/g, '-')
        .match(WORD) ?? [];
    words.forEach((word, i) => {
      if (!namesAModel(word)) return;
      models.add(word);
      // A named maker can be more than one word. Only use words next to a model in the request.
      for (let n = 1; n <= 3 && n <= i; n++) {
        const name = words.slice(i - n, i);
        if (name.every((part) => /^[a-z]{2,}$/.test(part)) && name.join('').length >= 3) brands.add(name.join(' '));
      }
    });
  }
  return { brands: [...brands], models: [...models] };
}

function publisherMatches(text: string, host: string, brands: readonly string[]): boolean {
  const label = host.split('.')[0].replace(/[^a-z0-9]/g, '');
  const namesItsSite = new RegExp(`(?<![a-z0-9.-])(?:www\\.)?${escape(host)}(?![a-z0-9-]|\\.[a-z0-9-])`, 'i').test(text);
  return brands.some((brand) => {
    const name = `\\b${brand.split(/\s+/).map(escape).join('\\s+')}\\b`;
    const publisher = `(${name}(?:\\s+[a-z]+){0,5})`;
    const copyright = new RegExp(`(?:©|copyright)\\s*(?:copyright\\s*)?(?:\\d{4}\\s+)?(?:[a-z]+\\s+)?${publisher}`, 'gi');
    const owners = [...text.matchAll(copyright)];
    if (owners.length > 0 && namesItsSite) return true;
    const contact = new RegExp(
      `\\b(?:contact(?:\\s+information|\\s*&\\s*support)?|published by|manufactured by)\\s*[:.-]?\\s*${publisher}`,
      'gi',
    );
    return [...owners, ...text.matchAll(contact)].some((match) => {
      const words = match[1].toLowerCase().split(/\s+/);
      return words.some((_, i) => words.slice(0, i + 1).join('') === label);
    });
  });
}

export async function verifyProductPublishers(
  findings: ResearchFinding[],
  req: ResearchRequest,
  read: PageReader,
): Promise<ResearchFinding[]> {
  if (req.needs !== 'technical') return findings;
  const { brands, models } = productIdentity(req);
  if (brands.length === 0 || models.length === 0) return findings;

  const urls = [...new Set(findings.filter((f) => f.tier === 'unknown').map((f) => f.url))]
    .filter((url) => url.startsWith('https://') && !onASharedHost(url) && !onATestHost(url))
    .slice(0, MAX_PAGES);
  const confirmed = await Promise.all(
    urls.map(async (url) => {
      const host = hostOf(url);
      if (!host) return null;
      const page = await read(url).catch(() => null);
      if (!page || !('text' in page) || (page.finalUrl && (!page.finalUrl.startsWith('https://') || hostOf(page.finalUrl) !== host)))
        return null;
      const exactModel = models.some((model) => new RegExp(`(?<![a-z0-9-])${escape(model)}(?![a-z0-9-])`, 'i').test(page.text));
      return exactModel && publisherMatches(page.text, host, brands) ? url : null;
    }),
  );
  const verified = new Set(confirmed);
  return findings.map((finding) =>
    finding.tier === 'unknown' && verified.has(finding.url) ? { ...finding, tier: 'manufacturer' } : finding,
  );
}
