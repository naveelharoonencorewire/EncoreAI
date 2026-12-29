import { incumbentApplies, jobFor, jobKey } from '@nudge/shared';
import type { CustomerRef, JobFacts } from '@nudge/shared';
import { heldIncumbentFits, incumbentAnswer, incumbentFor } from '../answer/incumbent';
import type { PositionReads } from '../answer/incumbent';
import { jobNow } from './conversation-memory';
import { finishTurn } from './turn-context';
import type { RoutedTurn } from './turn-context';
import type { PipelineResult } from './pipeline-result';

// how to position against the maker the account is on, answered with the brief's comparison alone and none of its data reads (D-280)
export async function againstIncumbent(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  if (t.intent !== 'against_incumbent') return null;
  const { state, timed, annotate, askedText } = t;
  const { answers, stateStore } = t.deps;
  const job = await timed('tool', 'ok', () =>
    jobNow(answers.llm, state, customer.custId, askedText).catch((): JobFacts | null => jobFor(state, customer.custId)),
  );
  const reads: PositionReads = { customer, job };
  const compared = incumbentApplies(job) ? job : null;
  const key = jobKey(customer.custId);
  const held = compared ? state.incumbents?.[key] : null;
  if (compared && heldIncumbentFits(held, compared)) reads.found = held;
  else if (compared) {
    const name = compared.incumbent.name;
    const found = await timed('tool', 'ok', () => incumbentFor(compared, answers.llm, t.deps.research));
    annotate(found ? `${found.points.length} points comparing ${name}` : `no comparison search for ${name}`);
    if (found) {
      reads.found = found;
      state.incumbents = { ...(state.incumbents ?? {}), [key]: found };
    } else reads.missed = name;
  } else
    annotate(
      job?.incumbent
        ? `${job.incumbent.name} is a distributor, so nothing was compared`
        : `no maker named for ${customer.name}, so it was asked`,
    );
  const answer = incumbentAnswer(reads);
  state.activeCustomer = customer;
  state.lastIntent = t.intent;
  state.pendingClarification = null;
  state.clarifyStreak = 0;
  stateStore.save(state);
  return finishTurn(t, 'answered', answer, null, [], null, null, customer.custId);
}
