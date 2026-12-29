import type { ConversationState } from './conversation-state';

// what the rep has said about the customer's job, read by the conversation note's model call and kept only where code can check it

export const PROJECT_TYPES = ['new construction', 'retrofit', 'expansion', 'maintenance', 'replacement', 'modernization'] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export const VERTICALS = [
  'data center',
  'food and beverage',
  'healthcare',
  'commercial office',
  'warehouse',
  'education',
  'automotive',
  'retail',
] as const;
export type Vertical = (typeof VERTICALS)[number];

export const ENVIRONMENTS = ['washdown', 'hazardous', 'outdoor', 'high temperature', 'cleanroom', 'production floor'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export const PRIORITIES = ['uptime', 'labor', 'energy', 'safety', 'compliance', 'throughput', 'maintainability'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const FIGURE_KINDS = ['project cost', 'annual energy spend'] as const;
export type FigureKind = (typeof FIGURE_KINDS)[number];

export const SIZE_UNITS = ['sq ft', 'fixtures', 'zones'] as const;
export type SizeUnit = (typeof SIZE_UNITS)[number];

// what the job puts in, the part an energy saving is estimated for
export const INSTALLS = [
  'led lighting',
  'lighting controls',
  'motors and drives',
  'hvac',
  'compressed air',
  'building automation',
] as const;
export type Install = (typeof INSTALLS)[number];

// how the rep asked for the expected saving to be estimated when they haven't given one
export const SAVING_SOURCES = ['own estimate', 'web'] as const;
export type SavingSource = (typeof SAVING_SOURCES)[number];

// whether the rep wants utility incentives and tax programs looked up for the job's ZIP
export const INCENTIVE_LOOKUPS = ['yes', 'no'] as const;
export type IncentiveLookup = (typeof INCENTIVE_LOOKUPS)[number];

// a maker is compared on the buying criteria, and a distributor the customer buys from is only noted
export const INCUMBENT_KINDS = ['maker', 'distributor'] as const;
export type IncumbentKind = (typeof INCUMBENT_KINDS)[number];

// what the customer already uses or buys from, named in the rep's own words
export interface Incumbent {
  name: string;
  kind: IncumbentKind;
}

export interface RepFigure {
  kind: FigureKind;
  amount: number;
  // the rep's own words the amount was parsed from, shown beside it so the rep sees what was taken
  said: string;
}

export interface JobSize {
  amount: number;
  unit: SizeUnit;
  said: string;
}

// the share the rep expects the job to cut the energy spend by, parsed from their own words
export interface JobSaving {
  percent: number;
  said: string;
}

export interface JobFacts {
  projectType?: ProjectType;
  vertical?: Vertical;
  environments?: Environment[];
  priorities?: Priority[];
  installs?: Install[];
  size?: JobSize;
  zip?: string;
  figures?: RepFigure[];
  saving?: JobSaving;
  savingSource?: SavingSource;
  incentiveLookup?: IncentiveLookup;
  incumbent?: Incumbent;
  // the maker the rep wants to sell in the incumbent's place
  proposing?: string;
  // the turn the reading was last taken on
  turn: number;
}

const quoted = (list: readonly string[]): string => list.map((v) => `"${v}"`).join(', ');

// added to the note's brief, so the job comes back from the call that writes the note and costs no call of its own
export const JOB_READING_LINES: readonly string[] = [
  'Also return "job": what the rep has said about the job or project at the account the latest turns are about. Start from "Job so far" when it is given, keep what still holds and change what the rep corrected.',
  `Use only these values, spelled exactly as here, and leave a field out when the rep has not said it: "projectType", one of ${quoted(PROJECT_TYPES)}; "vertical", one of ${quoted(VERTICALS)}; "environments", any of ${quoted(ENVIRONMENTS)}; "priorities", any of ${quoted(PRIORITIES)}; "installs", any of ${quoted(INSTALLS)}, for what the rep says the job puts in, never a product Nudge suggested.`,
  `"size" is { "said": the rep's words for it, "unit": one of ${quoted(SIZE_UNITS)} }. "zip" is a five-digit ZIP code the rep gave for the job. "figures" is a list of { "kind": one of ${quoted(FIGURE_KINDS)}, "said": the rep's words holding the one amount }. "saving" is { "said": the rep's words holding the one percentage the job is expected to cut energy use or its cost by }, also when the rep puts it forward as a question to work from, and never a percentage about sales, margin or anything else.`,
  'Copy every "said" character for character from a Rep line, as short as still holds the number. Never take one from a Nudge line, never work one out, and leave out an amount whose kind is unclear.',
  `"savingSource" is how the rep wants the expected saving estimated when they haven't given one: "own estimate" for Nudge's own estimate from what it knows, or "web" for a search of published figures online. Give it only when the rep has said which, as when answering Nudge's question about it, and keep the one in "Job so far" until they ask for the other.`,
  `"incentiveLookup" is whether the rep wants Nudge to look up utility incentives and tax programs for the job's ZIP code: "yes" or "no". Give it only when the rep has said, as when answering Nudge's offer to look them up, and keep the one in "Job so far" until they say otherwise.`,
  `"incumbent" is { "name": the maker, brand or distributor the rep says the customer already uses, buys from or is standardized on, "kind": one of ${quoted(INCUMBENT_KINDS)} }, "maker" for a manufacturer or brand and "distributor" for a company that resells others' products. "proposing" is the name of the maker the rep says they want to sell in its place, and never "us", "we" or the rep's own company. A maker the rep asks how to position against, compete with or win business from at one of their accounts is the incumbent too, as in "how do I position us against Eaton at Adkins?"; a comparison of makers in general is not. Copy both names character for character from a Rep line, and never take one Nudge named.`,
  'A thing the rep ruled out, asked about in general or compared with another is not the job. A what-if the rep puts about the job in play still describes it, as in "if I was looking at a 20,000 square foot commercial office, how much would I spend on lighting control?". If the rep has said nothing about a job, return "job": null.',
];

const normal = (s: string): string =>
  String(s ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

function oneOf<T extends string>(raw: unknown, list: readonly T[]): T | undefined {
  if (typeof raw !== 'string') return undefined;
  const v = normal(raw);
  return list.find((item) => item === v);
}

function someOf<T extends string>(raw: unknown, list: readonly T[]): T[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: T[] = [];
  for (const entry of raw) {
    const v = oneOf(entry, list);
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

// a quote the model gives back counts only when it stands in what the rep actually said, which is what keeps an invented figure out
function inRepWords(said: unknown, repWords: readonly string[]): string | null {
  if (typeof said !== 'string') return null;
  const q = normal(said);
  if (q.length === 0 || q.length > 120) return null;
  return repWords.some((w) => normal(w).includes(q)) ? said.trim() : null;
}

const AMOUNT = String.raw`\$\s?(\d[\d,]*(?:\.\d+)?)\s*(k|m|thousand|million|grand)?\b|(\d[\d,]*(?:\.\d+)?)\s*(k|m|thousand|million|grand)?\s*(?:dollars|bucks)\b|\b(\d[\d,]*(?:\.\d+)?)\s*(k|grand|thousand)\b`;

function amountOf(digits: string, scale: string | undefined): number | null {
  const n = Number(digits.replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  const s = (scale ?? '').toLowerCase();
  if (s === 'k' || s === 'thousand' || s === 'grand') return Math.round(n * 1000);
  if (s === 'm' || s === 'million') return Math.round(n * 1_000_000);
  return n;
}

// the one amount in the rep's words, parsed here and never taken from the model
export function amountIn(said: string): number | null {
  const found = [...String(said ?? '').matchAll(new RegExp(AMOUNT, 'gi'))];
  if (found.length !== 1) return null;
  const m = found[0];
  return amountOf(m[1] ?? m[3] ?? m[5], m[2] ?? m[4] ?? m[6]);
}

const SIZE_SAID =
  /(\d[\d,]*(?:\.\d+)?)\s*(k)?[\s-]*(?:square[- ]?f(?:oo|ee)t|sq\.? ?f(?:ee)?t|fixtures?|luminaires?|troffers?|high ?bays?|zones?)\b/gi;

// each money amount, percentage and size the rep said, so a reading that placed none of one can be taken once more
export function unplacedInWords(words: string, facts: JobFacts | null | undefined): number {
  const placed = new Set((facts?.figures ?? []).map((f) => f.amount));
  const amounts = [...String(words ?? '').matchAll(new RegExp(AMOUNT, 'gi'))]
    .map((m) => amountOf(m[1] ?? m[3] ?? m[5], m[2] ?? m[4] ?? m[6]))
    .filter((a): a is number => a !== null && !placed.has(a));
  const percents = [...String(words ?? '').matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent\b|per cent\b)/gi)]
    .map((m) => Number(m[1]))
    .filter((p) => p > 0 && p < 100 && p !== facts?.saving?.percent);
  const sizes = [...String(words ?? '').matchAll(SIZE_SAID)]
    .map((m) => amountOf(m[1], m[2]))
    .filter((n) => n !== null && n !== facts?.size?.amount);
  return amounts.length + percents.length + sizes.length;
}

function countIn(said: string): number | null {
  const found = [...String(said ?? '').matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k)?\b/gi)];
  if (found.length !== 1) return null;
  return amountOf(found[0][1], found[0][2]);
}

function figuresFrom(raw: unknown, repWords: readonly string[]): RepFigure[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: RepFigure[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as { kind?: unknown; said?: unknown };
    const kind = oneOf(e.kind, FIGURE_KINDS);
    const said = inRepWords(e.said, repWords);
    const amount = said ? amountIn(said) : null;
    if (!kind || !said || amount === null || out.some((f) => f.kind === kind)) continue;
    out.push({ kind, amount, said });
  }
  return out;
}

const UNIT_SAID: Record<SizeUnit, RegExp> = {
  'sq ft': /sq\.? ?f(?:ee)?t|square[- ]?f(?:oo|ee)t|\bsf\b|ft2/,
  fixtures: /\b(?:fixtures?|lights?|luminaires?|fittings?|troffers?|high ?bays?|lamps?)\b/,
  zones: /\bzones?\b/,
};

// the rep named the unit in or just after the quoted words, so a bare "45k" that is the job's cost is never read as its size
function unitSaid(said: string, unit: SizeUnit, repWords: readonly string[]): boolean {
  const q = normal(said);
  return repWords.some((w) => {
    const words = normal(w);
    for (let at = words.indexOf(q); at >= 0; at = words.indexOf(q, at + 1)) {
      if (UNIT_SAID[unit].test(words.slice(at, at + q.length + 24))) return true;
    }
    return false;
  });
}

function sizeFrom(raw: unknown, repWords: readonly string[]): JobSize | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as { said?: unknown; unit?: unknown };
  const unit = oneOf(r.unit, SIZE_UNITS);
  const said = inRepWords(r.said, repWords);
  const amount = said ? countIn(said) : null;
  return unit && said && amount !== null && unitSaid(said, unit, repWords) ? { amount, unit, said } : undefined;
}

// the one percentage in the rep's words, parsed here and never taken from the model
export function percentIn(said: string): number | null {
  const found = [...String(said ?? '').matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent\b|per cent\b)/gi)];
  if (found.length !== 1) return null;
  const n = Number(found[0][1]);
  return Number.isFinite(n) && n > 0 && n < 100 ? n : null;
}

function savingFrom(raw: unknown, repWords: readonly string[]): JobSaving | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const said = inRepWords((raw as { said?: unknown }).said, repWords);
  const percent = said ? percentIn(said) : null;
  return said && percent !== null ? { percent, said } : undefined;
}

// a word standing for the rep or the customer, which the reading can return as a maker from "position us against Eaton"
const NOT_A_NAME = new Set(['us', 'we', 'our', 'ours', 'ourselves', 'me', 'my', 'them', 'they', 'their', 'it']);

// a name counts only when it stands in what the rep said, so a maker the model or Nudge brought up is never taken as the customer's
function nameIn(raw: unknown, repWords: readonly string[]): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const name = raw.trim();
  if (name.length < 2 || name.length > 60 || NOT_A_NAME.has(normal(name))) return undefined;
  const q = normal(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // whole words, so a short name such as GE never stands in "get"
  const whole = new RegExp(`(?:^|[^a-z0-9])${q}(?:$|[^a-z0-9])`);
  return repWords.some((w) => whole.test(normal(w))) ? name : undefined;
}

function incumbentFrom(raw: unknown, repWords: readonly string[]): Incumbent | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as { name?: unknown; kind?: unknown };
  const kind = oneOf(r.kind, INCUMBENT_KINDS);
  const name = nameIn(r.name, repWords);
  return kind && name ? { name, kind } : undefined;
}

function zipFrom(raw: unknown, repWords: readonly string[]): string | undefined {
  const zip = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
  if (!/^\d{5}$/.test(zip)) return undefined;
  return repWords.some((w) => new RegExp(`\\b${zip}\\b`).test(w)) ? zip : undefined;
}

// the job as the model read it, every value checked against the fixed lists and every quote against the rep's own words
export function jobFromReading(raw: unknown, repWords: readonly string[], turn: number): JobFacts | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const facts: JobFacts = { turn };
  const projectType = oneOf(r.projectType, PROJECT_TYPES);
  if (projectType) facts.projectType = projectType;
  const vertical = oneOf(r.vertical, VERTICALS);
  if (vertical) facts.vertical = vertical;
  const environments = someOf(r.environments, ENVIRONMENTS);
  if (environments) facts.environments = environments;
  const priorities = someOf(r.priorities, PRIORITIES);
  if (priorities) facts.priorities = priorities;
  const installs = someOf(r.installs, INSTALLS);
  if (installs) facts.installs = installs;
  const savingSource = oneOf(r.savingSource, SAVING_SOURCES);
  if (savingSource) facts.savingSource = savingSource;
  const incentiveLookup = oneOf(r.incentiveLookup, INCENTIVE_LOOKUPS);
  if (incentiveLookup) facts.incentiveLookup = incentiveLookup;
  const size = sizeFrom(r.size, repWords);
  if (size) facts.size = size;
  const zip = zipFrom(r.zip, repWords);
  if (zip) facts.zip = zip;
  const figures = figuresFrom(r.figures, repWords);
  if (figures && figures.length > 0) facts.figures = figures;
  const saving = savingFrom(r.saving, repWords);
  if (saving) facts.saving = saving;
  const incumbent = incumbentFrom(r.incumbent, repWords);
  if (incumbent) facts.incumbent = incumbent;
  const proposing = nameIn(r.proposing, repWords);
  if (proposing && normal(proposing) !== normal(incumbent?.name ?? '')) facts.proposing = proposing;
  return Object.keys(facts).length > 1 ? facts : null;
}

// the reading is the whole job rewritten from the job so far, so a field it gives replaces the held one, and a field it leaves out is kept
export function withJobFacts(held: JobFacts | null | undefined, next: JobFacts): JobFacts {
  if (!held) return next;
  const merged: JobFacts = { ...held, turn: next.turn };
  if (next.projectType) merged.projectType = next.projectType;
  if (next.vertical) merged.vertical = next.vertical;
  if (next.environments) merged.environments = next.environments;
  if (next.priorities) merged.priorities = next.priorities;
  if (next.installs) merged.installs = next.installs;
  if (next.size) merged.size = next.size;
  if (next.zip) merged.zip = next.zip;
  if (next.saving) merged.saving = next.saving;
  if (next.savingSource) merged.savingSource = next.savingSource;
  if (next.incentiveLookup) merged.incentiveLookup = next.incentiveLookup;
  if (next.incumbent) merged.incumbent = next.incumbent;
  if (next.proposing) merged.proposing = next.proposing;
  // an amount quoted on a turn before the latest few is no longer in the words checked, so one only drops when another of its kind replaces it
  if (next.figures)
    merged.figures = [...(held.figures ?? []).filter((f) => !next.figures!.some((n) => n.kind === f.kind)), ...next.figures];
  if (merged.environments?.length === 0) delete merged.environments;
  if (merged.priorities?.length === 0) delete merged.priorities;
  if (merged.installs?.length === 0) delete merged.installs;
  if (merged.figures?.length === 0) delete merged.figures;
  return merged;
}

// held per account, under the cust_id as text, or under this key when no account is in play
export const NO_ACCOUNT_KEY = 'none';

export function jobKey(custId: number | null | undefined): string {
  return typeof custId === 'number' ? String(custId) : NO_ACCOUNT_KEY;
}

// an account's own facts over what was said before any account was named, which reads as being about the next one
export function jobFor(state: Pick<ConversationState, 'jobFacts'>, custId: number | null): JobFacts | null {
  const held = state.jobFacts ?? {};
  const loose = held[NO_ACCOUNT_KEY] ?? null;
  const own = custId === null ? null : (held[jobKey(custId)] ?? null);
  if (!own) return loose;
  return loose ? withJobFacts(loose, own) : own;
}

const VERTICAL_WORDS: Record<Vertical, string> = {
  'data center': 'a data center',
  'food and beverage': 'food and beverage',
  healthcare: 'healthcare',
  'commercial office': 'a commercial office',
  warehouse: 'a warehouse',
  education: 'education',
  automotive: 'automotive',
  retail: 'retail',
};

const PROJECT_WORDS_SAID: Record<ProjectType, string> = {
  'new construction': 'new construction',
  retrofit: 'a retrofit',
  expansion: 'an expansion',
  maintenance: 'maintenance work',
  replacement: 'a replacement',
  modernization: 'a modernization',
};

const SIZE_WORDS: Record<SizeUnit, string> = { 'sq ft': 'square feet', fixtures: 'fixtures', zones: 'control zones' };

const FIGURE_WORDS: Record<FigureKind, string> = { 'project cost': 'a project cost of', 'annual energy spend': 'energy spend of' };

export const INSTALL_WORDS: Record<Install, string> = {
  'led lighting': 'LED lighting',
  'lighting controls': 'lighting controls',
  'motors and drives': 'motors and drives',
  hvac: 'HVAC',
  'compressed air': 'compressed air',
  'building automation': 'building automation',
};

export function installsSaid(installs: readonly Install[]): string {
  const words = installs.map((i) => INSTALL_WORDS[i]);
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : (words[0] ?? '');
}

// the job the rep named and the maker they want to sell, which a brief and a recommendation lead with ahead of any pick from the figures (D-282)
export function namedJobLead(facts: JobFacts | null | undefined): string | null {
  if (!facts?.installs?.length) return null;
  return `the ${installsSaid(facts.installs)} job you've described${facts.proposing ? `, putting ${facts.proposing} forward` : ''}`;
}

function plainAmount(n: number): string {
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

// the line a brief shows under "what I know about the job", every part of it something the rep said
export function describeJob(facts: JobFacts | null | undefined): string | null {
  if (!facts) return null;
  const parts: string[] = [];
  const where = facts.vertical ? VERTICAL_WORDS[facts.vertical] : null;
  if (facts.projectType && where) parts.push(`${PROJECT_WORDS_SAID[facts.projectType]} in ${where}`);
  else if (facts.projectType) parts.push(PROJECT_WORDS_SAID[facts.projectType]);
  else if (where) parts.push(where);
  if (facts.installs?.length) parts.push(installsSaid(facts.installs));
  if (facts.size) parts.push(`${facts.size.amount.toLocaleString('en-US')} ${SIZE_WORDS[facts.size.unit]}`);
  if (facts.environments?.length) parts.push(facts.environments.join(' and '));
  if (facts.priorities?.length) parts.push(`${facts.priorities.join(' and ')} first`);
  for (const f of facts.figures ?? [])
    parts.push(`${FIGURE_WORDS[f.kind]} ${plainAmount(f.amount)}${f.kind === 'annual energy spend' ? ' a year' : ''}`);
  if (facts.saving) parts.push(`an expected saving of ${facts.saving.percent}%`);
  if (facts.incumbent)
    parts.push(facts.incumbent.kind === 'maker' ? `on ${facts.incumbent.name} today` : `buying from ${facts.incumbent.name}`);
  if (facts.proposing) parts.push(`${facts.proposing} proposed`);
  if (facts.zip) parts.push(`ZIP ${facts.zip}`);
  return parts.length > 0 ? parts.join(', ') : null;
}
