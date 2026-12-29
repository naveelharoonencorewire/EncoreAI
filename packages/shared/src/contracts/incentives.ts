import { isOfficialPage } from './contradictions';
import type { IncentiveLookup, JobFacts } from './job-facts';
import type { SourceLink } from './research';
import { savingJob } from './saving-range';

export const INCENTIVE_KINDS = ['utility', 'state', 'tax'] as const;
export type IncentiveKind = (typeof INCENTIVE_KINDS)[number];

// a fixed amount a program publishes, parsed by code from the passage that gives it
export interface IncentiveAmount {
  dollars: number;
  per: 'project' | 'fixture';
  said: string;
}

// a program found for the job's ZIP, every part of it a passage code found in the searched text
export interface IncentiveProgram {
  name: string;
  kind: IncentiveKind;
  url: string;
  qualifies: string;
  preApproval?: string;
  amount?: IncentiveAmount;
  // who runs it and the date of its page, as the text gives them, so a clash between two pages can be settled
  runs?: string;
  dated?: string;
}

export interface IncentiveFindings {
  programs: IncentiveProgram[];
  sources: SourceLink[];
  read: string;
  zip: string;
  // what code said about pages that gave different amounts or were set aside as older
  notes?: string[];
  // the job it was looked up for, so a job or ZIP the rep has changed since is looked up again
  forJob: string;
}

export function incentiveQuestion(zip: string): string {
  return `Do you want me to look up utility incentives and tax programs for ZIP ${zip}? The search can take up to a minute.`;
}

export const INCENTIVE_OPTIONS = ['Yes', 'No'] as const;

// the button's own label, or the same word typed, and never a reading of anything else the rep wrote
export function incentiveLookupOption(text: string): IncentiveLookup | null {
  const said = String(text ?? '')
    .trim()
    .replace(/[.!]+$/, '')
    .toLowerCase();
  return said === 'yes' ? 'yes' : said === 'no' ? 'no' : null;
}

// a lookup is offered once the job's ZIP and what it installs are known
export function incentivesApply(job: JobFacts | null | undefined): job is JobFacts & { zip: string } {
  return Boolean(job?.zip && (job.installs?.length ?? 0) > 0);
}

export function incentiveJob(job: JobFacts & { zip: string }): string {
  return `${savingJob(job)}, at a site in ZIP code ${job.zip}`;
}

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const;

function dayWords(now: Date): string {
  const month = MONTHS[now.getUTCMonth()];
  return `${month[0].toUpperCase()}${month.slice(1)} ${now.getUTCDate()}, ${now.getUTCFullYear()}`;
}

export function incentiveSearchQuestion(job: JobFacts & { zip: string }, now: Date): string {
  return [
    `What utility rebates and incentive programs, and federal or state tax provisions, are open to a project starting now for ${incentiveJob(job)}? Today is ${dayWords(now)}.`,
    'Leave out any program or provision that has ended or no longer takes new projects.',
    "Look for the serving utility's own program pages and official government pages.",
    'For each program give its name, who runs it, what qualifies, whether pre-approval is needed before buying or installing, and any fixed dollar amount it pays, as its page states them.',
  ].join(' ');
}

// asked beside the general search, which on its own can come back with only the federal deductions and none of the utility's programs
export function incentiveUtilityQuestion(job: JobFacts & { zip: string }, now: Date): string {
  return [
    `Which rebate and incentive programs does the electric utility serving this site run that are open to a project starting now for ${incentiveJob(job)}? Today is ${dayWords(now)}.`,
    'Leave out any program that has ended or no longer takes new projects.',
    "Look only at that utility's own program pages.",
    'For each program give its name, what qualifies, whether pre-approval is needed before buying or installing, and any fixed dollar amount it pays, as its page states them.',
  ].join(' ');
}

export const INCENTIVE_QUOTE_BRIEF = [
  'Below is the text of a web search about utility incentive programs and tax provisions for a project, and the pages it cited.',
  'List each program or tax provision the text names for that kind of project, at most five; when two pages give the same program, list it once for each page. For each, copy these character for character from the text:',
  '"name": its name as the text gives it; "qualifies": the shortest passage saying what qualifies or what it pays for; "preApproval": the passage saying whether pre-approval is needed, or null when the text does not say; "amount": the passage giving the one fixed dollar amount it pays, such as per fixture or per project, or null when the text gives none or gives only a percentage, a cap or a range; "runs": who runs it, or null; "dated": the passage giving the date of its page, or null when the text gives none.',
  'Also give "kind": "utility" for a utility program, "state" for a state or local program, or "tax" for a federal or state tax provision; and "url": the page it came from, exactly as listed under Pages.',
  'Never copy a passage that is not in the text, and never work a figure out.',
  'Return ONLY strict JSON: {"programs": [{"name": string, "kind": string, "url": string, "qualifies": string, "preApproval": string or null, "amount": string or null, "runs": string or null, "dated": string or null}]}, or {"programs": []} when the text names none.',
].join('\n');

const plain = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

function quoteIn(said: unknown, searched: string, longest: number): string | null {
  if (typeof said !== 'string') return null;
  const q = said.trim();
  return q.length > 0 && q.length <= longest && plain(searched).includes(plain(q)) ? q : null;
}

const CAPPED = /\bup to\b|\bmax(?:imum)?\b|\bcap(?:ped)?\b|%|\bpercent\b|\bper cent\b|\bbetween\b/i;
const DOLLARS = /\$\s?(\d[\d,]*(?:\.\d+)?)/g;
const PER_FIXTURE = /\$\s?\d[\d,]*(?:\.\d+)?\s*(?:per|\/|for each|a|each)\s*(?:fixture|luminaire)s?\b/i;
const PER_ANYTHING = /\bper\b|\/|\beach\b|\bfor every\b/i;

// one dollar amount, flat or per fixture, parsed here and never taken from the model; a cap, a share or a rate per kilowatt is not fixed
export function fixedAmountIn(said: string): Omit<IncentiveAmount, 'said'> | null {
  const text = String(said ?? '');
  if (CAPPED.test(text)) return null;
  const found = [...text.matchAll(DOLLARS)];
  if (found.length !== 1) return null;
  const dollars = Number(found[0][1].replace(/,/g, ''));
  if (!Number.isFinite(dollars) || dollars <= 0) return null;
  if (PER_FIXTURE.test(text)) return { dollars, per: 'fixture' };
  return PER_ANYTHING.test(text) ? null : { dollars, per: 'project' };
}

const MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`;
const DEADLINE = new RegExp(
  String.raw`\b(?:on or before|no later than|not later than|before|by|until|through|thru|ends?|ended|expires?|expired|closes?|closed|deadline(?: of| is)?)\s*:?\s+(?:on\s+)?(?:the\s+)?` +
    String.raw`(?:${MONTH}\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})|(\d{1,2})(?:st|nd|rd|th)?\s+${MONTH},?\s+(\d{4})|(\d{1,2})\/(\d{1,2})\/(\d{4})|(\d{4})-(\d{2})-(\d{2}))`,
  'gi',
);

function monthIndex(word: string): number {
  return MONTHS.findIndex((m) => m.startsWith(word.toLowerCase().replace(/\.$/, '').slice(0, 3)));
}

// a deadline worded in the passage ("on or before June 30, 2026", "expires 12/31/2025") that fell before today, so the program no longer takes this job
export function deadlinePassed(passage: string, now: Date): boolean {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (const m of String(passage ?? '').matchAll(DEADLINE)) {
    const [year, month, day]: [number, number, number] = m[1]
      ? [Number(m[3]), monthIndex(m[1]), Number(m[2])]
      : m[5]
        ? [Number(m[6]), monthIndex(m[5]), Number(m[4])]
        : m[9]
          ? [Number(m[9]), Number(m[7]) - 1, Number(m[8])]
          : [Number(m[10]), Number(m[11]) - 1, Number(m[12])];
    if (month >= 0 && month < 12 && day >= 1 && day <= 31 && Date.UTC(year, month, day) < today) return true;
  }
  return false;
}

// a program is dropped when any passage kept from its page gives a deadline already past
export function programClosed(program: IncentiveProgram, now: Date): boolean {
  return [program.qualifies, program.preApproval, program.amount?.said].some((p) => p !== undefined && deadlinePassed(p, now));
}

// the programs the model listed, each kept only where its name and passages stand in the searched text and its page was one the search cited
export function incentivesFrom(content: string, searched: string, sources: readonly SourceLink[]): IncentiveProgram[] | null {
  let raw: unknown;
  try {
    raw = (JSON.parse(content) as { programs?: unknown })?.programs;
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const cited = new Set(sources.map((s) => s.url));
  const out: IncentiveProgram[] = [];
  for (const entry of raw.slice(0, 8)) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const name = quoteIn(e.name, searched, 120);
    const kind = INCENTIVE_KINDS.find((k) => k === e.kind);
    const url = typeof e.url === 'string' && cited.has(e.url) ? e.url : null;
    const qualifies = quoteIn(e.qualifies, searched, 300);
    if (!name || !kind || !url || !qualifies || out.some((p) => plain(p.name) === plain(name) && p.url === url)) continue;
    // a tax provision is named only from an official page, and never with an amount
    if (kind === 'tax' && !isOfficialPage(url)) continue;
    const program: IncentiveProgram = { name, kind, url, qualifies };
    const preApproval = quoteIn(e.preApproval, searched, 300);
    if (preApproval && /approv/i.test(preApproval)) program.preApproval = preApproval;
    const amountSaid = kind === 'tax' ? null : quoteIn(e.amount, searched, 200);
    const amount = amountSaid ? fixedAmountIn(amountSaid) : null;
    if (amountSaid && amount) program.amount = { ...amount, said: amountSaid };
    const runs = quoteIn(e.runs, searched, 120);
    if (runs) program.runs = runs;
    const dated = quoteIn(e.dated, searched, 80);
    if (dated) program.dated = dated;
    out.push(program);
  }
  return out;
}
