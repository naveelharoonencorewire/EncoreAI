import {
  INCENTIVE_OPTIONS,
  incentiveQuestion,
  incentivesApply,
  incumbentApplies,
  jobFor,
  jobKey,
  needsSavingRange,
  SAVING_SOURCE_OPTIONS,
  SAVING_SOURCE_QUESTION,
} from '@nudge/shared';
import type { CustomerRef, JobFacts, TableSourceSnapshot } from '@nudge/shared';
import { briefFacts, briefFrame, visitBriefAnswer } from '../answer/visit-brief-answer';
import { heldRangeFits, savingRangeFor } from '../answer/saving-range';
import { heldIncentivesFit, incentivesFor } from '../answer/incentives';
import { heldIncumbentFits, incumbentFor } from '../answer/incumbent';
import {
  attachTables,
  groupPerformanceTables,
  itemTables,
  productGroupTables,
  quarterTables,
  revenueTables,
  whisperTables,
} from '../answer/table-evidence';
import type { BriefReads } from '../answer/visit-brief-answer';
import { jobNow } from './conversation-memory';
import { say } from './answer-shapes';
import { finishTurn } from './turn-context';
import type { RoutedTurn } from './turn-context';
import type { PipelineResult } from './pipeline-result';

// one page for a visit from the reads that already answer each part, every line written by code from what a tool served
export async function visitBrief(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  if (t.intent !== 'visit_brief') return null;
  const { scope, state, timed, mark, annotate, askedText } = t;
  const { tools, answers, stateStore } = t.deps;
  const failed: string[] = [];
  const read = <T>(what: string, run: () => Promise<T>): Promise<T | null> =>
    run().catch((e: unknown) => {
      failed.push(`${what}: ${(e as Error)?.message ?? String(e)}`);
      return null;
    });
  const [comparison, quarters, grew, fell, gaps, opportunity, lapsed, breadth, whispers, job] = await timed('tool', 'ok', () =>
    Promise.all([
      read('scorecard', () => tools.runScorecard({ customers: [customer], scope })),
      read('quarters', () => tools.runQuarterly({ customer, scope })),
      read('groups that grew', () => tools.runGroupPerformance({ customer, scope, view: 'growth' })),
      read('groups that fell', () => tools.runGroupPerformance({ customer, scope, view: 'decline' })),
      read('lines not bought', () => tools.runProductGroups({ customer, scope, filter: 'gap' })),
      read('opportunity', () => tools.runOpportunityTotal({ customer, scope })),
      read('items gone quiet', () => tools.runItems({ customer, scope, sort: 'sales', view: 'lapsed' })),
      read('items bought', () => tools.runRevenue({ customer, scope, focus: 'product_breadth' })),
      // the same read as the briefing before a call, so the brief carries its whispers in the same order
      read('whispers', () =>
        tools.run({
          tool: 'GetCustomerBriefing',
          customer,
          category: null,
          scope,
          ranked: false,
          topN: null,
          groupQuery: null,
          startAt: null,
        }),
      ),
      // the job is read with this turn's words in beside the data, and what was held before stands if the reading fails
      read<JobFacts | null>('the job', () => jobNow(answers.llm, state, customer.custId, askedText)).then(
        (j) => j ?? jobFor(state, customer.custId),
      ),
    ]),
  );
  const reads: BriefReads = {
    customer,
    card: comparison?.accounts[0] ?? null,
    quarters,
    grew,
    fell,
    gaps,
    opportunity,
    lapsed,
    breadth,
    whispers,
    job,
  };
  if (failed.length > 0) mark('tool', 'fallback', `brief read without ${failed.join('; ')}`);
  const key = jobKey(customer.custId);
  // the rep chooses before the brief is built, and each choice is kept for the conversation: where the saving comes from, then whether to look up incentives
  const ask = (question: string, expecting: 'saving_source' | 'incentive_lookup', options: readonly string[], why: string) => {
    state.activeCustomer = customer;
    state.pendingFollowUp = null;
    state.pendingClarification = { question, expecting, candidates: [...options], originalText: askedText };
    state.clarifyStreak += 1;
    stateStore.save(state);
    annotate(why);
    return finishTurn(t, 'clarify', null, question, [...options], null, null, customer.custId);
  };
  const heldRange = state.savingRanges?.[key];
  const savingDue = job && needsSavingRange(job) && !heldRangeFits(heldRange, job);
  if (savingDue && !job.savingSource)
    return ask(
      SAVING_SOURCE_QUESTION,
      'saving_source',
      SAVING_SOURCE_OPTIONS,
      'the job and its energy spend are known with no saving, so where to estimate it from was asked',
    );
  if (incentivesApply(job) && !job.incentiveLookup)
    return ask(
      incentiveQuestion(job.zip),
      'incentive_lookup',
      INCENTIVE_OPTIONS,
      'the job and its ZIP are known, so whether to look up incentives was asked',
    );
  if (job && needsSavingRange(job) && heldRangeFits(heldRange, job)) reads.savingRange = heldRange;
  const heldIncentives = incentivesApply(job) ? state.incentives?.[key] : null;
  const lookUp = incentivesApply(job) && job.incentiveLookup === 'yes' ? job : null;
  if (lookUp && heldIncentivesFit(heldIncentives, lookUp)) reads.incentives = heldIncentives;
  // naming the maker they're on is the ask, so the comparison is searched with no question first (D-280)
  const compared = incumbentApplies(job) ? job : null;
  const heldIncumbent = compared ? state.incumbents?.[key] : null;
  if (compared && heldIncumbentFits(heldIncumbent, compared)) reads.incumbent = heldIncumbent;
  const compareNow = compared && !reads.incumbent ? compared : null;
  const source = savingDue ? (job.savingSource ?? null) : null;
  const searchFor = lookUp && !reads.incentives ? lookUp : null;
  const [range, incentives, incumbent] = await timed('tool', 'ok', () =>
    Promise.all([
      source && job ? savingRangeFor(job, source, answers.llm, t.deps.research) : Promise.resolve(null),
      searchFor ? incentivesFor(searchFor, answers.llm, t.deps.research) : Promise.resolve(null),
      compareNow ? incumbentFor(compareNow, answers.llm, t.deps.research) : Promise.resolve(null),
    ]),
  );
  if (source) {
    annotate(range ? `saving ${range.low}% to ${range.high}% from ${source}` : `no saving range from ${source}`);
    if (range) {
      reads.savingRange = range;
      state.savingRanges = { ...(state.savingRanges ?? {}), [key]: range };
    } else reads.savingMissed = source;
  }
  if (searchFor) {
    annotate(
      incentives
        ? `${incentives.programs.length} incentive programs for ZIP ${searchFor.zip}`
        : `no incentive search for ZIP ${searchFor.zip}`,
    );
    if (incentives) {
      reads.incentives = incentives;
      state.incentives = { ...(state.incentives ?? {}), [key]: incentives };
    } else reads.incentivesMissed = searchFor.zip;
  }
  if (compareNow) {
    const name = compareNow.incumbent.name;
    annotate(incumbent ? `${incumbent.points.length} points comparing ${name}` : `no comparison search for ${name}`);
    if (incumbent) {
      reads.incumbent = incumbent;
      state.incumbents = { ...(state.incumbents ?? {}), [key]: incumbent };
    } else reads.incumbentMissed = name;
  }
  const frame = briefFrame(reads);
  const shown = frame.sections.reduce((n, s) => n + s.lines.length, 0);
  annotate(`visit brief: ${frame.sections.map((s) => `${s.id} ${s.lines.length}`).join(', ')}${frame.job ? `, job: ${frame.job}` : ''}`);
  const names = [
    ...(grew?.groups ?? []).map((g) => g.name),
    ...(fell?.groups ?? []).map((g) => g.name),
    ...(gaps?.groups ?? []).map((g) => g.name),
  ];
  const questions =
    shown > 0
      ? await timed('answer_gen', 'ok', () =>
          answers.briefQuestions(customer.name, briefFacts(reads, frame), askedText, names).catch((e: unknown) => {
            mark('answer_gen', 'fallback', `the brief's questions were not written: ${(e as Error)?.message ?? String(e)}`);
            return [] as string[];
          }),
        )
      : [];
  const sources = [comparison, quarters, grew, fell, gaps, opportunity, lapsed, breadth, whispers].filter(
    (s): s is NonNullable<typeof s> => s !== null,
  );
  const asOf =
    sources
      .map((s) => s.asOf)
      .sort()
      .at(-1) ?? '';
  const partial = failed.length > 0 || sources.some((s) => s.partial);
  // the same evidence tables each read carries when it answers on its own, named for the part of the page they back since two reads can share a table
  const named = (label: string, snapshots: TableSourceSnapshot[]) => snapshots.map((s) => ({ ...s, title: `${label} · ${s.title}` }));
  const tables = [
    ...(quarters ? named('Sales by quarter', quarterTables(quarters)) : []),
    ...(whispers ? named('Top whispers', whisperTables(whispers)) : []),
    ...(grew ? named('Groups that grew', groupPerformanceTables(grew)) : []),
    ...(fell ? named('Groups that fell', groupPerformanceTables(fell)) : []),
    ...(gaps ? named("Lines they don't buy", productGroupTables(gaps)) : []),
    ...(lapsed ? named('Items they stopped buying', itemTables(lapsed)) : []),
    ...(breadth ? named('Items bought against their type', revenueTables(breadth)) : []),
  ];
  const answer =
    shown > 0
      ? attachTables(visitBriefAnswer(reads, frame, questions, asOf, partial), tables)
      : say(`Their data holds nothing yet to build a brief for ${customer.name} from.`);
  state.activeCustomer = customer;
  state.lastIntent = t.intent;
  state.pendingClarification = null;
  state.clarifyStreak = 0;
  stateStore.save(state);
  return finishTurn(t, shown === 0 ? 'not_found' : 'answered', answer, null, [], asOf || null, 'GetAccountScorecard', customer.custId);
}
