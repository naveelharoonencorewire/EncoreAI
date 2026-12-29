import { isOfficialPage, leading, settle } from './contradictions';
import type { SourcedPassage } from './contradictions';
import type { JobFacts, SavingSource, Vertical } from './job-facts';
import { installsSaid } from './job-facts';
import type { SourceLink } from './research';

// the expected saving worked out for a job the rep gave no saving for, as a share of the energy spend
export interface SavingRange {
  low: number;
  high: number;
  source: SavingSource;
  // the pages the published range was read from, and the day it was read
  sources?: SourceLink[];
  read?: string;
  // what code said about pages that gave different ranges or were set aside as older
  notes?: string[];
  // the job it was worked out for, so a job the rep has changed since is worked out again
  forJob: string;
}

export interface QuotedSaving {
  low: number;
  high: number;
  notes: string[];
}

export const SAVING_SOURCE_QUESTION =
  "You haven't given me an expected saving for this job. Should I use my own estimate, or search the web for published figures? The search can take up to a minute.";

export const SAVING_SOURCE_OPTIONS = ['Your own estimate', 'Search the web'] as const;

const OPTION_SOURCE: Readonly<Record<(typeof SAVING_SOURCE_OPTIONS)[number], SavingSource>> = {
  'Your own estimate': 'own estimate',
  'Search the web': 'web',
};

// the button's own label, or the same words typed, and never a reading of anything else the rep wrote
export function savingSourceOption(text: string): SavingSource | null {
  const said = String(text ?? '')
    .trim()
    .replace(/[.!]+$/, '')
    .toLowerCase();
  const hit = SAVING_SOURCE_OPTIONS.find((o) => o.toLowerCase() === said);
  return hit ? OPTION_SOURCE[hit] : null;
}

const spendOf = (job: JobFacts | null | undefined): number | undefined =>
  job?.figures?.find((f) => f.kind === 'annual energy spend')?.amount;

// asked only when a saving would give a payback: the job's installs and its energy spend are known and no saving was said
export function needsSavingRange(job: JobFacts | null | undefined): boolean {
  return Boolean(job && (job.installs?.length ?? 0) > 0 && spendOf(job) !== undefined && !job.saving);
}

const PROJECT_WORDS: Readonly<Record<string, string>> = {
  'new construction': 'new construction with',
  retrofit: 'a retrofit to',
  expansion: 'an expansion with',
  maintenance: 'maintenance work on',
  replacement: 'a replacement with',
  modernization: 'a modernization to',
};

const PLACE_WORDS: Readonly<Record<Vertical, string>> = {
  'data center': 'a data center',
  'food and beverage': 'a food and beverage plant',
  healthcare: 'a healthcare facility',
  'commercial office': 'a commercial office',
  warehouse: 'a warehouse',
  education: 'a school or college building',
  automotive: 'an automotive plant',
  retail: 'a retail store',
};

// the job as the estimate and the search are given it, never naming the account
export function savingJob(job: JobFacts): string {
  const what = installsSaid(job.installs ?? []);
  const kind = job.projectType ? `${PROJECT_WORDS[job.projectType]} ${what}` : what;
  return job.vertical ? `${kind} in ${PLACE_WORDS[job.vertical]}` : kind;
}

export function savingSearchQuestion(job: JobFacts): string {
  return `What energy saving, as a percentage of energy use, does ${savingJob(job)} typically give? Give the typical range as two percentages, with the sources.`;
}

const DASHES = `-${String.fromCharCode(0x2013, 0x2014)}`;
const NUMBER = String.raw`(\d+(?:\.\d+)?)`;
const PERCENT = String.raw`\s*(?:%|percent\b|per cent\b)`;
// "and" joins a range only after "between", since "30 and cut maintenance 20%" is two figures
const RANGE = new RegExp(
  String.raw`\bbetween\s+${NUMBER}(?:${PERCENT})?\s+and\s+${NUMBER}${PERCENT}|${NUMBER}(?:${PERCENT})?\s*(?:to|[${DASHES}])\s*${NUMBER}${PERCENT}`,
  'gi',
);

// the one range of percentages in a quote, parsed here and never taken from the model
export function percentRangeIn(said: string): { low: number; high: number } | null {
  const found = [...String(said ?? '').matchAll(RANGE)];
  if (found.length !== 1) return null;
  const m = found[0];
  return inRange(Number(m[1] ?? m[3]), Number(m[2] ?? m[4]));
}

function inRange(low: unknown, high: unknown): { low: number; high: number } | null {
  if (typeof low !== 'number' || typeof high !== 'number' || !Number.isFinite(low) || !Number.isFinite(high)) return null;
  return low > 0 && low <= high && high < 100 ? { low, high } : null;
}

export const SAVING_ESTIMATE_BRIEF = [
  'A sales rep at an electrical distributor is building a business case for a customer project.',
  'From your own general knowledge of the trade, give the energy saving that kind of project typically gives, as a percentage of the energy use of what it replaces, as a range from low to high.',
  'Return ONLY strict JSON: {"low": number, "high": number}. Return {"low": null, "high": null} when the description is not enough to say.',
].join('\n');

// a range the model gave from its own knowledge, kept only when both ends are percentages in order
export function savingEstimateFrom(content: string): { low: number; high: number } | null {
  try {
    const raw = JSON.parse(content) as { low?: unknown; high?: unknown };
    return inRange(raw?.low, raw?.high);
  } catch {
    return null;
  }
}

export const SAVING_QUOTE_BRIEF = [
  'Below is the text of a web search about the energy saving a kind of project gives, and the pages it cited.',
  'List each passage that gives the typical saving as a range of two percentages of energy use or energy cost for that kind of project, at most four, one for each page that gives one. For each, copy these character for character from the text:',
  '"said": the shortest passage giving the range; "dated": the passage giving the date of the document it came from, or null when the text gives none.',
  'Also give "url": the page it came from, exactly as listed under Pages.',
  'Never copy a range about cost, payback, rebates, lifetime or anything but the energy saving.',
  'Return ONLY strict JSON: {"ranges": [{"said": string, "dated": string or null, "url": string}]}, or {"ranges": []} when the text gives no such range.',
].join('\n');

const plain = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

function quoteIn(said: unknown, searched: string, longest: number): string | null {
  if (typeof said !== 'string') return null;
  const q = said.trim();
  return q.length > 0 && q.length <= longest && plain(searched).includes(plain(q)) ? q : null;
}

type RangePassage = SourcedPassage & { low: number; high: number };

// a passage counts only where it stands in the searched text and its page was cited; code parses and compares the ranges, and an official page wins a clash
export function savingQuoteFrom(content: string, searched: string, sources: readonly SourceLink[]): QuotedSaving | null {
  let raw: unknown;
  try {
    raw = (JSON.parse(content) as { ranges?: unknown })?.ranges;
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const cited = new Set(sources.map((s) => s.url));
  const passages: RangePassage[] = [];
  for (const entry of raw.slice(0, 4)) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const passage = quoteIn(e.said, searched, 400);
    const url = typeof e.url === 'string' && cited.has(e.url) ? e.url : null;
    const range = passage ? percentRangeIn(passage) : null;
    if (!passage || !url || !range || passages.some((p) => p.url === url && plain(p.passage) === plain(passage))) continue;
    const dated = quoteIn(e.dated, searched, 80);
    passages.push({ passage, url, ...range, figures: [`${range.low}%`, `${range.high}%`], ...(dated ? { dated } : {}) });
  }
  const done = settle(passages, isOfficialPage, null);
  const used = leading(done.kept, isOfficialPage);
  return used ? { low: used.low, high: used.high, notes: done.notes } : null;
}
