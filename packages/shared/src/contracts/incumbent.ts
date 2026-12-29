import type { SourcedPassage } from './contradictions';
import type { Incumbent, JobFacts, Priority } from './job-facts';
import { installsSaid } from './job-facts';
import type { SourceLink } from './research';

// the buying criteria of the selling guide's section 9.1, in its order
export const BUYING_CRITERIA = [
  'technical fit',
  'installed base',
  'integration',
  'commissioning and maintenance',
  'lifecycle',
  'availability and support',
  'total installed cost',
  'switching risk',
] as const;
export type BuyingCriterion = (typeof BUYING_CRITERIA)[number];

export const CRITERION_WORDS: Readonly<Record<BuyingCriterion, string>> = {
  'technical fit': 'architecture and technical fit',
  'installed base': 'engineering familiarity and installed base',
  integration: 'ease of integration',
  'commissioning and maintenance': 'commissioning and maintenance',
  lifecycle: 'scalability and lifecycle',
  'availability and support': 'availability and support',
  'total installed cost': 'total installed cost',
  'switching risk': 'operational risk and switching cost',
};

// section 9.3 gives labor, downtime and lifecycle cost; the other four are a first mapping for the guide's author to correct
export const PRIORITY_ANGLES: Readonly<Record<Priority, { criteria: BuyingCriterion[]; angle: string; provisional?: true }>> = {
  labor: {
    criteria: ['integration', 'commissioning and maintenance'],
    angle: 'position installation simplicity, the labor the change saves',
  },
  uptime: {
    criteria: ['switching risk', 'commissioning and maintenance'],
    angle: 'position migration risk and commissioning, how the change happens without stopping them',
  },
  energy: {
    criteria: ['total installed cost', 'lifecycle'],
    angle: 'build the total cost case, what the installed system costs over its life',
  },
  maintainability: {
    criteria: ['commissioning and maintenance', 'availability and support'],
    angle: 'position upkeep, who supports it and how easy it is to keep running',
    provisional: true,
  },
  throughput: { criteria: ['lifecycle', 'technical fit'], angle: 'position how the system scales with their output', provisional: true },
  safety: {
    criteria: ['technical fit'],
    angle: "position the technical fit, the ratings and listings the application needs, from the maker's own documents",
    provisional: true,
  },
  compliance: {
    criteria: ['technical fit'],
    angle: "position the technical fit, the ratings and listings the application needs, from the maker's own documents",
    provisional: true,
  },
};

export const NO_PRIORITY_ANGLE = "don't try to beat them on every point: find the reason the customer would change, then compare on that";

export type ComparedSide = 'incumbent' | 'proposing';

// one point the search made about one maker, every part of it a passage code found in the searched text
export interface ComparisonPoint extends SourcedPassage {
  criterion: BuyingCriterion;
  side: ComparedSide;
  // a fact about the maker that is neither a strength nor an edge, such as a business sold or a line discontinued, never advice or a remark on the sources
  kind?: 'note';
}

export interface IncumbentFindings {
  incumbent: string;
  proposing: string | null;
  points: ComparisonPoint[];
  // what code said about sources that disagreed or pages set aside as older
  notes: string[];
  sources: SourceLink[];
  read: string;
  // the comparison it was looked up for, so a maker or job the rep has changed since is looked up again
  forJob: string;
}

// a maker the rep named is compared; a distributor is only noted
export function incumbentApplies(job: JobFacts | null | undefined): job is JobFacts & { incumbent: Incumbent & { kind: 'maker' } } {
  return job?.incumbent?.kind === 'maker';
}

function forWhat(job: JobFacts): string {
  const what = installsSaid(job.installs ?? []);
  return what ? ` for ${what}` : '';
}

export function incumbentJob(job: JobFacts & { incumbent: Incumbent }): string {
  return [job.incumbent.name, job.proposing ?? '', forWhat(job).trim()].join('|').toLowerCase();
}

export function incumbentSearchQuestion(job: JobFacts & { incumbent: Incumbent }): string {
  const them = job.incumbent.name;
  const against = job.proposing ?? 'the other makers commonly used';
  const criteria = BUYING_CRITERIA.map((c) => CRITERION_WORDS[c]);
  return [
    `How does ${them} compare with ${against}${forWhat(job)} on ${criteria.slice(0, -1).join(', ')} and ${criteria.at(-1)}?`,
    `Say where ${them} is genuinely strong${job.proposing ? ` and where ${job.proposing} is the better fit` : ''}.`,
    "Use the makers' own product pages and documents first, then independent sources, and give the date of each document where it shows one, saying nothing of a document that shows none.",
    "State what the makers and the documents say, with no advice on what to check or confirm and no judgement of your own on how far a document's result goes.",
  ].join(' ');
}

export function incumbentQuoteBrief(incumbent: string, proposing: string | null): string {
  return [
    'Below is the text of a web search comparing makers, and the pages it cited.',
    `List where ${incumbent} is strong${proposing ? ` and where ${proposing} is the better fit` : ''} against the buying criteria, and any fact about ${proposing ? 'either maker' : incumbent} a rep should know before the visit, at most eight points. For each, copy these character for character from the text:`,
    '"passage": the shortest passage making the point; "dated": the passage giving the date of the document it came from, or null when the text gives none.',
    `Also give "criterion": one of ${BUYING_CRITERIA.map((c) => `"${c}"`).join(', ')}; "side": "incumbent" for a point about ${incumbent}${proposing ? `, "proposing" for a point about ${proposing}` : ''}; "kind": "strength" when the passage says where that maker is strong or the better fit, or "note" for a fact about that maker's business or products that is neither, such as a business sold, a line discontinued or a change of owner; "url": the page it came from, exactly as listed under Pages.`,
    "A note is never advice on what to check, confirm or verify, never a remark about the sources, the search or a document's date, and never the search's own judgement of a fact, such as whether it holds in general: leave those out, and where one sentence holds a fact with advice or a judgement, copy only the fact.",
    'One point is about one maker, and each fact is one point: where two passages say the same thing, give only the shorter. Leave out points about any other maker, slogans with nothing checkable in them, and anything not in the text. Never work a figure out.',
    'Return ONLY strict JSON: {"points": [{"passage": string, "dated": string or null, "criterion": string, "side": string, "kind": string, "url": string}]}, or {"points": []} when the text gives none.',
  ].join('\n');
}

const plain = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();

function quoteIn(said: unknown, searched: string, longest: number): string | null {
  if (typeof said !== 'string') return null;
  const q = said.trim();
  return q.length > 0 && q.length <= longest && plain(searched).includes(plain(q)) ? q : null;
}

// a word of the maker's name of three letters or more, so "Rockwell" counts for Rockwell Automation
function namesMaker(passage: string, maker: string): boolean {
  const words = maker.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
  const text = passage.toLowerCase();
  return words.some((w) => new RegExp(`\\b${w}\\b`).test(text));
}

// a note has to say something about its maker by name, and a passage speaking of sources or the search is about the evidence, not the maker
function noteHolds(passage: string, maker: string | null): boolean {
  return !!maker && namesMaker(passage, maker) && !/\b(?:sources?|search(?:es|ed)?|cited)\b/i.test(passage);
}

// the points the model listed, each kept only where its passage stands in the searched text, its page was cited and its side was asked about
export function comparisonPointsFrom(
  content: string,
  searched: string,
  sources: readonly SourceLink[],
  proposing: string | null,
  incumbent: string,
): ComparisonPoint[] | null {
  let raw: unknown;
  try {
    raw = (JSON.parse(content) as { points?: unknown })?.points;
  } catch {
    return null;
  }
  if (!Array.isArray(raw)) return null;
  const cited = new Set(sources.map((s) => s.url));
  const out: ComparisonPoint[] = [];
  for (const entry of raw.slice(0, 8)) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const passage = quoteIn(e.passage, searched, 300);
    const criterion = BUYING_CRITERIA.find((c) => c === e.criterion);
    const side: ComparedSide | null = e.side === 'incumbent' ? 'incumbent' : e.side === 'proposing' && proposing ? 'proposing' : null;
    const url = typeof e.url === 'string' && cited.has(e.url) ? e.url : null;
    // a passage inside another on the same side says the same thing again, so only the first of the two is kept
    const again = (p: ComparisonPoint, q: string) =>
      p.side === side && (plain(p.passage).includes(plain(q)) || plain(q).includes(plain(p.passage)));
    if (!passage || !criterion || !side || !url || out.some((p) => plain(p.passage) === plain(passage) || again(p, passage))) continue;
    if (e.kind === 'note' && !noteHolds(passage, side === 'incumbent' ? incumbent : proposing)) continue;
    // a passage naming both makers is a judgement between them, which can't stand as one maker's fact
    if (proposing && namesMaker(passage, incumbent) && namesMaker(passage, proposing)) continue;
    const dated = quoteIn(e.dated, searched, 80);
    out.push({ passage, criterion, side, url, ...(dated ? { dated } : {}), ...(e.kind === 'note' ? { kind: 'note' as const } : {}) });
  }
  return out;
}
