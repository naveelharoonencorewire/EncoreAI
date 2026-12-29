import { asksForMore, asksToGoDeeper, deeperViews, isItemView } from '@nudge/shared';
import type { ConversationState, CustomerRef, DeeperView, FollowUp, ServedView } from '@nudge/shared';
import { nothingStoppedSaid } from '../answer/items-answer';
import type { RoutedTurn, TurnContext } from './turn-context';
import type { PipelineResult } from './pipeline-result';
import { ANSWERING_OUTCOMES, holdsNothing } from './answer-shapes';
import { noteAnswered } from './scorecard-turn';

// the first view runs now and the next goes under it, so two are answered and up to two more are offered
export const VIEWS_HELD = 4;

const SERVED_KEPT = 16;

// so the views run through the same path a typed yes to a follow-up does
const TAKE_THE_VIEWS = 'yes';

function viewOf(t: RoutedTurn): FollowUp {
  const c = t.turn.classification;
  // the item list reads an empty or unknown view as the top list, so that is the view given
  const itemView = t.intent === 'item_facts' ? (c.itemView && isItemView(c.itemView) ? c.itemView : 'top') : c.itemView;
  // the window goes with the view, so "and A?" asks the same months of A, and a window the router carried from further back is dropped
  return {
    intent: t.intent,
    itemView,
    focus: c.focus,
    groupView: c.groupView,
    groupFilter: c.groupFilter,
    periodWindow: c.periodWindow,
  };
}

// the classifier sends null for a field it leaves unused and the views more offers leave it out, and the two are the same view
function sameView(a: FollowUp, b: FollowUp): boolean {
  const same = (x: string | null | undefined, y: string | null | undefined): boolean => (x ?? null) === (y ?? null);
  return a.intent === b.intent && same(a.itemView, b.itemView) && same(a.groupView, b.groupView) && same(a.groupFilter, b.groupFilter);
}

function servedTo(state: ConversationState, custId: number): ServedView[] {
  return state.served?.[custId] ?? [];
}

// what the turn before answered and for which account, so "and X?" can ask the same of X
export function viewsOfTheTurnBefore(state: ConversationState): { account: string; views: FollowUp[] } | null {
  const last = (state.turnNotes ?? []).at(-1);
  if (!last || last.custId === null || !last.account) return null;
  const views = servedTo(state, last.custId)
    .filter((s) => s.turn === last.turn && !s.empty)
    .map((s) => s.view);
  return views.length > 0 ? { account: last.account, views } : null;
}

function unread(state: ConversationState, customer: CustomerRef, canSeePricing: boolean): DeeperView[] | null {
  const served = servedTo(state, customer.custId);
  return deeperViews(state.lastIntent, customer.name, canSeePricing, (view) => served.some((s) => sameView(s.view, view)));
}

export function recordServed(t: RoutedTurn, customer: CustomerRef, view: FollowUp = viewOf(t)): void {
  const { state } = t;
  const entry: ServedView = { view, turn: state.turnNo ?? 0 };
  const kept = servedTo(state, customer.custId).filter((s) => !sameView(s.view, entry.view));
  state.served = { ...(state.served ?? {}), [customer.custId]: [...kept, entry].slice(-SERVED_KEPT) };
  noteAnswered(state, [customer]);
  t.deps.stateStore.save(state);
}

export function isStoppedBuying(view: FollowUp): boolean {
  return view.intent === 'item_facts' && view.itemView === 'lapsed';
}

// the view stays served, so more never reads it again, but nothing counts it as given, and the next unread view in order takes its place among those held
export function setAsideEmpty(state: ConversationState, custId: number, view: FollowUp, unread: readonly FollowUp[], held: number): void {
  const served = servedTo(state, custId).map((s) => (sameView(s.view, view) ? { ...s, empty: true } : s));
  state.served = { ...(state.served ?? {}), [custId]: served };
  const now = state.pendingFollowUp ?? [];
  const next = unread.filter((v) => !now.some((h) => sameView(h, v)) && !served.some((s) => sameView(s.view, v)));
  const kept = [...now, ...next].slice(0, held);
  state.pendingFollowUp = kept.length > 0 ? kept : null;
}

// more of any wording, about the account in play, runs the views it has not been answered with, and the last answer is not given again
export async function goDeeper(ctx: TurnContext): Promise<PipelineResult | null> {
  const { text, state, scope, voice, mark } = ctx;
  const customer = state.activeCustomer;
  if (!customer || state.pendingClarification || state.heldCompanyAnswer) return null;
  if (!asksForMore(text) && !asksToGoDeeper(text)) return null;
  const found = unread(state, customer, scope.allowedCategories.includes('Pricing'));
  if (!found) return null;
  if (found.length === 0) return everythingRead(ctx, customer);
  // what the last answer offered goes first, so more gives what was just said it would
  const offered = (v: DeeperView): boolean => (state.pendingFollowUp ?? []).some((f) => sameView(f, v.view));
  const views = [...found.filter(offered), ...found.filter((v) => !offered(v))];
  const order = views.map((v) => v.view);
  state.pendingFollowUp = order.slice(0, VIEWS_HELD);
  ctx.deps.stateStore.save(state);
  mark('classify', 'ok', `asked for more on ${customer.name}, so the views not yet given were run: ${views.map((v) => v.said).join(', ')}`);
  // out loud the views are read as spoken, and the tool the model called for "more" has no say in them
  const take = (): Promise<PipelineResult> =>
    ctx.execute(ctx.sessionId, scope, TAKE_THE_VIEWS, ctx.correlationId, ctx.spans, ctx.threadId, voice ? {} : undefined, true);
  const now = (): ConversationState => ctx.deps.stateStore.getOrCreate(ctx.sessionId, scope);
  let taking = order[0];
  let r = await take();
  let nothingStopped: string | undefined;
  // a view whose read holds nothing gives way to the next not yet given, at the cost of that read
  for (let read = 1; ANSWERING_OUTCOMES.has(r.outcome) && holdsNothing(r.answer); read++) {
    if (isStoppedBuying(taking)) nothingStopped = nothingStoppedSaid(customer.name);
    const after = now();
    setAsideEmpty(after, customer.custId, taking, order, VIEWS_HELD);
    ctx.deps.stateStore.save(after);
    const next = after.pendingFollowUp?.[0];
    if (!next || read >= order.length) return everythingRead(ctx, customer, nothingStopped);
    mark('tool', 'ok', `${r.tool ?? r.intent} held nothing for ${customer.name}, so the next view not yet given was read`);
    taking = next;
    r = await take();
  }
  return { ...r, deeper: ANSWERING_OUTCOMES.has(r.outcome), unread: order, nothingStopped };
}

// every read of the account has been given, so what is left is the published record, which is the one source its own figures are not
function everythingRead(ctx: TurnContext, customer: CustomerRef, nothingStopped?: string): PipelineResult {
  const { spans, mark } = ctx;
  const state = ctx.deps.stateStore.getOrCreate(ctx.sessionId, ctx.scope);
  state.pendingFollowUp = null;
  ctx.deps.stateStore.save(state);
  mark(
    'classify',
    'ok',
    `asked for more on ${customer.name} with every view of their figures already given, so offered the published record`,
  );
  return {
    outcome: 'clarify',
    answer: null,
    clarificationQuestion: [
      nothingStopped,
      `I've been through everything their figures hold for ${customer.name}. I can look up what's published about them, or go over any of it again.`,
    ]
      .filter(Boolean)
      .join(' '),
    clarificationOptions: [`What can you find published about ${customer.name}?`, `Brief me on ${customer.name} again`],
    asOf: null,
    intent: state.lastIntent ?? 'customer_briefing',
    tool: null,
    resolvedCustId: customer.custId,
    resolvedCustomerName: customer.name,
    spans,
    llmCalls: [],
  };
}
