import { isStale, LOOKUP_FAILED, LOOKUP_TOO_SLOW, RESEARCH_OFF } from '@nudge/shared';
import type { ResearchFinding, ResearchNeeds } from '@nudge/shared';
import { admitted } from './research-answer';
import type { ResearchAnswerInput } from './research-answer';

// the ways a research turn can fail read identically as not_found, and they want completely different answers
export type ResearchOutcome =
  'answered' | 'nothing_found' | 'nothing_quotable' | 'only_stale' | 'too_slow' | 'search_failed' | 'not_switched_on' | 'code_deferred';

// mirrors what researchAnswer does with the same input, so the record can never say one thing while the rep hears another
export function researchOutcome(input: ResearchAnswerInput, message: string | null): ResearchOutcome {
  if (input.aboutCode) return 'code_deferred';
  if (input.findings.length === 0) {
    if (message === LOOKUP_TOO_SLOW) return 'too_slow';
    if (message === LOOKUP_FAILED) return 'search_failed';
    if (message === RESEARCH_OFF) return 'not_switched_on';
    return 'nothing_found';
  }
  const allowed = admitted(input);
  if (allowed.some((f) => !isStale(f, input.now))) return 'answered';
  return allowed.length > 0 ? 'only_stale' : 'nothing_quotable';
}

export interface ResearchTrace {
  subject: string;
  heardNeeds: ResearchNeeds;
  needs: ResearchNeeds;
  maker: string | null;
  findings: readonly ResearchFinding[];
  outcome: ResearchOutcome;
  ms: number;
}

export function researchTrace(t: ResearchTrace): string {
  const need = t.heardNeeds === t.needs ? t.needs : `${t.heardNeeds}->${t.needs}`;
  const tiers = t.findings.length > 0 ? t.findings.map((f) => f.tier).join(',') : 'none';
  return [
    `research on "${t.subject}"`,
    need,
    t.maker ? `maker ${t.maker}` : 'no maker',
    `${t.findings.length} findings [${tiers}]`,
    t.outcome,
    `${Math.round(t.ms / 1000)}s`,
  ].join(', ');
}
