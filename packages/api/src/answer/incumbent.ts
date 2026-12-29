import {
  CRITERION_WORDS,
  dateWords,
  describeJob,
  incumbentApplies,
  incumbentJob,
  incumbentSearchQuestion,
  NO_PRIORITY_ANGLE,
  PRIORITY_ANGLES,
  settle,
  withoutCitationMarkup,
  withoutLongDashes,
  withSources,
  withStraightQuotes,
} from '@nudge/shared';
import type { ComparisonPoint, CustomerRef, GeneratedAnswer, Incumbent, IncumbentFindings, JobFacts, Priority } from '@nudge/shared';
import type { LlmProvider } from '../llm/llm.provider';
import { isPrimary } from '../research/research.provider';
import type { ResearchProvider } from '../research/research.provider';
import { readOn } from './money-case';
import { checkedPoints } from './passage-check';

type Compared = JobFacts & { incumbent: Incumbent & { kind: 'maker' } };

// one point per maker and criterion, with sources that disagree or pages set aside as older said in code
function settled(points: readonly ComparisonPoint[], job: Compared): { points: ComparisonPoint[]; notes: string[] } {
  const groups = new Map<string, ComparisonPoint[]>();
  for (const p of points) {
    const key = `${p.side}|${p.kind ?? 'strength'}|${p.criterion}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const kept: ComparisonPoint[] = [];
  const notes: string[] = [];
  for (const group of groups.values()) {
    const maker = group[0].side === 'incumbent' ? job.incumbent.name : (job.proposing ?? '');
    const done = settle(group, (url) => isPrimary(url, maker));
    kept.push(...done.kept);
    notes.push(...done.notes);
  }
  return { points: kept, notes };
}

// the comparison the search found, or null when the search gave nothing back, and never a point code could not find in the text
export async function incumbentFor(
  job: Compared,
  llm: LlmProvider,
  research: ResearchProvider,
  now: Date = new Date(),
): Promise<IncumbentFindings | null> {
  const found = await research.explain({ question: incumbentSearchQuestion(job) }).catch(() => null);
  if (!found || !llm.comparisonQuote) return null;
  // the passages are shown word for word, so the page's dashes, curly quotes and bold markers go before the model copies from it
  const searched = withStraightQuotes(withoutLongDashes(withoutCitationMarkup(found.text))).replace(/\*\*|__/g, '');
  const quoted =
    found.sources.length === 0
      ? []
      : ((await llm
          .comparisonQuote({ incumbent: job.incumbent.name, proposing: job.proposing ?? null, searched, sources: found.sources })
          .catch(() => null)) ?? []);
  const onPages = await checkedPoints(quoted, job.incumbent.name, job.proposing ?? null, research.readPage);
  const { points, notes } = settled(onPages, job);
  const used = new Set(points.map((p) => p.url));
  return {
    incumbent: job.incumbent.name,
    proposing: job.proposing ?? null,
    points,
    notes,
    sources: found.sources.filter((s) => used.has(s.url)),
    read: now.toISOString(),
    forJob: incumbentJob(job),
  };
}

// a comparison kept from an earlier brief still serves while the makers and the job are the same
export function heldIncumbentFits(held: IncumbentFindings | null | undefined, job: Compared): held is IncumbentFindings {
  return Boolean(held && held.forJob === incumbentJob(job));
}

const SHOWN_PER_SIDE = 3;
const NOTES_SHOWN = 2;

function andList(words: readonly string[]): string {
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : (words[0] ?? '');
}

// the angle from the pain points the rep named, which are the rep's words and never a guess about the account
export function incumbentAngle(priorities: readonly Priority[]): string {
  const named = priorities.filter((p) => PRIORITY_ANGLES[p]);
  if (named.length === 0) return `Angle: ${NO_PRIORITY_ANGLE}`;
  const angles = [...new Set(named.map((p) => PRIORITY_ANGLES[p].angle))];
  return `Angle: you've said ${andList(named)} ${named.length === 1 ? 'matters' : 'matter'} to them, so ${angles.join('; and ')}`;
}

// the points on the criteria the pain points name come first
function ordered(points: readonly ComparisonPoint[], priorities: readonly Priority[]): ComparisonPoint[] {
  const first = new Set(priorities.flatMap((p) => PRIORITY_ANGLES[p]?.criteria ?? []));
  return [...points].sort((a, b) => Number(first.has(b.criterion)) - Number(first.has(a.criterion)));
}

// the pages are listed under the answer, so a line names no publisher, which would read the search's words as the maker's
function dated(p: ComparisonPoint): string {
  const d = dateWords(p.dated);
  return d ? ` (${d})` : '';
}

function pointLine(lead: string, p: ComparisonPoint): string {
  return `${lead}, on ${CRITERION_WORDS[p.criterion]}: "${p.passage}"${dated(p)}`;
}

function noteLine(maker: string, p: ComparisonPoint): string {
  return `Worth knowing about ${maker}: "${p.passage}"${dated(p)}`;
}

// the angle, facts to know first, where the incumbent is strong, where the maker proposed can win, then what code said about the sources
export function incumbentLines(found: IncumbentFindings | null | undefined, job: JobFacts | null | undefined): string[] {
  if (!found) return [];
  const priorities = job?.priorities ?? [];
  const angle = incumbentAngle(priorities);
  if (found.points.length === 0) return [angle, `The web search on ${found.incumbent} found nothing I could check against its pages`];
  const notes = found.points.filter((p) => p.kind === 'note').slice(0, NOTES_SHOWN);
  const strong = ordered(
    found.points.filter((p) => p.side === 'incumbent' && p.kind !== 'note'),
    priorities,
  ).slice(0, SHOWN_PER_SIDE);
  const wins = ordered(
    found.points.filter((p) => p.side === 'proposing' && p.kind !== 'note'),
    priorities,
  ).slice(0, SHOWN_PER_SIDE);
  const read = readOn(found.read);
  const pages = found.sources.length === 1 ? 'the page below' : 'the pages below';
  return [
    angle,
    ...notes.map((p) => noteLine(p.side === 'incumbent' ? found.incumbent : (found.proposing ?? found.incumbent), p)),
    ...strong.map((p) => pointLine(`Where ${found.incumbent} is strong`, p)),
    ...(found.proposing ? wins.map((p) => pointLine(`Where ${found.proposing} can win`, p)) : []),
    ...found.notes,
    `Found by a web search${read ? ` on ${read}` : ''}, from ${pages}. Check the maker's current documents before quoting a figure`,
  ];
}

// a distributor the rep named isn't compared, and the section says so
export function distributorLines(job: JobFacts | null | undefined): string[] {
  if (job?.incumbent?.kind !== 'distributor') return [];
  const them = job.incumbent.name;
  return [`They buy from ${them}, another distributor. I only compare makers, so ask what they buy from ${them} and why`];
}

// said when the search on the incumbent gave nothing back, so the missing section isn't a silent gap
export function noIncumbentLine(maker: string, again = 'Ask for the brief again to search again'): string {
  return `The web search on ${maker} didn't come back in time, so there's no comparison. ${again}`;
}

// said in the short spoken version, which leaves the passages to the screen
export function incumbentSpoken(
  found: IncumbentFindings | null | undefined,
  job: JobFacts | null | undefined,
  missed: string | null = null,
): string | null {
  if (missed) return `The search on ${missed} didn't come back in time.`;
  if (!found) return null;
  const named = (job?.priorities ?? []).filter((p) => PRIORITY_ANGLES[p]);
  const angle = named.length > 0 ? PRIORITY_ANGLES[named[0]].angle : "find the reason they'd change first";
  const shown = found.points.length > 0 ? ' What they do well is on screen with its pages.' : '';
  return `Against ${found.incumbent}, ${angle}.${shown}`;
}

export interface PositionReads {
  customer: CustomerRef;
  job: JobFacts | null;
  found?: IncumbentFindings | null;
  // the maker whose search gave nothing back
  missed?: string | null;
}

// asked when no maker is held, since a comparison against no named maker would be a guess about the account
export function nameTheMakerLine(account: string): string {
  return `Tell me which maker ${account} is on today, as in "they're standardized on Eaton", and I'll search how it compares, with the pages it comes from`;
}

// the brief's comparison on its own, each passage checked in code against the search and its cited pages (D-280)
export function incumbentAnswer(r: PositionReads): GeneratedAnswer {
  const account = r.customer.name;
  const maker = incumbentApplies(r.job) ? r.job.incumbent.name : null;
  const distributor = distributorLines(r.job);
  const lines = r.missed
    ? [noIncumbentLine(r.missed, "Ask me again and I'll search again")]
    : maker
      ? incumbentLines(r.found, r.job)
      : distributor.length > 0
        ? distributor
        : [nameTheMakerLine(account)];
  const job = describeJob(r.job);
  const header = job ? [`What I know about the job: ${job}.`] : [];
  const page = [`## ${account} - against ${maker ?? 'the incumbent'}`, ...header, '', ...lines.map((l) => `- ${l}`)].join('\n').trim();
  const spoken = maker
    ? (incumbentSpoken(r.found, r.job, r.missed ?? null) ?? `I couldn't compare ${maker} for ${account}.`)
    : distributor.length > 0
      ? `${distributor[0]}.`
      : `Which maker is ${account} on today? Tell me and I'll compare it.`;
  return {
    spoken,
    written: withSources(page, r.found?.sources ?? []),
    factualClaims: [...header, ...lines],
    suggestedTalkingPoints: [],
  };
}
