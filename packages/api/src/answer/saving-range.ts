import { savingJob, savingSearchQuestion, withoutCitationMarkup } from '@nudge/shared';
import type { JobFacts, SavingRange, SavingSource } from '@nudge/shared';
import type { LlmProvider } from '../llm/llm.provider';
import type { ResearchProvider } from '../research/research.provider';
import { rangeOnItsPages } from './passage-check';

// the range from the source the rep chose, or null when that source gave none, and never a figure code could not check
export async function savingRangeFor(
  job: JobFacts,
  source: SavingSource,
  llm: LlmProvider,
  research: ResearchProvider,
  now: Date = new Date(),
): Promise<SavingRange | null> {
  const forJob = savingJob(job);
  if (source === 'own estimate') {
    const own = llm.savingEstimate ? await llm.savingEstimate(forJob).catch(() => null) : null;
    return own ? { ...own, source, forJob } : null;
  }
  const found = await research.explain({ question: savingSearchQuestion(job) }).catch(() => null);
  if (!found || found.sources.length === 0 || !llm.savingQuote) return null;
  const quoted = await llm
    .savingQuote({ job: forJob, searched: withoutCitationMarkup(found.text), sources: found.sources })
    .catch(() => null);
  if (!quoted) return null;
  const { low, high, notes } = quoted;
  if (!(await rangeOnItsPages(quoted, found.sources, research.readPage))) return null;
  return { low, high, source, sources: found.sources, read: now.toISOString(), ...(notes.length > 0 ? { notes } : {}), forJob };
}

// a range kept from an earlier brief still serves when the job and the source asked for are the same
export function heldRangeFits(held: SavingRange | null | undefined, job: JobFacts): held is SavingRange {
  return Boolean(held && held.forJob === savingJob(job) && (!job.savingSource || held.source === job.savingSource));
}
