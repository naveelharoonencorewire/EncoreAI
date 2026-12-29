import {
  incentiveJob,
  incentiveSearchQuestion,
  incentiveUtilityQuestion,
  leading,
  programClosed,
  settle,
  withoutCitationMarkup,
  withoutLongDashes,
  withStraightQuotes,
} from '@nudge/shared';
import type { IncentiveFindings, IncentiveKind, IncentiveProgram, JobFacts } from '@nudge/shared';
import type { LlmProvider } from '../llm/llm.provider';
import { isPrimary } from '../research/research.provider';
import type { ResearchProvider, TradeSearchResult } from '../research/research.provider';
import { readOn } from './money-case';
import { checkedPrograms } from './passage-check';

const SHOWN = 5;
const plain = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();
// the two searches can give one program with and without its year, as in "2026 Standard Incentives", and it is still one program
const programKey = (name: string): string => plain(name.replace(/\b20\d\d\b/g, ' ').replace(/[,:]/g, ' '));

// one program per name: where its pages give different amounts the utility's own or an official page wins, then the newer, and the clash is said in code
function settled(programs: readonly IncentiveProgram[]): { programs: IncentiveProgram[]; notes: string[] } {
  const groups = new Map<string, IncentiveProgram[]>();
  for (const p of programs) groups.set(programKey(p.name), [...(groups.get(programKey(p.name)) ?? []), p]);
  const out: IncentiveProgram[] = [];
  const notes: string[] = [];
  for (const group of groups.values()) {
    const passages = group.map((program) => ({
      program,
      passage: program.amount?.said ?? program.qualifies,
      url: program.url,
      ...(program.dated ? { dated: program.dated } : {}),
      ...(program.amount ? { figures: [`$${program.amount.dollars} per ${program.amount.per}`] } : {}),
    }));
    const own = (url: string): boolean => isPrimary(url, group.find((p) => p.runs)?.runs ?? '');
    const done = settle(passages, own, "the utility's own");
    const used = leading(done.kept, own);
    if (used) out.push(used.program);
    notes.push(...done.notes);
  }
  return { programs: out.slice(0, SHOWN), notes };
}

// the two searches read as one, each page once and a text the second search repeats word for word left out
function joined(searches: readonly (TradeSearchResult | null)[]): TradeSearchResult | null {
  const got = searches.filter((s): s is TradeSearchResult => Boolean(s));
  if (got.length === 0) return null;
  const texts = [...new Set(got.map((s) => s.text))];
  const sources = [...new Map(got.flatMap((s) => s.sources).map((p) => [p.url, p])).values()];
  return { text: texts.join('\n\n'), sources };
}

// the programs the search found for the job's ZIP, or null when the search gave nothing back, and never a program code could not find in the text
export async function incentivesFor(
  job: JobFacts & { zip: string },
  llm: LlmProvider,
  research: ResearchProvider,
  now: Date = new Date(),
): Promise<IncentiveFindings | null> {
  const forJob = incentiveJob(job);
  const searches = await Promise.all(
    [incentiveSearchQuestion(job, now), incentiveUtilityQuestion(job, now)].map((question) =>
      research.explain({ question }).catch(() => null),
    ),
  );
  const found = joined(searches);
  if (!found || !llm.incentiveQuote) return null;
  // the passages are shown word for word, so the page's dashes, curly quotes and bold markers go before the model copies from it
  const searched = withStraightQuotes(withoutLongDashes(withoutCitationMarkup(found.text))).replace(/\*\*|__/g, '');
  const quoted =
    found.sources.length === 0
      ? []
      : ((await llm.incentiveQuote({ job: forJob, searched, sources: found.sources }).catch(() => null)) ?? []);
  // the search is asked for open programs only, and a page can still give one whose deadline has gone, so code drops it too
  const open = await checkedPrograms(
    quoted.filter((p) => !programClosed(p, now)),
    research.readPage,
  );
  const { programs, notes } = settled(open);
  // a page that lost a clash stays listed, since the note names it for the rep to check
  const used = new Set(open.map((p) => p.url));
  return {
    programs,
    sources: found.sources.filter((s) => used.has(s.url)),
    read: now.toISOString(),
    zip: job.zip,
    ...(notes.length > 0 ? { notes } : {}),
    forJob,
  };
}

// programs kept from an earlier brief still serve while the job and its ZIP are the same
export function heldIncentivesFit(held: IncentiveFindings | null | undefined, job: JobFacts & { zip: string }): held is IncentiveFindings {
  return Boolean(held && held.forJob === incentiveJob(job));
}

const KIND_WORDS: Readonly<Record<IncentiveKind, string>> = {
  utility: 'utility program',
  state: 'state or local program',
  tax: 'tax provision',
};

function programLine(p: IncentiveProgram): string {
  const approval = p.preApproval ? ` Pre-approval: "${p.preApproval}"` : '';
  return `${p.name} (${KIND_WORDS[p.kind]}): "${p.qualifies}"${approval}`;
}

// each program in the words of its page, then where they were read and the checks a figure needs before it's quoted
export function incentiveLines(found: IncentiveFindings | null | undefined): string[] {
  if (!found) return [];
  if (found.programs.length === 0)
    return [`The web search found no utility incentive or tax program for ZIP ${found.zip} that I could check against its page`];
  const read = readOn(found.read);
  const pages = found.sources.length === 1 ? 'the page below' : 'the pages below';
  const lines = [
    ...found.programs.map(programLine),
    ...(found.notes ?? []),
    `Found by a web search for ZIP ${found.zip}${read ? ` on ${read}` : ''}, from ${pages}. Check with the utility before quoting any figure`,
  ];
  if (found.programs.some((p) => p.kind === 'tax'))
    lines.push('Whether the customer can claim a tax provision is for their tax adviser to say');
  return lines;
}

// said when the rep asked for the lookup and the search gave nothing back, so the missing section isn't a silent gap
export function noIncentivesLine(zip: string): string {
  return `The web search for incentives in ZIP ${zip} didn't come back in time, so none are listed. Ask for the brief again to search again`;
}

// said in the short spoken version, which leaves the programs themselves to the screen
export function incentivesSpoken(found: IncentiveFindings | null | undefined, missed: string | null = null): string | null {
  if (missed) return `The incentive search for ZIP ${missed} didn't come back in time.`;
  if (!found) return null;
  const n = found.programs.length;
  if (n === 0) return `I found no incentive for ZIP ${found.zip} that I could check against its page.`;
  return `I found ${n === 1 ? 'one incentive program' : `${n} incentive programs`} for ZIP ${found.zip}, on screen with ${n === 1 ? 'its page' : 'their pages'}.`;
}
