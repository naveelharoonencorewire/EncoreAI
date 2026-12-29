import { questionInHouseStyle, tradeQuestionFor } from '@nudge/shared';
import type {
  ConversationState,
  ItemTotalAsked,
  CustomerRef,
  FollowUp,
  GeneratedAnswer,
  IntentName,
  ListFollowUp,
  MessageOutcome,
  PendingClarification,
  PermissionScope,
  PlanGoal,
  ProductAsk,
  QualifierChoice,
  SourceChoice,
  StageSpan,
  ToolName,
  UnsupportedTopic,
} from '@nudge/shared';
import type { Logger } from '@nestjs/common';
import type { ClassificationService } from '../classification/classification.service';
import type { EntityResolutionService } from '../resolution/entity-resolution.service';
import type { SalesToolRouter } from '../tools/sales-tools';
import type { AnswerGenerationService } from '../answer/answer-generation.service';
import { heldWithItems } from '../answer/answer-layout';
import type { ValidationService } from '../validation/validation.service';
import type { ConversationStateStore } from '../conversation/state.store';
import type { ResearchProvider } from '../research/research.provider';
import type { ResearchFindingsWriter } from '../research/research-findings.writer';
import type { InteractionLogWriter } from '../common/interaction-log.writer';
import type { Execute, PipelineResult, VoiceTurn } from './pipeline-result';
import type { StageRecorder } from './stage-recorder';
import type { MergedTurn } from '../classification/classification.service';
import { ANSWERING_OUTCOMES } from './answer-shapes';

// the services every piece of a turn reads, built once from the constructor so no new provider is registered
export interface PipelineDeps {
  classifier: ClassificationService;
  resolver: EntityResolutionService;
  tools: SalesToolRouter;
  answers: AnswerGenerationService;
  validator: ValidationService;
  stateStore: ConversationStateStore;
  research: ResearchProvider;
  findings: ResearchFindingsWriter;
  interactions: InteractionLogWriter;
  logger: Logger;
}

export interface TurnContext extends StageRecorder {
  deps: PipelineDeps;
  execute: Execute;
  sessionId: string;
  scope: PermissionScope;
  text: string;
  correlationId: string;
  spans: StageSpan[];
  threadId: string | undefined;
  voice: VoiceTurn | undefined;
  stacking: boolean;
  state: ConversationState;
  earlierAsked: string[];
  out: TurnOutput;
}

export interface TurnOutput {
  resolvedCustomerName: string | null;
  // the account THIS turn resolved, which the one left in play from an earlier turn is not, and the trade half must not be told a stale trade
  aboutAccount: CustomerRef | null;
  gap: UnsupportedTopic | null;
  alsoAsked: FollowUp[];
  tradeCovered: boolean;
  // read only by the spoken model, which otherwise finishes the list from its own knowledge
  listNotice: string | null;
  answeredAs: IntentName | null;
  shownApart: string | null;
}

export function freshOutput(): TurnOutput {
  return {
    resolvedCustomerName: null,
    aboutAccount: null,
    gap: null,
    alsoAsked: [],
    tradeCovered: false,
    listNotice: null,
    answeredAs: null,
    shownApart: null,
  };
}

// what routing settled, read by every branch after it
export interface RoutedTurn extends TurnContext {
  turn: MergedTurn;
  intent: IntentName;
  askedText: string;
  tradeHalf: FollowUp | null;
  // the trade question answered last turn, when the words point back at it, so "that" in the trade half is read as what it was
  tradeCarried: string | null;
  resuming: PendingClarification | null;
  claim: { amount: number; said: string } | null;
  othersInMonth: boolean;
  quotesFollowOn: boolean;
  callPrep: boolean;
  bookScoped: boolean;
  original: string | null;
  accepted: FollowUp[] | null;
  confirmedName: string | null;
  picked: string | null;
  inPlay: CustomerRef | null;
  outsideTheBook: string | null;
  carried: string | null;
  sourceChosen: SourceChoice | null;
  qualified: QualifierChoice | null;
  qualifierProduct: string | null;
  productAsk: ProductAsk | null;
  lackingGroup: string | null;
  byShare: boolean;
  bookGroup: string | null;
  // a group asked about across the book that they hold no wallet share whispers for, said before the book's whispers are given
  missingGroup?: string | null;
  // the group ranked across the book just before makers were asked for, whose makers the trade is asked
  makersOf?: string | null;
  planGoal: PlanGoal | null;
  // the goal the plan took when the rep declined to pick one, said before the plan
  planGoalTaken?: boolean;
  bookTrendAsked: boolean;
  onList: ListFollowUp | null;
  spelledLookup: { name: string; label: string }[];
  // the account a question about their single largest one was answered about, and what it is largest by
  largest: { name: string; by: string } | null;
  // the item total just given, when the rep asked what period it covers
  periodOfTotal?: ConversationState['lastItemTotal'];
  // the items of the total just given, asked again over the period the rep named next
  itemOfTotal?: ItemTotalAsked;
  // the rep asked what period the figures just given cover, in words the period pattern may miss
  datesAsked?: boolean;
}

export async function finishTurn(
  t: RoutedTurn,
  outcome: MessageOutcome,
  answer: GeneratedAnswer | null,
  q: string | null,
  opts: string[],
  asOf: string | null,
  tool: ToolName | null,
  resolvedCustId: number | null,
): Promise<PipelineResult> {
  const { spans, stacking, state, timed, mark, out, turn, intent, tradeHalf } = t;
  // a question resumed after a pick is the one the trade is asked, since the pick alone names nothing
  const text = t.askedText;
  const { answers, stateStore } = t.deps;
  // applied here once, since a branch added later would otherwise silently skip the guard
  const guarded = out.gap && answer ? answers.withGap(answer, out.gap) : answer;
  if (guarded && out.gap && ANSWERING_OUTCOMES.has(outcome)) {
    mark('validate', 'ok', `unsupported topic ${out.gap}, answered what is held and named what is not`);
  }
  // every name the company went under this turn, since stripping only the resolved one leaves the rep's own shorter wording behind
  const names = [out.aboutAccount?.name, turn.classification.researchSubject, turn.classification.entities.customerName];
  const customerType = out.aboutAccount?.customerType ?? null;
  const plain = tradeHalf && !out.tradeCovered ? tradeQuestionFor(text, names, customerType) : null;
  let trade: GeneratedAnswer | null = null;
  if (plain && ANSWERING_OUTCOMES.has(outcome)) {
    try {
      const carried = t.tradeCarried;
      const rewritten = carried ? await timed('classify', 'ok', () => answers.standaloneQuestion(text, [carried], names)) : null;
      const asked = (rewritten && rewritten !== text ? tradeQuestionFor(rewritten, names, customerType) : null) ?? plain;
      if (asked !== plain)
        mark('classify', 'ok', `asked the trade "${rewritten ?? ''}", with its subject carried from the trade answer before`);
      trade = await timed('answer_gen', 'ok', () => answers.industry(asked, turn.classification.asksWhatToAsk === true));
    } catch (e) {
      // an extra half must never cost the rep the answer that was already built and validated, which throwing from here would
      mark('answer_gen', 'error', `the trade half failed, answering without it: ${(e as Error)?.message ?? String(e)}`);
    }
  }
  const halves = trade || out.tradeCovered ? out.alsoAsked : [...out.alsoAsked, ...(tradeHalf ? [tradeHalf] : [])];
  // only on the way out of an answer, since a clarifying branch clears this deliberately and would have it put back
  if (ANSWERING_OUTCOMES.has(outcome)) state.pendingFollowUp = halves.length > 0 ? halves : null;
  // a page read on with "more" leaves by another way, so the plan stays showing through it
  if (ANSWERING_OUTCOMES.has(outcome))
    state.planShown =
      intent === 'portfolio' && turn.classification.portfolioView === 'week_plan'
        ? (turn.classification.entities.productName ?? null)
        : null;
  const offered =
    guarded && halves.length > 0 && ANSWERING_OUTCOMES.has(outcome) && !stacking ? answers.withFollowUp(guarded, halves) : guarded;
  if (offered !== guarded) {
    mark('validate', 'ok', `also asked ${halves.map((a) => a.intent).join(', ')}, offered as a follow-up`);
  }
  const served = trade && offered && ANSWERING_OUTCOMES.has(outcome) ? answers.withTrade(offered, trade) : offered;
  if (served !== offered) {
    mark('answer_gen', 'ok', 'also asked about the trade, answered beside the figures rather than offered');
  }
  const qualified = Boolean(offered) && ANSWERING_OUTCOMES.has(outcome) && (Boolean(out.gap) || offered !== guarded);
  // set here once for every branch, so an answer that holds lines back can never leave without the rest being reachable
  state.pendingMore = heldWithItems(served);
  state.pendingDetail = served?.framing ?? null;
  stateStore.save(state);
  return {
    answeredQuestion: ANSWERING_OUTCOMES.has(outcome) ? t.askedText : undefined,
    outcome: qualified ? 'partial' : outcome,
    answer: served,
    clarificationQuestion: q === null ? null : questionInHouseStyle(q),
    clarificationOptions: opts,
    asOf,
    intent: out.answeredAs ?? intent,
    tool,
    resolvedCustId,
    resolvedCustomerName: out.resolvedCustomerName,
    spans,
    // filled in by run, which owns the collector scope
    llmCalls: [],
    listNotice: out.listNotice,
    onScreen: ANSWERING_OUTCOMES.has(outcome) ? out.shownApart : null,
  };
}
