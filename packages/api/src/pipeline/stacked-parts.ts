import type { ConversationState, FollowUp, GeneratedAnswer, IntentName, PermissionScope, StageSpan } from '@nudge/shared';
import { SOURCES_HEADING, splitBasis } from '@nudge/shared';
import { CONVERSATION } from './pipeline-result';
import type { Execute, PipelineResult } from './pipeline-result';
import type { PipelineDeps } from './turn-context';
import { ANSWERING_OUTCOMES, holdsNothing } from './answer-shapes';
import { isStoppedBuying, setAsideEmpty, VIEWS_HELD } from './going-deeper';
import { nothingStoppedSaid } from '../answer/items-answer';
import { asksHowManyOfTheirType, WHAT_TYPE_THEY_ARE } from './words';

// each further part re-enters the turn as a yes to the follow-up offered, so a branch that takes a yes to mean something else breaks stacking

// a compound question answers up to three parts in one reply, the first and two more, and offers anything past them
const STACKED_PARTS = 2;

// asked for more, two views are answered and the rest offered
const DEEPER_PARTS = 1;

// a web or recommendation part has its own basis and sources, and a whole-book part needs a view no follow-up carries
const NEVER_STACKED: ReadonlySet<IntentName> = new Set<IntentName>([
  'research',
  'industry_knowledge',
  'recommendation',
  'portfolio',
  'visit_brief',
  'money_case',
  'against_incumbent',
]);

const LARGEST_OPPORTUNITY = /\b(?:largest|biggest|greatest|best)\s+opportunit/i;

export function opportunityFirst(
  text: string,
  firstIntent: IntentName | null,
  first: GeneratedAnswer,
  parts: readonly GeneratedAnswer[],
  intents: readonly (IntentName | null)[],
): GeneratedAnswer[] {
  const at = intents.indexOf('revenue');
  if (!LARGEST_OPPORTUNITY.test(text) || firstIntent !== 'product_groups' || at < 0) return [first, ...parts];
  return [parts[at], first, ...parts.filter((_, i) => i !== at)];
}

// what to lead with never stacks, so going deeper puts the next view that can ahead of it and two views are still answered
function stackableFirst(views: FollowUp[] | null): FollowUp[] | null {
  const at = views ? views.findIndex((v) => !NEVER_STACKED.has(v.intent)) : -1;
  return views && at > 0 ? [views[at], ...views.slice(0, at), ...views.slice(at + 1)] : views;
}

function adds(written: string, before: string): boolean {
  const rows = written.split('\n').filter((r) => r.startsWith('- '));
  return rows.length === 0 || rows.some((r) => !before.includes(r));
}

// so the part runs through the same path a spoken or typed yes does
const TAKE_THE_NEXT_PART = 'yes';

// the page reads one basis line and one sources block per answer, so only a part with neither can sit under another
function stacksUnder(written: string): boolean {
  return splitBasis(written).basis === null && !written.split('\n').some((r) => r.trim() === SOURCES_HEADING);
}

export async function withEveryPart(
  deps: PipelineDeps,
  execute: Execute,
  first: PipelineResult,
  text: string,
  sessionId: string,
  scope: PermissionScope,
  correlationId: string,
  spans: StageSpan[],
  threadId: string | undefined,
  spoken: boolean,
): Promise<PipelineResult> {
  if (!ANSWERING_OUTCOMES.has(first.outcome) || !first.answer) return first;
  const identity = first.answer.identity;
  if (WHAT_TYPE_THEY_ARE.test(text) && identity?.customerType) first = { ...first, answer: deps.answers.accountType(identity) };
  if (!first.answer) return first;
  const parts: GeneratedAnswer[] = [];
  const partIntents: (IntentName | null)[] = [];
  // how many accounts share this one's type is a whole-book count, which no follow-up can carry
  const typed = asksHowManyOfTheirType(text) ? deps.stateStore.getOrCreate(sessionId, scope).activeCustomer?.customerType : null;
  if (typed) {
    const mix = await deps.tools.runPortfolio({ scope, view: 'type_mix', customerType: typed });
    if (mix.entries.length > 0) {
      parts.push(deps.answers.portfolio(mix));
      partIntents.push('portfolio');
    }
    const state = deps.stateStore.getOrCreate(sessionId, scope);
    state.pendingFollowUp = (state.pendingFollowUp ?? []).filter((a) => a.intent !== 'portfolio');
    deps.stateStore.save(state);
  }
  const most = first.deeper ? DEEPER_PARTS : STACKED_PARTS;
  let nothingStopped = first.nothingStopped;
  // capped by how many a classifier can list
  for (let tries = 0; parts.length < most && tries < 6; tries++) {
    const state = deps.stateStore.getOrCreate(sessionId, scope);
    if (first.deeper) state.pendingFollowUp = stackableFirst(state.pendingFollowUp);
    const next = state.pendingFollowUp?.[0];
    if (!next || NEVER_STACKED.has(next.intent)) break;
    const before = structuredClone(state);
    const r = await execute(sessionId, scope, TAKE_THE_NEXT_PART, correlationId, spans, threadId, undefined, true);
    if (!ANSWERING_OUTCOMES.has(r.outcome) || !r.answer || !stacksUnder(r.answer.written)) {
      deps.stateStore.save(before);
      break;
    }
    // a view that holds nothing leaves no trace on the turn but stays read, and the next unread view is read in its place
    if (first.deeper && first.resolvedCustId !== null && holdsNothing(r.answer)) {
      if (isStoppedBuying(next) && first.resolvedCustomerName) nothingStopped ??= nothingStoppedSaid(first.resolvedCustomerName);
      const after = deps.stateStore.getOrCreate(sessionId, scope);
      const kept: ConversationState = { ...before, pendingFollowUp: after.pendingFollowUp, served: after.served };
      setAsideEmpty(kept, first.resolvedCustId, next, first.unread ?? [], VIEWS_HELD - 1);
      deps.stateStore.save(kept);
      continue;
    }
    if (adds(r.answer.written, [first.answer.written, ...parts.map((p) => p.written)].join('\n'))) {
      parts.push(r.answer);
      partIntents.push(r.intent === CONVERSATION ? null : r.intent);
    }
  }
  const left = deps.stateStore.getOrCreate(sessionId, scope).pendingFollowUp ?? [];
  const [lead, ...after] = opportunityFirst(text, first.intent === CONVERSATION ? null : first.intent, first.answer, parts, partIntents);
  const laid = after.length > 0 ? deps.answers.withParts(lead, after, spoken) : { answer: lead, onScreen: null };
  const stacked = nothingStopped ? { ...laid, answer: deps.answers.withLine(laid.answer, nothingStopped) } : laid;
  const offered = left.length === 0 ? stacked.answer : first.deeper ? deps.answers.withDeeperOffer(stacked.answer, left) : null;
  const answer = offered ?? deps.answers.withFollowUp(stacked.answer, left);
  if (parts.length > 0) {
    spans.push({
      correlationId,
      stage: 'answer_gen',
      durationMs: 0,
      status: 'ok',
      detail: `answered ${parts.length + 1} parts of the question in one reply${left.length > 0 ? `, offered ${left.map((a) => a.intent).join(', ')}` : ''}`,
      startedAt: Date.now(),
    });
  }
  return {
    ...first,
    outcome: answer !== stacked.answer && !first.deeper ? 'partial' : first.outcome,
    answer,
    onScreen: [first.onScreen, stacked.onScreen].filter(Boolean).join('\n\n') || null,
    spans,
  };
}
