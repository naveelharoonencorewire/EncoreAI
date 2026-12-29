import { incentivesApply, jobFor, jobKey, needsSavingRange, SAVING_SOURCE_OPTIONS, SAVING_SOURCE_QUESTION } from '@nudge/shared';
import type { CustomerRef, JobFacts } from '@nudge/shared';
import { moneyCaseAnswer } from '../answer/money-case-answer';
import type { CaseReads } from '../answer/money-case-answer';
import { heldRangeFits, savingRangeFor } from '../answer/saving-range';
import { heldIncentivesFit } from '../answer/incentives';
import { jobNow } from './conversation-memory';
import { tradeKnowledge } from './trade-turn';
import { finishTurn } from './turn-context';
import type { RoutedTurn } from './turn-context';
import type { PipelineResult } from './pipeline-result';

// a payback asked about a job the rep has described, answered with the brief's money case alone and none of its data reads
export async function moneyCaseTurn(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  if (t.intent !== 'money_case') return null;
  const { state, timed, annotate, askedText } = t;
  const { answers, stateStore } = t.deps;
  const job = await timed('tool', 'ok', () =>
    jobNow(answers.llm, state, customer.custId, askedText).catch((): JobFacts | null => jobFor(state, customer.custId)),
  );
  // with no job described for this account there is nothing of theirs to work from, so the trade's general answer stands
  if (!job) {
    annotate(`a payback was asked with no job described for ${customer.name}, so the trade answered it`);
    const classification = { ...t.turn.classification, intent: 'industry_knowledge' as const };
    return tradeKnowledge({ ...t, intent: 'industry_knowledge', turn: { ...t.turn, classification } });
  }
  const key = jobKey(customer.custId);
  const heldRange = state.savingRanges?.[key];
  const rangeHeld = needsSavingRange(job) && heldRangeFits(heldRange, job);
  const hasCost = (job.figures ?? []).some((f) => f.kind === 'project cost');
  // the source is asked only when the saving is the one figure missing, since with others missing there's no payback to work out either way
  const savingDue = needsSavingRange(job) && !rangeHeld && hasCost;
  if (savingDue && !job.savingSource) {
    state.activeCustomer = customer;
    state.pendingFollowUp = null;
    state.pendingClarification = {
      question: SAVING_SOURCE_QUESTION,
      expecting: 'saving_source',
      candidates: [...SAVING_SOURCE_OPTIONS],
      originalText: askedText,
      resume: 'money_case',
    };
    state.clarifyStreak += 1;
    stateStore.save(state);
    annotate('the job, its cost and its energy spend are known with no saving, so where to estimate it from was asked');
    return finishTurn(t, 'clarify', null, SAVING_SOURCE_QUESTION, [...SAVING_SOURCE_OPTIONS], null, null, customer.custId);
  }
  const reads: CaseReads = { customer, job, savingRange: rangeHeld ? heldRange : null };
  const source = savingDue ? (job.savingSource ?? null) : null;
  if (source) {
    const range = await timed('tool', 'ok', () => savingRangeFor(job, source, answers.llm, t.deps.research));
    annotate(range ? `saving ${range.low}% to ${range.high}% from ${source}` : `no saving range from ${source}`);
    if (range) {
      reads.savingRange = range;
      state.savingRanges = { ...(state.savingRanges ?? {}), [key]: range };
    } else reads.savingMissed = source;
  }
  const lookedUp = incentivesApply(job) && job.incentiveLookup === 'yes' ? job : null;
  const heldIncentives = state.incentives?.[key];
  if (lookedUp && heldIncentivesFit(heldIncentives, lookedUp)) reads.incentives = heldIncentives;
  const answer = moneyCaseAnswer(reads);
  annotate(`money case for ${customer.name}${reads.savingRange ? `, saving from ${reads.savingRange.source}` : ''}`);
  state.activeCustomer = customer;
  state.lastIntent = t.intent;
  state.pendingClarification = null;
  state.clarifyStreak = 0;
  stateStore.save(state);
  return finishTurn(t, 'answered', answer, null, [], null, null, customer.custId);
}
