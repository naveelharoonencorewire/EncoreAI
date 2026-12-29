import { turnSignal } from './turn-cancellation';
import { Injectable, Logger } from '@nestjs/common';
import { lookup } from 'node:dns/promises';
import type { LookupAddress, LookupOptions } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { Agent, fetch as fetchPage } from 'undici';
import { splitBasis } from '@nudge/shared';
import type { SourceLink } from '@nudge/shared';

export interface TradeFigureHealth {
  answers: number;
  figures: number;
  held: number;
  unheld: number;
  unknown: number;
  // null when nothing has been settled, since a zero would claim a clean bill of health that no data supports
  unheldRate: number | null;
  pagesUnreadable: number;
  pagesRead: number;
  deadLinks: number;
  windowHours: number;
  figuresTotal: number;
  unheldTotal: number;
  checksSkipped: number;
}

export interface TradeFigureCheck {
  figures: string[];
  unheld: string[];
  unknown: string[];
  pagesRead: number;
  pagesUnreadable: number;
  deadLinks: number;
}

export const TRADE_FIGURE_WINDOW_MS = 24 * 60 * 60 * 1000;
const PAGE_TIMEOUT_MS = 15_000;
// one page read in all, every redirect, the address lookup and a PDF's text included
export const PAGE_DEADLINE_MS = 30_000;
const PAGE_MAX_BYTES = 8 * 1024 * 1024;
const MAX_PAGES = 6;
const MAX_REDIRECTS = 3;
const MAX_CHECKS = 2;

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
};
const WORD_NUMBER = new RegExp(`\\b(${Object.keys(WORD_NUMBERS).join('|')})\\b`, 'g');

// no bare a for amps, which would read every "2 a week" as a current
const UNITS = 'year|month|week|day|hour|minute|hp|kwh|kw|mw|w|vdc|vac|v|ka|ma|hz|ft|lumen|lm|rpm|psi|gpm|cfm';
const UNIT_AFTER_NUMBER = new RegExp(`(\\d)\\s*(?=(?:${UNITS})\\b)`, 'g');
const UNIT_AFTER_HYPHEN = new RegExp(`(\\d)-(?=(?:${UNITS})s?\\b)`, 'g');
const STANDARD_VALUES = new Set([
  '4-20 ma',
  '0-10 v',
  '24 vdc',
  '24 v',
  '50 hz',
  '60 hz',
  '50-60 hz',
  '120 v',
  '208 v',
  '230 v',
  '240 v',
  '277 v',
  '380 v',
  '400 v',
  '415 v',
  '460 v',
  '480 v',
  '575 v',
  '600 v',
]);
const NUMBER = '\\d[\\d,]*(?:\\.\\d+)?';
const RANGE = `${NUMBER}(?:\\s*(?:-|to)\\s*${NUMBER})?`;
// money, a percent, or a quantity with its unit, never a bare number or a model name like ACQ580
const FIGURE = new RegExp(
  `\\$\\s?${RANGE}(?:\\s?(?:million|billion|thousand|k|m|bn|b)\\b)?|${RANGE}\\s?(?:%|percent\\b)|${RANGE}\\s?(?:${UNITS})\\b`,
  'gi',
);

export function canonical(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\u00a0/g, ' ')
    .replace(WORD_NUMBER, (w) => String(WORD_NUMBERS[w]))
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/(\d)\s*(?:-|to|\u2026|\.{3})\s*(\d)/g, '$1-$2')
    .replace(/(\d)[\s-]*(?:volts?|v)[\s-]*(ac|dc)\b/g, '$1 v$2')
    .replace(/(\d)[\s-]*watts?\b/g, '$1 w')
    .replace(/(\d)[\s-]*volts?\b/g, '$1 v')
    .replace(/(\d)[\s-]*(?:horsepower|horse power)\b/g, '$1 hp')
    .replace(/(\d)[\s-]*hertz\b/g, '$1 hz')
    .replace(UNIT_AFTER_HYPHEN, '$1 ')
    .replace(/(\d)\s*(?:%|percent\b|per cent\b)/g, '$1%')
    .replace(/\$\s+(\d)/g, '$$$1')
    .replace(/\b(year|month|week|day|hour|minute|lumen)s\b/g, '$1')
    .replace(/\bhrs?\b/g, 'hour')
    .replace(/\bfeet\b/g, 'ft')
    .replace(UNIT_AFTER_NUMBER, '$1 ')
    .replace(/\s+/g, ' ');
}

function numbersIn(text: string): string[] {
  return (canonical(text).match(/\d+(?:\.\d+)?/g) ?? []).map((n) => n.replace(/\.0+$/, ''));
}

function answerBody(written: string): string {
  return splitBasis(written)
    .body.split('\n')
    .filter((l) => !/^\s*(?:[-*]\s*)?ask them:/i.test(l))
    .join('\n')
    .replace(/\((?:[a-z0-9-]+\.)+[a-z]{2,}(?:,\s*(?:[a-z0-9-]+\.)+[a-z]{2,})*\)/gi, '');
}

export function figuresIn(written: string, question: string): string[] {
  // the question's own figures with their units, since 25 hp asked about says nothing of a 25% saving in the answer
  const asked = new Set([...canonical(question).matchAll(FIGURE)].map((m) => m[0].trim()));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of canonical(answerBody(written)).matchAll(FIGURE)) {
    const figure = m[0].trim();
    const nums = numbersIn(figure);
    if (nums.length === 0 || asked.has(figure) || STANDARD_VALUES.has(figure) || seen.has(figure)) continue;
    seen.add(figure);
    out.push(figure);
  }
  return out;
}

// "5 year" inside "15 year", "$100" inside "$1000" and "5 v" inside "5 vac" are not the same figure
function wholeAt(page: string, figure: string, at: number): boolean {
  const after = page.slice(at + figure.length, at + figure.length + 2);
  if (at > 0 && /[\d.$]/.test(page[at - 1])) return false;
  if (/^\d|^\.\d/.test(after)) return false;
  return !(/[a-z]$/.test(figure) && /^[a-z]/.test(after));
}

// strict on purpose: a miss is an upper bound and a hit means the page said it
export function pageHolds(page: string, figure: string): boolean {
  for (let at = page.indexOf(figure); at >= 0; at = page.indexOf(figure, at + 1)) if (wholeAt(page, figure, at)) return true;
  return holdsAsAmount(page, figure);
}

const SCALES: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

function amount(digits: string, scale: string | undefined): { value: number; within: number; scaled: boolean } {
  const by = scale ? SCALES[scale] : 1;
  const places = digits.split('.')[1]?.length ?? 0;
  return { value: Number(digits) * by, within: scale ? 0.5 * 10 ** -places * by : 0, scaled: Boolean(scale) };
}

function holdsAsAmount(page: string, figure: string): boolean {
  const m = /^\$(\d+(?:\.\d+)?)\s?(k|thousand|m|million|bn|b|billion)?$/.exec(figure);
  if (!m) return false;
  const want = amount(m[1], m[2]);
  for (const p of page.matchAll(/(?<![\d.])(\d+(?:\.\d+)?)(?![\d.])(?:\s?(thousand|million|billion|bn)\b)?/g)) {
    const got = amount(p[1], p[2]);
    // two bare amounts were already compared as text, and a loose match between them would hold any number on the page
    if (!want.scaled && !got.scaled) continue;
    if (Math.abs(got.value - want.value) <= Math.max(want.within, got.within)) return true;
  }
  return false;
}

function htmlText(html: string): string {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&copy;/gi, '©')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n: string) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&[a-z]+;/gi, ' ');
}

// stops waiting at the deadline, and the work itself stops only where it can be told to
function within<T>(work: Promise<T>, deadline: AbortSignal): Promise<T> {
  if (deadline.aborted) return Promise.reject(deadline.reason);
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(deadline.reason);
    deadline.addEventListener('abort', stop, { once: true });
    void work.then(resolve, reject).finally(() => deadline.removeEventListener('abort', stop));
  });
}

async function pdfText(bytes: Uint8Array, deadline: AbortSignal): Promise<string> {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const opening = getDocumentProxy(bytes);
  // pdf.js parses on this thread, so a document still open at the deadline is destroyed, never left working unread
  const stop = (): void =>
    void opening.then(
      (pdf) => pdf.loadingTask.destroy(),
      () => undefined,
    );
  deadline.addEventListener('abort', stop, { once: true });
  try {
    const pdf = await within(opening, deadline);
    return (await within(extractText(pdf, { mergePages: true }), deadline)).text;
  } finally {
    deadline.removeEventListener('abort', stop);
  }
}

const V4_INWARD: readonly [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
];
// a mapped address is checked against the IPv4 ranges, and every other IPv6 form that can carry an IPv4 one (compatible, NAT64, 6to4, Teredo) is refused whole
const V6_INWARD: readonly [string, number][] = [
  ['::', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
];
const INWARD = new BlockList();
for (const [net, bits] of V4_INWARD) INWARD.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of V6_INWARD) INWARD.addSubnet(net, bits, 'ipv6');

function inward(address: string): boolean {
  return isIP(address) === 0 || INWARD.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

// a page that redirects inward would otherwise have the box read its own network
async function publicHost(url: URL, deadline: AbortSignal): Promise<boolean> {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.internal') || host.endsWith('.local')) return false;
  const addresses = isIP(host) ? [host] : (await within(lookup(host, { all: true }), deadline)).map((a) => a.address);
  return addresses.every((a) => !inward(a));
}

const INWARD_CODE = 'ERESOLVEDINWARD';

type LookupDone = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

// the socket connects only to an address checked here, since a name checked first and resolved again by the fetch can answer inward the second time
function checkedLookup(hostname: string, options: LookupOptions, done: LookupDone): void {
  lookup(hostname, { all: true }).then(
    (found) => {
      if (found.length === 0 || found.some((a) => inward(a.address))) {
        done(Object.assign(new Error(`${hostname} resolves to an inward address`), { code: INWARD_CODE }), '', 0);
      } else if (options.all) {
        done(null, found);
      } else {
        done(null, found[0].address, found[0].family);
      }
    },
    (e: NodeJS.ErrnoException) => done(e, '', 0),
  );
}

const PAGE_AGENT = new Agent({ connect: { lookup: checkedLookup } });

async function readBody(res: { body: ReadableStream<Uint8Array> | null }): Promise<Uint8Array | null> {
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > PAGE_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

export type PageFailure = 'dead' | 'refused' | 'timeout' | 'unreadable';
export type PageRead = { text: string; finalUrl?: string } | { failed: PageFailure };
export type PageReader = (url: string) => Promise<PageRead>;

// the fetch gives up connecting on its own clock, sooner than the page timeout, and says so only in the cause
function failureOf(e: unknown): PageFailure {
  const err = e as Error & { cause?: { code?: string } };
  if (err?.cause?.code === INWARD_CODE) return 'unreadable';
  const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError' || err?.cause?.code === 'UND_ERR_CONNECT_TIMEOUT';
  return timedOut ? 'timeout' : 'refused';
}

export async function readPage(url: string, deadlineMs: number = PAGE_DEADLINE_MS): Promise<PageRead> {
  const deadline = turnSignal(deadlineMs);
  try {
    let at = new URL(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!(await publicHost(at, deadline))) return { failed: 'unreadable' };
      const res = await fetchPage(at, {
        dispatcher: PAGE_AGENT,
        redirect: 'manual',
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; NudgeFigureCheck/1.0)', accept: 'text/html,application/pdf;q=0.9,*/*;q=0.5' },
        signal: AbortSignal.any([AbortSignal.timeout(PAGE_TIMEOUT_MS), deadline]),
      });
      const next = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && next) {
        at = new URL(next, at);
        continue;
      }
      if (res.status === 404 || res.status === 410) return { failed: 'dead' };
      if (!res.ok) return { failed: 'refused' };
      const bytes = await readBody(res);
      if (!bytes) return { failed: 'unreadable' };
      const type = res.headers.get('content-type') ?? '';
      const isPdf = type.includes('pdf') || new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-';
      return { text: canonical(isPdf ? await pdfText(bytes, deadline) : htmlText(new TextDecoder().decode(bytes))), finalUrl: at.href };
    }
    return { failed: 'unreadable' };
  } catch (e) {
    return { failed: failureOf(e) };
  }
}

export async function checkTradeFigures(
  question: string,
  written: string,
  sources: readonly SourceLink[],
  read: PageReader = readPage,
): Promise<TradeFigureCheck | null> {
  const figures = figuresIn(written, question);
  if (figures.length === 0 || sources.length === 0) return null;
  const pages = await Promise.all(sources.slice(0, MAX_PAGES).map((s) => read(s.url)));
  const readable = pages.flatMap((p) => ('text' in p ? [p.text] : []));
  const missing = figures.filter((f) => !readable.some((p) => pageHolds(p, f)));
  // a figure missing from what could be read may sit on a page that could not or a cited page past the cap, so only a full read can call it unheld
  const allRead = readable.length === pages.length && sources.length <= MAX_PAGES;
  return {
    figures,
    unheld: allRead ? missing : [],
    unknown: allRead ? [] : missing,
    pagesRead: readable.length,
    pagesUnreadable: pages.length - readable.length,
    deadLinks: pages.filter((p) => 'failed' in p && p.failed === 'dead').length,
  };
}

interface Checked extends TradeFigureCheck {
  at: number;
}

@Injectable()
export class TradeFigureMonitor {
  private readonly logger = new Logger('trade-figures');
  now: () => number = () => Date.now();
  read: PageReader = readPage;
  private events: Checked[] = [];
  private figuresTotal = 0;
  private unheldTotal = 0;
  private running = 0;
  private skipped = 0;

  constructor(readonly enabled: boolean) {}

  // fire and forget from the answer path, so nothing here may throw
  check(question: string, written: string, sources: readonly SourceLink[]): void {
    if (!this.enabled) return;
    // each check reads up to six pages of up to 8 MB, so a burst of answers is sampled and never read all at once
    if (this.running >= MAX_CHECKS) {
      this.skipped += 1;
      return;
    }
    this.running += 1;
    void this.run(question, written, sources)
      .catch((e: Error) => this.logger.warn(`trade figure check threw: ${e.message}`))
      .finally(() => (this.running -= 1));
  }

  async run(question: string, written: string, sources: readonly SourceLink[]): Promise<TradeFigureCheck | null> {
    const result = await checkTradeFigures(question, written, sources, this.read);
    if (!result) return null;
    const at = this.now();
    this.events.push({ ...result, at });
    this.figuresTotal += result.figures.length;
    this.unheldTotal += result.unheld.length;
    this.prune(at);
    const unheld = result.unheld.length > 0 ? `; on no cited page: ${result.unheld.join(', ')}` : '';
    const unknown = result.unknown.length > 0 ? `; not on the pages read: ${result.unknown.join(', ')}` : '';
    const held = result.figures.length - result.unheld.length - result.unknown.length;
    this.logger.log(
      `trade figures: ${held} of ${result.figures.length} held on ${result.pagesRead} cited pages read, ${result.pagesUnreadable} unreadable, ${result.deadLinks} dead${unheld}${unknown}`,
    );
    return result;
  }

  health(): TradeFigureHealth {
    this.prune(this.now());
    const figures = this.events.reduce((n, e) => n + e.figures.length, 0);
    const unheld = this.events.reduce((n, e) => n + e.unheld.length, 0);
    const unknown = this.events.reduce((n, e) => n + e.unknown.length, 0);
    const held = figures - unheld - unknown;
    return {
      answers: this.events.length,
      figures,
      held,
      unheld,
      unknown,
      unheldRate: held + unheld === 0 ? null : unheld / (held + unheld),
      pagesUnreadable: this.events.reduce((n, e) => n + e.pagesUnreadable, 0),
      pagesRead: this.events.reduce((n, e) => n + e.pagesRead, 0),
      deadLinks: this.events.reduce((n, e) => n + e.deadLinks, 0),
      windowHours: TRADE_FIGURE_WINDOW_MS / 3_600_000,
      figuresTotal: this.figuresTotal,
      unheldTotal: this.unheldTotal,
      checksSkipped: this.skipped,
    };
  }

  private prune(at: number): void {
    const cutoff = at - TRADE_FIGURE_WINDOW_MS;
    if (this.events.length > 0 && this.events[0].at > cutoff) return;
    this.events = this.events.filter((e) => e.at > cutoff);
  }
}
