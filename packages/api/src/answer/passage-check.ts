import { Logger } from '@nestjs/common';
import type { ComparisonPoint, IncentiveProgram, SavingRange, SourceLink } from '@nudge/shared';
import { figuresIn, pageHolds } from '../common/trade-figures.monitor';
import type { PageRead } from '../common/trade-figures.monitor';
import { isPrimary } from '../research/research.provider';

export type PageText = (url: string) => Promise<PageRead>;

const log = new Logger('passage-check');

// a brief waits on these reads, so a page that hasn't answered by then is kept unchecked
export const PASSAGE_PAGE_MS = 6_000;

// a page this short is a paywall stub or a page built by script, so a figure missing from it is not called a miss
export const FULL_PAGE_CHARS = 2000;

// sites a maker's name does not spell, checked beside isPrimary
const MAKER_SITES: Readonly<Record<string, readonly string[]>> = {
  schneider: ['se.com'],
  'square d': ['se.com'],
  'allen-bradley': ['ab.com', 'rockwellautomation.com'],
  'allen bradley': ['ab.com', 'rockwellautomation.com'],
  philips: ['signify.com'],
  ge: ['ge.com', 'gecurrent.com', 'currentlighting.com'],
  nlight: ['acuitybrands.com'],
  wattstopper: ['legrand.us', 'legrand.com'],
};

// the maker's own site, never a government page or another maker's, since a claim about one maker read off a rival's site is the rival's word
export function onMakersSite(url: string, maker: string | null | undefined): boolean {
  const host = URL.canParse(url) ? new URL(url).hostname.toLowerCase().replace(/^www\./, '') : '';
  if (!host || !maker || /(?:^|\.)gov(?:\.[a-z]{2})?$/.test(host)) return false;
  if (isPrimary(url, maker)) return true;
  const name = maker.toLowerCase();
  return Object.entries(MAKER_SITES).some(
    ([word, sites]) =>
      new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')}\\b`).test(name) &&
      sites.some((s) => host === s || host.endsWith(`.${s}`)),
  );
}

async function pagesFor(urls: readonly string[], read: PageText): Promise<Map<string, PageRead>> {
  const unique = [...new Set(urls)];
  const reads = await Promise.all(unique.map((u) => read(u).catch((): PageRead => ({ failed: 'unreadable' }))));
  return new Map(unique.map((u, i) => [u, reads[i]]));
}

const readInFull = (page: PageRead | undefined): page is { text: string } =>
  Boolean(page && 'text' in page && page.text.length >= FULL_PAGE_CHARS);

interface Screened<T> {
  kept: T[];
  missed: number;
  pages: number;
  full: number;
  ms: number;
}

const readNote = (r: Pick<Screened<unknown>, 'pages' | 'full' | 'ms'>) =>
  r.pages === 0 ? 'no page read' : `${r.pages} page${r.pages === 1 ? '' : 's'} read, ${r.full} in full, in ${r.ms}ms`;

// a passage goes only when its page was read in full and a figure in it is not there; an unread or short page keeps it, since the miss may be the read's
async function onTheirPages<T>(
  items: readonly T[],
  urlOf: (t: T) => string,
  textOf: (t: T) => string,
  read: PageText | undefined,
): Promise<Screened<T>> {
  const none = { kept: [...items], missed: 0, pages: 0, full: 0, ms: 0 };
  if (!read) return none;
  const figured = items.filter((i) => figuresIn(textOf(i), '').length > 0);
  if (figured.length === 0) return none;
  const started = Date.now();
  const pages = await pagesFor(figured.map(urlOf), read);
  const kept = items.filter((i) => {
    const figures = figuresIn(textOf(i), '');
    const page = pages.get(urlOf(i));
    return figures.length === 0 || !readInFull(page) || figures.every((f) => pageHolds(page.text, f));
  });
  const full = [...pages.values()].filter(readInFull).length;
  return { kept, missed: items.length - kept.length, pages: pages.size, full, ms: Date.now() - started };
}

// each point on its maker's own site, then its figures on its page
export async function checkedPoints(
  points: readonly ComparisonPoint[],
  incumbent: string,
  proposing: string | null,
  read: PageText | undefined,
): Promise<ComparisonPoint[]> {
  const own = points.filter((p) => onMakersSite(p.url, p.side === 'incumbent' ? incumbent : proposing));
  const r = await onTheirPages(
    own,
    (p) => p.url,
    (p) => p.passage,
    read,
  );
  if (r.pages > 0 || r.kept.length < points.length) {
    log.log(
      `comparison points: ${r.kept.length} of ${points.length} kept, ${points.length - own.length} off the maker's own site, ${r.missed} with a figure their page lacks; ${readNote(r)}`,
    );
  }
  return r.kept;
}

export async function checkedPrograms(programs: readonly IncentiveProgram[], read: PageText | undefined): Promise<IncentiveProgram[]> {
  const r = await onTheirPages(
    programs,
    (p) => p.url,
    (p) => [p.amount?.said, p.qualifies, p.preApproval].filter(Boolean).join(' '),
    read,
  );
  if (r.pages > 0 || r.missed > 0)
    log.log(`incentive programs: ${r.kept.length} of ${programs.length} kept, ${r.missed} with a figure their page lacks; ${readNote(r)}`);
  return r.kept;
}

// a page's "29 to 63 percent" reads as 29-63%, which holds 63% as text and 29% only as the start of the range
function holdsPercent(text: string, n: number): boolean {
  const num = String(n).replace('.', '\\.');
  return pageHolds(text, `${n}%`) || new RegExp(`(?<![\\d.])${num}-\\d+(?:\\.\\d+)?%`).test(text);
}

// the range has no page of its own, so each end must be on one of its pages, and a range is set aside only when every page was read in full without it
export async function rangeOnItsPages(
  range: Pick<SavingRange, 'low' | 'high'>,
  sources: readonly SourceLink[],
  read: PageText | undefined,
): Promise<boolean> {
  if (!read || sources.length === 0) return true;
  const started = Date.now();
  const pages = [
    ...(
      await pagesFor(
        sources.map((s) => s.url),
        read,
      )
    ).values(),
  ];
  const full = pages.filter(readInFull);
  const note = readNote({ pages: pages.length, full: full.length, ms: Date.now() - started });
  const said = `saving range ${range.low}% to ${range.high}%`;
  if (full.length < pages.length) {
    log.log(`${said}: kept unchecked, not every page read in full; ${note}`);
    return true;
  }
  const missing = [range.low, range.high].filter((n) => !full.some((p) => holdsPercent(p.text, n)));
  log.log(missing.length === 0 ? `${said}: kept; ${note}` : `${said}: set aside, ${missing.join('% and ')}% on none of its pages; ${note}`);
  return missing.length === 0;
}
