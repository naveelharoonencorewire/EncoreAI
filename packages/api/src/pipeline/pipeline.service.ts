import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  asksTheirDistributors,
  asksToSchedule,
  isAnswerChart,
  kindOfProductAsked,
  leavesTheAccountOpen,
  noteDue,
  pointsAtTheProductHeld,
  qualifierOptions,
  qualifierQuestion,
  readQualifierChoice,
  withTheProductNamed,
  withInPassing,
} from '@nudge/shared';
import type { QualifierChoice } from '@nudge/shared';
import { turnForQualifier } from '../classification/qualifier-choice';
import { asksForSeparateCharts, chartRequest, isChartClause, NO_CHART, NO_OPPORTUNITY_CHART, NO_SEPARATE_CHARTS } from './chart-request';
import { chartIntro, selectChartType } from './chart-type';
import { calendarYearSales } from './calendar-year-sales';
import { scheduleTurn } from './schedule-turn';
import { accountSearch } from './account-search';
import { accountItemTotalHint, heldItemHint, heldItemsFor } from './item-follow-up';
import { isBareYes, offerAsAsked, offersAVisual } from './live-offer';
import { namesDays, namesItemPeriod } from './named-days';
import {
  namesInTheWords,
  companyNamedIn,
  companyAsSaid,
  endsOnACompany,
  nameJoinedTo,
  meansTheCompany,
  sharesAName,
  NEEDS_AN_ACCOUNT,
  scopedToBook,
  acceptsFollowUp,
  accountOptionIn,
  BOOK_PICK_QUESTION,
  picksAcrossTheBook,
  CLARIFY_MAX,
  windowFromText,
  asksYearToDate,
  asksForRanked,
  asksAboutTheMonth,
  asksForOthers,
  asksBookTrend,
  asksWhatChanged,
  asksOverTheLastMonth,
  asksForTheBook,
  asksForPublished,
  picksAmongAccounts,
  asksWhoStopped,
  asksBookReturns,
  asksGrowingAtLowerMargin,
  asksTopAccounts,
  asksTopByProfit,
  asksSmallestAccounts,
  asksSalesDownOrdersUp,
  asksOneOrder,
  asksSalesBetween,
  asksTheLargestAccount,
  buyingButNot,
  claimedFigure,
  choseCandidate,
  clarificationIndex,
  listFollowUp,
  LIST_TURNS_KEPT,
  pointedGroup,
  pickFrom,
  withPickNamed,
  namesTheDistributor,
  asksForDates,
  followsOn,
  datesNamed,
  yearNamed,
  wholeYearNamed,
  countedMonths,
  monthsBeyondSeries,
  asksTwoYears,
  subMonthAsked,
  thisMonthAsked,
  asksAboutMargin,
  isPortfolioView,
  isSlotFillReply,
  mentionsName,
  numberAskedAbout,
  looksLikeSiteReply,
  siteFromReply,
  optionName,
  pickByLabel,
  correctedName,
  turnsDownTheOffer,
  asksWhyTheyStopped,
  asksForCallPrep,
  asksHowToWork,
  asksToSeparateKinds,
  asksToRankAndExplain,
  asksWhoStoppedAGroup,
  asksWhoToCallFirst,
  asksAboutQuotes,
  asksComparisonAdvice,
  asksHowItSells,
  comparedProducts,
  productAskOf,
  namesAMaker,
  asksWhatItCosts,
  asksAboutPayback,
  asksWhatGoesWith,
  pointsAtAnAccount,
  describesACustomer,
  subjectWasSaid,
  asksForMissingLines,
  readSourceChoice,
  type SourceChoice,
  productSubject,
  EARLIER_ASKED_KEPT,
  asksAMarketEvent,
  asksAMarketFigure,
  placeFromReply,
  withThePlace,
  quoteOrderIn,
  asksWhoIsGrowing,
  asksByCustomerType,
  customerTypeIn,
  asksForAPlan,
  isGoalLabel,
  planGoalIn,
  lateGoalLabel,
  planGoalReply,
  skipsTheGoal,
  PLAN_DEFAULT_GOAL,
  switchesPlanGoal,
  PLAN_GOAL_LABELS,
  PLAN_GOAL_QUESTION,
  asksWhatIsPlanned,
  NO_CALENDAR_GOAL_QUESTION,
  bookWindowFromText,
  asksQuarterByQuarter,
  quartersAsked,
  asksMonthByMonth,
  asksWhenItFell,
  asksMarginOverTime,
} from '@nudge/shared';
import type {
  ConversationState,
  Stage,
  StageStatus,
  CustomerRef,
  FollowUp,
  GeneratedAnswer,
  IntentName,
  PendingClarification,
  PermissionScope,
  StageSpan,
} from '@nudge/shared';
import { ClassificationService } from '../classification/classification.service';
import { turnForSourceChoice } from '../classification/source-choice';
import { EntityResolutionService } from '../resolution/entity-resolution.service';
import { SalesToolRouter } from '../tools/sales-tools';
import { AnswerGenerationService } from '../answer/answer-generation.service';
import { ValidationService } from '../validation/validation.service';
import { ConversationStateStore } from '../conversation/state.store';
import { NoResearchProvider, RESEARCH_PROVIDER } from '../research/research.provider';
import type { ResearchProvider } from '../research/research.provider';
import { comparesKinds } from '../research/web-search';
import { NoopResearchFindingsWriter, RESEARCH_FINDINGS_WRITER } from '../research/research-findings.writer';
import type { ResearchFindingsWriter } from '../research/research-findings.writer';
import { INTERACTION_LOG_WRITER, NoopInteractionLogWriter } from '../common/interaction-log.writer';
import type { InteractionLogWriter } from '../common/interaction-log.writer';
import { collectLlmCalls, watchLlmCalls } from '../common/llm-call-log';
import type { LlmCall } from '../common/llm-call-log';
import { turnSpans } from '../common/turn-spans';
import { groupNamedIn, opportunityGroupIn } from '../data/portfolio-group';
import { failedDetail, failedStage, stageRecorder } from './stage-recorder';
import { withEveryPart } from './stacked-parts';
import { accountGoalHint, accountQuotesHint, bookQuotesHint, namesAnAccount, weekPlanHint } from './classifier-hints';
import { groupCalled, isAGroup, outsideTheirBook, reachesAGroup } from './in-their-book';
import { askBeforeTheWeb, nearByTheModel, saysYesToTheWeb, withinMs } from './web-ask';
import { ACCOUNT_SALES_READING, ITEM_OR_INVOICE_READING, NO_READING } from '../classification/reply-reading';
import { ALL_OFFERED } from '../tools/history-tools';
import type { ReplyReading } from '../classification/reply-reading';
import type { PipelineDeps, RoutedTurn, TurnContext, TurnOutput } from './turn-context';
import {
  accountsAsked,
  answeredSideBySide,
  compareAskedAgain,
  asTheirMargin,
  marginOverACarriedPeriod,
  noteTogether,
  serveScorecard,
} from './scorecard-turn';
import { freshOutput } from './turn-context';
import { carriedCompany, itemMaker, tradeKnowledge, unsupportedRequest } from './trade-turn';
import { listedParts, researchTurn, spelledLookupOffer } from './research-turn';
import { bookTrend, heldListTurn, wholeBook } from './book-turn';
import { resolveTheAccount } from './resolve-account';
import { figuresAcrossIntents, MONTH_BY_MONTH_FROM, periodSales, revenueFacts, trendFacts } from './account-figures';
import {
  groupPerformance,
  itemFacts,
  missingLinesExplained,
  orderHistory,
  productGroups,
  productPickedIn,
  recommendation,
  totalPeriod,
} from './account-lists';
import { visitBrief } from './visit-brief-turn';
import { moneyCaseTurn } from './money-case-turn';
import { againstIncumbent } from './incumbent-turn';
import { frequentItems, opportunityTotal, priceMethod, pricingRisk, quotesOrBriefing, returnsFacts } from './account-feeds';
import { answerWithoutTheModel, greetingAnswer } from './answers-without-a-model';
import { continuedAnswer, sourcesOrReading } from './continuations';
import { recordServed, viewsOfTheTurnBefore } from './going-deeper';
import { dropHeldPages, incentiveLookupChosen, refreshNote, rememberTurn, savingSourceChosen } from './conversation-memory';
import { nextBookPage } from './book-turn';
import { CONVERSATION, repWords } from './pipeline-result';
import type { DirectAsk, PipelineResult, VoiceTurn } from './pipeline-result';
import { ANSWERING_OUTCOMES, say, saysWhichGroup, startsWithTheTopRow } from './answer-shapes';
import {
  ABOUT_THEM,
  ACROSS_ALL,
  ASKS_FOR_OPPORTUNITY,
  ASKS_ORDER_COST,
  ASKS_TO_BUY_MORE,
  ASKS_FOR_MONTHLY_WHISPERS,
  asksTheRevenueFigure,
  MANY_ACCOUNTS,
  MOVES_TO_AN_ACCOUNT,
  PICKS_FROM_THE_LIST,
  POINTS_AT_THE_BOOK,
  POINTS_AT_THEIR_OWN_BOOK,
  POINTS_BACK,
  FITS_THE_TRADE,
  NAMES_THEIR_FIGURES,
  ASKS_A_BRIEFING,
  ASKS_MORE,
  SELLS_A_GROUP,
  ASKS_HOW_TO_SELL,
  ASKS_THE_MAKER,
  ASKS_WHICH_ACCOUNTS,
  accountsInGroup,
  asksBookBestSellers,
  asksOrderCountOrSize,
  asksWhereLosing,
  namesAShorterPeriod,
  namesAnyPeriod,
  productBeforeAccounts,
  asksWhatWasSold,
  asksWhatYouWouldDo,
  topNotToo,
  groupAskedFor,
  ASKS_FOR_WHISPERS,
  ASKS_WHAT_THEY_HOLD,
} from './words';

const TRADE_FOLLOWS_ON = new Set<IntentName>(['recommendation', 'customer_briefing', 'clarification_required']);

// a briefing too, since the model briefs the account in play on how to sell a product named with nothing of theirs in the words
const ABOUT_A_PRODUCT = new Set<IntentName>(['research', 'industry_knowledge', 'recommendation', 'customer_briefing']);

const CALL_PREP_FROM = new Set<IntentName>([
  'customer_briefing',
  'recommendation',
  'revenue',
  'operations',
  'pricing',
  // after a pricing review the spoken model sends the call questions to the pricing tool
  'pricing_risk',
  'opportunity_total',
  'trending',
  'clarification_required',
]);

const REPLY_READING_MS = 2500;

const noteKey = (sessionId: string, scope: PermissionScope): string => JSON.stringify([scope.tenantId, scope.userId, sessionId]);

@Injectable()
export class PipelineService {
  private readonly logger = new Logger('pipeline');
  private readonly deps: PipelineDeps;
  // a session whose note is being written, so a quick next turn does not start a second one over the same turns
  private readonly noting = new Map<string, Promise<void>>();

  constructor(
    private readonly classifier: ClassificationService,
    private readonly resolver: EntityResolutionService,
    private readonly tools: SalesToolRouter,
    private readonly answers: AnswerGenerationService,
    private readonly validator: ValidationService,
    private readonly stateStore: ConversationStateStore,
    // the defaults are for the tests and probes that build this by hand, injection still resolves the token or fails at boot
    @Inject(RESEARCH_PROVIDER) private readonly research: ResearchProvider = new NoResearchProvider(),
    @Inject(RESEARCH_FINDINGS_WRITER)
    private readonly findings: ResearchFindingsWriter = new NoopResearchFindingsWriter(),
    // read from only to put back the account a restarted process forgot, and last so nothing built by hand has to be rewritten
    @Inject(INTERACTION_LOG_WRITER)
    private readonly interactions: InteractionLogWriter = new NoopInteractionLogWriter(),
  ) {
    this.deps = {
      classifier: this.classifier,
      resolver: this.resolver,
      tools: this.tools,
      answers: this.answers,
      validator: this.validator,
      stateStore: this.stateStore,
      research: this.research,
      findings: this.findings,
      interactions: this.interactions,
      logger: this.logger,
    };
  }

  // the conversation a rep can see is in their database and the context behind it is only ever in memory, so a restart keeps one and loses the other
  private async restoreCustomer(
    state: ConversationState,
    scope: PermissionScope,
    threadId: string | undefined,
    mark: (stage: Stage, status: StageStatus, detail?: string) => void,
  ): Promise<void> {
    // only a session's first turn in this process can find it forgotten, after that an empty account was let go on purpose
    if (state.restoreTried) return;
    state.restoreTried = true;
    if (!threadId || state.activeCustomer) return;
    try {
      const last = await this.interactions.lastCustomer({ tenantId: scope.tenantId, userId: scope.userId }, threadId);
      if (!last) return;
      // re-checked at the moment it is used, since a restored account is one nobody authorised on this request
      if (!scope.custIds.includes(last.custId)) {
        mark('permission', 'ok', `the thread last settled on cust_id ${last.custId}, which this rep cannot see, so it was not put back`);
        return;
      }
      state.activeCustomer = { custId: last.custId, name: last.name, customerType: null };
      mark('resolve', 'ok', `put back ${last.name} from the thread, which the process had forgotten`);
    } catch (e) {
      mark('resolve', 'error', `could not read the account off the thread, asking instead: ${(e as Error)?.message ?? String(e)}`);
    }
  }

  // never throws, a rep over voice must always get something speakable back
  async run(
    sessionId: string,
    scope: PermissionScope,
    said: string,
    correlationId: string,
    threadId?: string,
    voice?: VoiceTurn,
    selectedAccounts: readonly CustomerRef[] = [],
    timeZone = 'UTC',
    direct?: DirectAsk,
  ): Promise<PipelineResult> {
    // typed chat and GPT Live can both show the calendar draft
    if ((!voice || voice.live) && !direct && asksToSchedule(said))
      return scheduleTurn(this.resolver, this.stateStore, sessionId, scope, said, timeZone, selectedAccounts);
    if (selectedAccounts.length > 0) {
      return this.resolver.withSelectedAccounts(selectedAccounts, scope, () =>
        this.run(sessionId, scope, said, correlationId, threadId, voice, [], timeZone, direct),
      );
    }
    const spans: StageSpan[] = turnSpans();
    const held = this.stateStore.getOrCreate(sessionId, scope);
    // with nothing of Nudge's waiting, a bare yes to GPT Live's own offer asks for it: a visual as "chart that" goes, anything else in Live's words
    const nothingWaiting =
      Boolean(voice?.live) &&
      !held.pendingVisualOffer &&
      !held.pendingClarification &&
      !held.pendingFollowUp?.length &&
      !held.pendingMore &&
      !held.pendingPage &&
      !held.pendingBook;
    const liveOffer = nothingWaiting && voice?.liveOffer ? voice.liveOffer : null;
    // a bare yes to nothing Nudge or Live is known to have offered is asked about, never looked up as a name ("I can't find Sure")
    if (nothingWaiting && !liveOffer && (held.turnNotes?.length ?? 0) > 0 && isBareYes(repWords(said, voice))) {
      held.turnNo = (held.turnNo ?? 0) + 1;
      spans.push({ correlationId, stage: 'classify', durationMs: 0, status: 'ok', detail: `"${said}" answers no offer that was made` });
      return {
        outcome: 'clarify',
        answer: null,
        clarificationQuestion: 'What would you like me to look up?',
        clarificationOptions: [],
        asOf: null,
        intent: 'clarification_required',
        tool: null,
        resolvedCustId: null,
        resolvedCustomerName: null,
        spans,
        llmCalls: [],
      };
    }
    if (liveOffer) {
      spans.push({
        correlationId,
        stage: 'classify',
        durationMs: 0,
        status: 'ok',
        detail: `"${said}" answers GPT Live's own offer, "${liveOffer}"`,
      });
      if (!offersAVisual(liveOffer)) {
        said = offerAsAsked(liveOffer);
        voice = { ...voice, heard: said, said };
      }
    }
    const acceptsVisual =
      (held.pendingVisualOffer && held.pendingChart && acceptsFollowUp(repWords(said, voice))) ||
      (liveOffer !== null && offersAVisual(liveOffer));
    held.pendingVisualOffer = false;
    held.turnNo = (held.turnNo ?? 0) + 1;
    if (voice && this.continueChartQuestion(sessionId, scope, repWords(said, voice))) {
      return {
        outcome: 'clarify',
        answer: null,
        clarificationQuestion: held.pendingClarification!.question,
        clarificationOptions: held.pendingClarification!.candidates ?? [],
        asOf: null,
        intent: 'clarification_required',
        tool: null,
        resolvedCustId: null,
        resolvedCustomerName: null,
        spans,
        llmCalls: [],
      };
    }
    // a number said or typed for a choice is the choice shown at that place, and one past the end is asked again
    const shown = held.offeredOptions ?? held.pendingClarification?.candidates ?? [];
    const place = shown.length > 0 ? clarificationIndex(said) : null;
    if (place !== null && !shown[place]) {
      const question = [`Choose an option from 1 to ${shown.length}.`, held.pendingClarification?.question ?? ''].join(' ').trim();
      stageRecorder(spans, correlationId).mark(
        'classify',
        'ok',
        `"${said}" is past the ${shown.length} choices shown, so they were offered again`,
      );
      return {
        outcome: 'clarify',
        answer: null,
        clarificationQuestion: question,
        clarificationOptions: shown,
        asOf: null,
        intent: 'clarification_required',
        tool: null,
        resolvedCustId: null,
        resolvedCustomerName: null,
        spans,
        llmCalls: [],
      };
    }
    const chosen = place !== null ? shown[place] : said;
    // the question of where the rep is lasts one turn, and a place given resumes the question held with the place said after it
    const placeAsked = held.pendingClarification?.expecting === 'place' ? held.pendingClarification : null;
    if (placeAsked) held.pendingClarification = null;
    const where = placeAsked?.originalText && !voice ? placeFromReply(chosen) : null;
    if (where && placeAsked?.originalText)
      stageRecorder(spans, correlationId).mark('classify', 'ok', `resumed "${placeAsked.originalText}" now that the rep is in ${where}`);
    let text = where && placeAsked?.originalText ? withThePlace(placeAsked.originalText, where) : chosen;
    const pendingAccount =
      held.pendingClarification?.expecting === 'customer' && chartRequest(held.pendingClarification.originalText ?? '').requested
        ? held.pendingClarification
        : null;
    const replyAccount = pendingAccount?.originalText ? await this.resolver.knownAccount(said, scope).catch(() => null) : null;
    const customerReply =
      pendingAccount?.originalText &&
      (correctedName(repWords(said, voice)) ||
        place !== null ||
        pickByLabel(said, pendingAccount.candidates ?? [], Boolean(voice)) ||
        (pendingAccount.candidates?.length === 1 && acceptsFollowUp(repWords(said, voice))) ||
        isSlotFillReply(said, replyAccount?.customer?.name ?? null));
    const chartText = customerReply && pendingAccount?.originalText ? pendingAccount.originalText : voice?.heard || voice?.said || text;
    let chartAsk: ReturnType<typeof chartRequest> = acceptsVisual
      ? { requested: true, followUp: true, question: text }
      : chartRequest(chartText);
    if (chartAsk.requested && asksForSeparateCharts(chartText)) {
      this.stateStore.save(held);
      return {
        outcome: 'unsupported',
        answer: say(NO_SEPARATE_CHARTS),
        clarificationQuestion: null,
        clarificationOptions: [],
        asOf: null,
        intent: 'unsupported_request',
        tool: null,
        resolvedCustId: null,
        resolvedCustomerName: null,
        spans,
        llmCalls: [],
      };
    }
    const lastAnswer = held.turnNotes?.at(-1);
    const opportunitiesAsked = /\bopportunit(?:y|ies)\b/i.test(chartAsk.followUp ? (lastAnswer?.asked ?? '') : text);
    let rewritten: string | null = null;
    // a brief holds no chart of its own, so a chart asked for after it can only mean the account's monthly sales
    const briefed = held.lastIntent === 'customer_briefing' || held.lastIntent === 'visit_brief';
    if (
      chartAsk.followUp &&
      !held.pendingChart &&
      (held.lastIntent === 'revenue_facts' || briefed) &&
      held.activeCustomer &&
      lastAnswer?.custId === held.activeCustomer.custId
    ) {
      const answeredQuestion = lastAnswer.answeredQuestion ?? lastAnswer.asked;
      const series = chartRequest(`${briefed ? 'Show monthly sales' : answeredQuestion} as a chart`);
      if (/\bmonthly sales\b/i.test(series.question) && (briefed || !/\bmonthly sales\b/i.test(answeredQuestion))) {
        const { name, accountNumber } = held.activeCustomer;
        // the number goes with the name, so another account of the same name is never asked about again
        text = `Show monthly sales for ${accountNumber ? `${name} (account ${accountNumber})` : name} over the last 12 months`;
        rewritten = `${text} as a chart`;
        chartAsk = { ...series, kind: chartAsk.kind, followUp: false };
        if (voice) voice = { ...voice, hint: undefined };
      }
    }
    if (chartAsk.followUp || chartAsk.kind === 'diagram') {
      // "chart that" redraws the last answer's own figures, which the saved conversation carries
      const pending = chartAsk.kind === 'diagram' ? null : held.pendingChart;
      if (chartAsk.kind === 'diagram') held.pendingChart = null;
      const selected = selectChartType(pending && isAnswerChart(pending.chart) ? pending.chart : undefined, chartAsk.kind);
      const chart = selected.chart;
      if (chart && pending) held.pendingChart = { ...pending, chart };
      held.offeredOptions = [];
      this.stateStore.save(held);
      const result: PipelineResult = {
        outcome: chart ? 'answered' : 'unsupported',
        answer: {
          ...say(chart ? chartIntro(chart, selected.notice) : selected.notice || (opportunitiesAsked ? NO_OPPORTUNITY_CHART : NO_CHART)),
          chart,
        },
        clarificationQuestion: null,
        clarificationOptions: [],
        asOf: chart?.asOf ?? null,
        intent: pending?.intent ?? 'unsupported_request',
        tool: null,
        resolvedCustId: pending?.custId ?? null,
        resolvedCustomerName: pending?.account ?? null,
        spans,
        llmCalls: [],
      };
      result.backgroundLlmCalls = this.remember(sessionId, scope, text, result, Boolean(voice));
      return result;
    }
    if (held.heldList) {
      held.listAge = (held.listAge ?? 0) + 1;
      if (held.listAge > LIST_TURNS_KEPT) held.heldList = null;
    }
    // a spoken turn is a transcript, not typing, so only a typed one is respelt
    const typed = voice || direct ? text : await this.classifier.respelt(text, () => this.resolver.accountWords(scope));
    const own = repWords(typed, voice);
    const pointed = held.lastIntent === 'group_performance' ? pointedGroup(own, held.groupsShown) : null;
    // "show monthly sales as a chart" is answered as the question without its chart wording
    const plain = chartAsk.requested ? chartRequest(typed).question : typed;
    const asked = topNotToo(pointed?.text ?? plain);
    const topRow = !pointed && held.heldList && asksWhatYouWouldDo(own) ? pickFrom(held.heldList, 1) : null;
    let picked: string | null = null;
    const { result, calls } = await collectLlmCalls(async (): Promise<PipelineResult> => {
      try {
        const first = await this.execute(sessionId, scope, asked, correlationId, spans, threadId, voice, true, direct);
        const all = await withEveryPart(
          this.deps,
          (...a) => this.execute(...a),
          first,
          asked,
          sessionId,
          scope,
          correlationId,
          spans,
          threadId,
          Boolean(voice),
        );
        if (pointed && all.answer) return { ...all, answer: saysWhichGroup(all.answer, pointed.group) };
        const tookTop = topRow && all.answer && all.resolvedCustomerName?.toLowerCase() === topRow.name.toLowerCase();
        if (tookTop) picked = topRow.name;
        return tookTop && all.answer ? { ...all, answer: startsWithTheTopRow(all.answer, topRow) } : all;
      } catch (e) {
        const message = (e as Error)?.message ?? String(e);
        this.logger.error(`pipeline failed [${correlationId}]: ${message}`);
        // the stage that threw, with its running time; a failure outside every timed stage has its stage guessed from how far the turn got
        const at = failedStage(e);
        const reached = new Set(spans.map((s) => s.stage));
        const guessed: StageSpan['stage'] = reached.has('tool') ? 'answer_gen' : reached.has('classify') ? 'tool' : 'classify';
        spans.push({
          correlationId,
          stage: at?.stage ?? guessed,
          durationMs: at?.durationMs ?? 0,
          status: 'error',
          detail: failedDetail(e),
          startedAt: at?.startedAt ?? Date.now(),
        });
        return {
          outcome: 'error',
          answer: say("I can't reach the data right now. Try again in a moment."),
          clarificationQuestion: null,
          clarificationOptions: [],
          asOf: null,
          intent: 'unsupported_request',
          tool: null,
          resolvedCustId: null,
          resolvedCustomerName: null,
          spans,
          llmCalls: [],
        };
      }
    });
    const after = this.stateStore.getOrCreate(sessionId, scope);
    // a pick resumes the question the follow-up was rewritten to, since the bare follow-up has nothing held to chart once the account is asked
    if (chartAsk.requested && after.pendingClarification?.expecting === 'customer')
      after.pendingClarification.originalText = rewritten ?? chartText;
    after.pickedAccount = picked;
    // what the rep was last shown to choose from, so a number given next is read against it, and an error shows nothing new
    if (result.outcome !== 'error') after.offeredOptions = result.clarificationOptions;
    this.stateStore.save(after);
    // the chart builders decide whether the figures can be drawn, and the chart is held for "chart that" and shown only when asked for
    const selected = selectChartType(
      result.outcome === 'answered' && isAnswerChart(result.answer?.chart) ? result.answer.chart : undefined,
      chartAsk.kind,
    );
    const candidate = selected.chart;
    // a small-talk reply has no figures to chart, and the held chart names the intent it came from
    after.pendingChart =
      candidate && result.intent !== CONVERSATION
        ? { chart: candidate, custId: result.resolvedCustId, account: result.resolvedCustomerName, intent: result.intent }
        : null;
    this.stateStore.save(after);
    let answer: GeneratedAnswer | null = result.answer
      ? { ...result.answer, chart: undefined, availableChart: chartAsk.requested ? undefined : candidate }
      : null;
    if (chartAsk.requested && candidate && answer) {
      const intro = chartIntro(candidate, selected.notice);
      // the chart stands in for the text of a one-part answer, and a question with more parts keeps every part with the chart under it
      const kept = ASKS_MORE.test(typed) ? { written: `${answer.written}\n\n${intro}`, spoken: `${answer.spoken} ${intro}` } : say(intro);
      answer = { ...answer, written: kept.written, spoken: kept.spoken, chart: candidate };
    }
    const opportunitySummary =
      opportunitiesAsked && ['revenue', 'portfolio', 'opportunity_total', 'customer_briefing', 'recommendation'].includes(result.intent);
    const explanationOnly = Boolean(voice) || (opportunitySummary && !ASKS_MORE.test(typed));
    const unavailable = explanationOnly && chartAsk.requested && !candidate && answer && result.outcome === 'answered';
    if (chartAsk.requested && !candidate && answer && result.outcome === 'answered') {
      const explanation = selected.notice || (opportunitySummary ? NO_OPPORTUNITY_CHART : NO_CHART);
      answer = explanationOnly
        ? { ...answer, ...say(explanation) }
        : { ...answer, written: `${answer.written}\n\n${explanation}`, spoken: `${answer.spoken} ${explanation}` };
    }
    if (answer?.tableSnapshots)
      answer = { ...answer, tableSnapshots: answer.tableSnapshots.map((source) => ({ ...source, tenantId: scope.tenantId })) };
    const delivered: PipelineResult = { ...result, outcome: unavailable ? 'unsupported' : result.outcome, answer, llmCalls: calls };
    delivered.backgroundLlmCalls = this.remember(sessionId, scope, voice?.said ?? text, delivered, Boolean(voice));
    return delivered;
  }

  private remember(
    sessionId: string,
    scope: PermissionScope,
    text: string,
    result: PipelineResult,
    spoken: boolean,
  ): Promise<LlmCall[]> | undefined {
    const state = this.stateStore.getOrCreate(sessionId, scope);
    rememberTurn(state, text, result);
    dropHeldPages(state, spoken);
    this.stateStore.save(state);
    const key = noteKey(sessionId, scope);
    if (this.noting.has(key) || !this.answers.llm.memoryNote || !noteDue(state)) return;
    // never awaited here, so the rep has the answer before the note is written
    const calls: LlmCall[] = [];
    const pending = watchLlmCalls(calls, () => refreshNote(this.answers.llm, state))
      .then(() => undefined)
      .catch((e: unknown) => this.logger.warn(`the conversation note was not refreshed: ${(e as Error)?.message ?? String(e)}`))
      .finally(() => this.noting.delete(key));
    this.noting.set(key, pending);
    return pending.then(() => calls);
  }

  // a typed question waits for a note still being written, since it starts from a copy of the conversation the note lands in
  async noteWritten(sessionId: string, scope: PermissionScope): Promise<void> {
    await this.noting.get(noteKey(sessionId, scope));
  }

  // the account open in the list is put in play for a typed question unless the words hold another account's whole name, which the classifier can drop
  async putInViewInPlay(sessionId: string, scope: PermissionScope, account: CustomerRef, text: string): Promise<void> {
    const named = await this.resolver.namesAnotherAccount(text, scope, account).catch(() => false);
    if (!named) this.putInPlay(sessionId, scope, account);
  }

  // the account open in the Accounts list is the account in play for the question typed with it, and an account the words name still replaces it
  putInPlay(sessionId: string, scope: PermissionScope, account: CustomerRef): void {
    const state = this.stateStore.getOrCreate(sessionId, scope);
    if (state.activeCustomer?.custId === account.custId) return;
    state.activeCustomer = account;
    this.stateStore.save(state);
  }

  // a spoken turn answered with no tool reaches no pipeline run, and a job the rep describes in it would be read by nothing
  heardInPassing(sessionId: string, scope: PermissionScope, rep: string, nudge: string): void {
    const state = this.stateStore.getOrCreate(sessionId, scope);
    withInPassing(state, rep, nudge);
    // and among the questions a trade question is read against, as a typed reply in passing is
    state.recentAsked = [...(state.recentAsked ?? []), rep].slice(-EARLIER_ASKED_KEPT);
    this.stateStore.save(state);
  }

  // a question asked outside the pipeline, held for the reply that fills it, unless one the pipeline asked is already waiting with its own offer
  holdQuestion(sessionId: string, scope: PermissionScope, pending: PendingClarification): boolean {
    const state = this.stateStore.getOrCreate(sessionId, scope);
    if (state.pendingClarification) return false;
    state.pendingClarification = pending;
    this.stateStore.save(state);
    return true;
  }

  continueChartQuestion(sessionId: string, scope: PermissionScope, words: string): boolean {
    const state = this.stateStore.peek(sessionId, scope);
    const pending = state?.pendingClarification;
    if (pending?.expecting !== 'customer' || !pending.originalText || !isChartClause(words)) return false;
    if (!pending.originalText.endsWith(words)) {
      pending.originalText += ` ${words}`;
      this.stateStore.save(state!);
    }
    return true;
  }

  private async execute(
    sessionId: string,
    scope: PermissionScope,
    text: string,
    correlationId: string,
    spans: StageSpan[],
    threadId?: string,
    voice?: VoiceTurn,
    stacking = false,
    direct?: DirectAsk,
  ): Promise<PipelineResult> {
    const { timed, mark, annotate } = stageRecorder(spans, correlationId);

    const out: TurnOutput = freshOutput();

    const state = this.stateStore.getOrCreate(sessionId, scope);
    // read before this turn joins them, so a trade follow-up is rewritten against what came before it and not against itself
    const earlierAsked = state.recentAsked ?? [];
    state.recentAsked = [...earlierAsked, text].slice(-EARLIER_ASKED_KEPT);
    await this.restoreCustomer(state, scope, threadId, mark);

    const ctx: TurnContext = {
      deps: this.deps,
      execute: (...a) => this.execute(...a),
      sessionId,
      scope,
      text,
      correlationId,
      spans,
      threadId,
      voice,
      stacking,
      state,
      earlierAsked,
      timed,
      mark,
      annotate,
      out,
    };
    for (const early of [accountSearch, answerWithoutTheModel, sourcesOrReading, nextBookPage, continuedAnswer]) {
      const r = await early(ctx);
      if (r) return r;
    }

    // a yes to "did you mean" names the one account offered, and read as a name it would be looked up as an account called "yes"
    const offered = state.pendingClarification;
    const byLabel =
      offered?.expecting === 'customer' && offered.originalText && (offered.candidates?.length ?? 0) > 0
        ? pickByLabel(text, offered.candidates ?? [], Boolean(voice))
        : null;
    const previous = state.turnNotes?.at(-1);
    // "I meant THHN GRN" after an item total corrects the item, not the account
    const correctsHeldItem = heldItemHint(text, state) !== null;
    const correction = !byLabel && !correctsHeldItem ? correctedName(repWords(text, voice)) : null;
    const knownCorrection = correction ? await this.resolver.knownAccount(correction, scope).catch(() => null) : null;
    const correctingAccount =
      correction &&
      (offered?.expecting === 'customer' ||
        (knownCorrection && knownCorrection.status !== 'none') ||
        (state.activeCustomer && /\bnot\b/i.test(text) && text.toLowerCase().includes(state.activeCustomer.name.toLowerCase())) ||
        namesInTheWords(text).some((name) => name.toLowerCase() === correction.toLowerCase()));
    const correctionQuestion =
      correctingAccount && !offered && previous && state.lastIntent && NEEDS_AN_ACCOUNT.has(state.lastIntent) ? previous.asked : null;
    // the rejected name must not enter comparison or whole-name matching later in this turn
    if (correctingAccount && correction) ctx.text = text = correction;
    const corrected = correctingAccount ? await this.resolver.resolve(correction, scope, 'text').catch(() => null) : null;
    const confirmedName =
      offered?.expecting === 'customer' && offered.originalText && offered.candidates?.length === 1 && acceptsFollowUp(text)
        ? optionName(offered.candidates[0])
        : byLabel
          ? optionName(byLabel)
          : corrected?.status === 'resolved' && corrected.customer
            ? corrected.customer.name
            : correctingAccount
              ? correction
              : null;
    // a pick from what a bare account name was offered is the question about that account, and the offer lasts one turn
    const optionPicked = offered?.expecting === 'intent' && state.activeCustomer ? accountOptionIn(text) : null;
    if (offered?.expecting === 'intent') state.pendingClarification = null;
    // the qualifier lasts one turn, and a reply that picks neither reading is a new question
    const qualifierAccount = offered?.expecting === 'qualifier' && offered.originalText ? state.activeCustomer : null;
    const qualifierChoice = qualifierAccount ? readQualifierChoice(repWords(text, voice), qualifierAccount.name) : null;
    if (offered?.expecting === 'qualifier' && !qualifierChoice) state.pendingClarification = null;
    // asked where the brief's saving comes from or whether to look up incentives, a reply that chooses resumes the brief, and any other is a new question
    const briefAsked = offered?.expecting === 'saving_source' || offered?.expecting === 'incentive_lookup' ? offered.expecting : null;
    const briefFor = briefAsked && offered?.originalText && !direct ? state.activeCustomer : null;
    // the payback asks the same saving question as the brief, and the reply resumes whichever asked it
    const resumed = offered?.resume ?? 'visit_brief';
    if (briefAsked) state.pendingClarification = null;
    const briefChosen = briefFor
      ? await timed('classify', 'ok', () => {
          const said = repWords(text, voice) || text;
          return briefAsked === 'saving_source'
            ? savingSourceChosen(this.deps.answers.llm, state, briefFor.custId, said)
            : incentiveLookupChosen(this.deps.answers.llm, state, briefFor.custId, said);
        })
      : null;
    if (briefChosen && briefFor)
      mark(
        'classify',
        'ok',
        `the rep answered ${briefChosen} to ${briefAsked === 'saving_source' ? 'where the saving comes from' : 'looking up incentives'}, so the ${resumed === 'money_case' ? 'payback' : 'brief'} for ${briefFor.name} was resumed`,
      );
    if (direct) mark('classify', 'ok', `a ${direct.ask.intent} button pressed for ${direct.account}, taken with no classifier call`);
    const accepted = direct
      ? [direct.ask]
      : briefChosen
        ? [{ intent: resumed }]
        : optionPicked
          ? [optionPicked]
          : !confirmedName && state.pendingFollowUp?.length && acceptsFollowUp(text)
            ? state.pendingFollowUp
            : null;
    // the goal question lasts one turn, and a reply that is not a goal is a new question
    const goalOffered = offered?.expecting === 'goal';
    if (goalOffered) state.pendingClarification = null;
    const repSaid = repWords(text, voice);
    // asked what Nudge would do in their place, the rep has declined to pick, as "you pick" does
    const goalDeclined =
      goalOffered && Boolean(repSaid) && planGoalIn(repSaid) === null && (skipsTheGoal(repSaid) || asksWhatYouWouldDo(repSaid));
    const goalReply = !repSaid
      ? null
      : goalOffered
        ? (planGoalReply(repSaid) ?? (goalDeclined ? PLAN_DEFAULT_GOAL : null))
        : state.planShown
          ? switchesPlanGoal(repSaid)
          : !offered
            ? lateGoalLabel(repSaid, state.activeCustomer !== null && state.activeCustomer.name !== state.pickedAccount)
            : null;
    const goalPicked = goalReply && (isGoalLabel(repSaid) || !(await namesAnAccount(this.deps, repSaid, scope))) ? goalReply : null;
    const planAsked = !accepted && !goalPicked && asksForAPlan(repSaid) && !(await namesAnAccount(this.deps, repSaid, scope));
    const planGoal = goalPicked ?? (planAsked ? planGoalIn(repSaid) : null);
    const planGoalTaken = goalDeclined && goalPicked === PLAN_DEFAULT_GOAL;
    if (planAsked || planGoal) state.pendingClarification = null;
    if (planAsked && !planGoal) {
      const goalQuestion = asksWhatIsPlanned(repSaid) ? NO_CALENDAR_GOAL_QUESTION : PLAN_GOAL_QUESTION;
      state.pendingClarification = { question: goalQuestion, expecting: 'goal', candidates: PLAN_GOAL_LABELS };
      state.clarifyStreak = 0;
      this.stateStore.save(state);
      mark('classify', 'ok', 'asked for a plan for the week with no goal named, so the goal was asked with no classifier call');
      return {
        outcome: 'clarify',
        answer: null,
        clarificationQuestion: goalQuestion,
        clarificationOptions: PLAN_GOAL_LABELS,
        asOf: null,
        intent: 'portfolio',
        tool: null,
        resolvedCustId: null,
        resolvedCustomerName: null,
        spans,
        llmCalls: [],
      };
    }
    const planHint = planGoal ? weekPlanHint(planGoal) : null;
    if (planHint) mark('classify', 'ok', `a plan for the week to ${planGoal}, read from the words with no classifier call`);
    const freshItem = !accepted && !correctingAccount && !direct && !planHint ? accountItemTotalHint(text) : null;
    const heldItem =
      !accepted && !correctingAccount && !direct && !planHint && !freshItem && (!offered || offered.expecting === 'product')
        ? heldItemHint(text, state)
        : null;
    const itemHint = freshItem ?? heldItem;
    if (itemHint) {
      const e = itemHint.entities;
      mark(
        'classify',
        'ok',
        `${freshItem ? 'an item total for an account number' : 'a follow-up on the item total just answered'}, item "${e.itemCode ?? e.itemQuery}", read from the words with no classifier call`,
      );
    }
    // the model call it skips is four to five seconds of a short answer
    const readable = !accepted && !voice && !state.pendingClarification && !planHint && !itemHint;
    const bookQuotes = readable ? await bookQuotesHint(this.deps, text) : null;
    const inPlayForGoal =
      readable && !offered && !state.planShown && state.activeCustomer && state.activeCustomer.name !== state.pickedAccount
        ? state.activeCustomer.name
        : null;
    const goalHint = accountGoalHint(text, inPlayForGoal);
    if (goalHint)
      mark('classify', 'ok', `a goal label with ${inPlayForGoal} in play, read as its ${goalHint.intent} whispers with no classifier call`);
    const quotesHint = planHint ?? bookQuotes ?? goalHint ?? (readable ? await accountQuotesHint(this.deps, text, state, scope) : null);
    // marked before the classify step, since the routing line written after it lands on whichever stage reported last
    if (quotesHint && !planHint && !goalHint) {
      mark(
        'classify',
        'ok',
        bookQuotes
          ? 'open quotes asked across the book, read from the words with no classifier call'
          : `open quotes asked for ${quotesHint.entities.customerName}, read from the words with no classifier call`,
      );
    }
    let turn = correctionQuestion
      ? await timed('classify', 'ok', () => this.classifier.classify(correctionQuestion, { ...state, activeCustomer: null }))
      : accepted
        ? await timed('classify', 'ok', () =>
            this.classifier.forFollowUp(accepted[0], state, direct?.account ?? (briefChosen ? briefFor?.name : undefined)),
          )
        : await timed('classify', 'ok', () =>
            this.classifier.classify(text, state, itemHint ?? planHint ?? voice?.hint ?? quotesHint ?? undefined),
          );
    if (
      !confirmedName &&
      !correctingAccount &&
      turn.classification.intent === 'unsupported_request' &&
      turn.classification.greetingOnly === true
    ) {
      mark('classify', 'ok', 'the classifier recognized a standalone greeting, answered with suggested starter questions');
      return greetingAnswer(ctx);
    }
    if (correctingAccount && correction) {
      turn = {
        ...turn,
        customerName: correction,
        classification: { ...turn.classification, entities: { ...turn.classification.entities, customerName: correction } },
      };
      mark('classify', 'ok', `used the corrected account "${correction}"${correctionQuestion ? ' with the preceding question' : ''}`);
    }

    // asked which of several, a reply naming none of them is not a pick, and the model would take the first offered
    const offeredNames = state.pendingClarification?.expecting === 'customer' ? (state.pendingClarification.candidates ?? []) : [];
    if (!confirmedName && offeredNames.length > 1 && turn.customerName && !choseCandidate(text, turn.customerName, offeredNames)) {
      mark('classify', 'ok', `"${text}" names none of the accounts offered, so "${turn.customerName}" is not taken as the pick`);
      turn = {
        ...turn,
        customerName: null,
        classification: { ...turn.classification, entities: { ...turn.classification.entities, customerName: null } },
      };
    }

    // the model reads "tell me about 10046" as a product or a stranger to look up, and the number is one of their accounts
    const numberAsked =
      !accepted &&
      !state.pendingClarification &&
      !turn.customerName &&
      ['research', 'industry_knowledge'].includes(turn.classification.intent)
        ? numberAskedAbout(text)
        : null;
    const numbered = numberAsked ? await this.resolver.accountNumbered(numberAsked, scope).catch(() => null) : null;
    if (numberAsked && numbered) {
      const named = numbered.accountNumber ? `${numbered.name} (account ${numbered.accountNumber})` : numbered.name;
      turn = {
        ...turn,
        customerName: named,
        classification: {
          ...turn.classification,
          intent: 'customer_briefing',
          entities: { ...turn.classification.entities, customerName: named },
        },
      };
      mark('classify', 'ok', `${numberAsked} is the number of ${numbered.name}, one of their accounts, so it was briefed, not looked up`);
    }

    // the model hands back the account in play when a rep names a company outside the book, which would answer about the wrong company
    const inPlay = state.activeCustomer;
    const said = repWords(text, voice);
    // out loud the spoken model's pick is read again without the account in play, holding the name the rep said
    const unheld = (named: string): VoiceTurn['hint'] =>
      voice?.hint ? { ...voice.hint, entities: { ...voice.hint.entities, customerName: named } } : undefined;
    const leftInPlay =
      !!said && !accepted && !state.pendingClarification && inPlay && turn.customerName === inPlay.name && !mentionsName(said, inPlay.name);
    const oneAccount =
      NEEDS_AN_ACCOUNT.has(turn.classification.intent) ||
      turn.classification.intent === 'recommendation' ||
      turn.classification.intent === 'clarification_required';
    // the model reads "EMCOR / CTSI" as EMCOR when EMCOR is in play, though the words name another company
    const joined =
      !leftInPlay && !!said && !accepted && !state.pendingClarification && inPlay && oneAccount ? nameJoinedTo(said, inPlay.name) : null;
    const newCompany = leftInPlay && oneAccount ? companyNamedIn(said) : joined;
    // an account named like a person has no company word to catch, and the model reads it as someone at the account in play
    const aboutOne = oneAccount || turn.classification.intent === 'research';
    // one word shared with the account in play, as ADVANCED in two account names, is not naming it, so only its whole name typed keeps it
    const handedBack =
      !!said &&
      !accepted &&
      !state.pendingClarification &&
      inPlay &&
      turn.customerName === inPlay.name &&
      !said.toLowerCase().includes(inPlay.name.toLowerCase());
    const namedWhole =
      inPlay && handedBack && aboutOne && !newCompany ? await this.resolver.accountNamedIn(said, scope).catch(() => null) : null;
    if (inPlay && namedWhole && namedWhole.custId !== inPlay.custId) {
      const again = await timed('classify', 'ok', () =>
        this.classifier.classify(text, { ...state, activeCustomer: null }, unheld(namedWhole.name)),
      );
      turn = {
        ...again,
        customerName: namedWhole.name,
        classification: { ...again.classification, entities: { ...again.classification.entities, customerName: namedWhole.name } },
      };
      mark('classify', 'ok', `"${namedWhole.name}" was named whole in place of ${inPlay.name}, the account in play`);
    }
    const theirOwn = newCompany ? await this.tools.distributorName().catch(() => null) : null;
    let outsideTheBook: string | null = null;
    if (inPlay && newCompany && !(theirOwn && namesTheDistributor(newCompany, theirOwn)) && !(await isAGroup(this.deps, newCompany))) {
      const found = await this.resolver.resolve(newCompany, scope, voice ? 'voice' : 'text').catch(() => null);
      if (found && found.status !== 'none') {
        turn = { ...turn, customerName: newCompany };
        mark('classify', 'ok', `"${newCompany}" was named in place of ${inPlay.name}, the account in play`);
      } else if (!joined || !(await this.resolver.accountNamedIn(said, scope).catch(() => null))) {
        turn = await timed('classify', 'ok', () => this.classifier.classify(text, { ...state, activeCustomer: null }, unheld(newCompany)));
        outsideTheBook = newCompany;
        mark('classify', 'ok', `"${newCompany}" is not one of their accounts, so the question was read without ${inPlay.name} in play`);
      }
    }
    // with nothing in play the model names nobody for an unknown company, or names it and asks which account, and neither says it is outside the book
    const askedAnyway = turn.classification.intent === 'clarification_required' && !!turn.customerName;
    const typedWhole = turn.customerName && said.toLowerCase().includes(turn.customerName.toLowerCase()) ? turn.customerName : null;
    const unnamed =
      !!said && !accepted && !confirmedName && !state.pendingClarification && !inPlay && (!turn.customerName || askedAnyway) && oneAccount
        ? (typedWhole ?? companyNamedIn(said))
        : null;
    if (unnamed && (await outsideTheirBook(this.deps, unnamed, scope))) {
      outsideTheBook = unnamed;
      mark('classify', 'ok', `"${unnamed}" is not one of their accounts and nothing of theirs is near it`);
    }
    const heldOutside = state.outsideCompany ?? null;
    state.outsideCompany = null;
    const heldTrade = state.tradeAsked ?? null;
    state.tradeAsked = null;
    // a name the model carried from earlier in the conversation is not one the rep said, so "them" still means the company just answered about
    const saidName = turn.customerName && mentionsName(text, turn.customerName) ? turn.customerName : null;
    const stillOutside =
      heldOutside && !outsideTheBook && !accepted && !confirmedName && !state.activeCustomer && !state.pendingClarification
        ? saidName
          ? sharesAName(saidName, heldOutside) &&
            (await this.resolver.resolve(saidName, scope, voice ? 'voice' : 'text').catch(() => null))?.status !== 'resolved'
          : meansTheCompany(text, heldOutside)
        : false;
    const carried = stillOutside ? heldOutside : null;
    // "which products are a good fit" straight after a trade answer asks about the trade's subject, not the account left in play
    if (
      heldTrade &&
      !accepted &&
      !state.pendingClarification &&
      TRADE_FOLLOWS_ON.has(turn.classification.intent) &&
      FITS_THE_TRADE.test(text) &&
      !ABOUT_THEM.test(text) &&
      !NAMES_THEIR_FIGURES.test(text) &&
      !saidName
    ) {
      turn = { ...turn, classification: { ...turn.classification, intent: 'industry_knowledge' } };
      mark(
        'classify',
        'ok',
        `the words ask what fits straight after the trade answer on "${heldTrade}" and name nothing of the account's, so the trade goes on`,
      );
    }
    // a payback with no account in play and none named has no job of theirs to work from, and one about an account is settled by its own turn
    if (turn.classification.intent === 'money_case' && !state.activeCustomer && !turn.customerName) {
      turn = { ...turn, classification: { ...turn.classification, intent: 'industry_knowledge' } };
      mark('classify', 'ok', 'a payback was asked with no account in play, so the trade answers it');
    }
    // with no account in play and none named there's no maker of theirs to beat, so makers compared are looked up, or the trade answers with no subject to look up
    if (turn.classification.intent === 'against_incumbent' && !state.activeCustomer && !turn.customerName) {
      const looked = turn.classification.researchSubject ? 'research' : 'industry_knowledge';
      turn = { ...turn, classification: { ...turn.classification, intent: looked } };
      mark('classify', 'ok', `makers were compared with no account in play, so it went to ${looked}`);
    }
    const heldGroup = state.bookGroup ?? null;
    state.bookGroup = null;

    let resuming = state.pendingClarification;
    // a product picked is the slot filled, since the account in play is carried into every reading and would hide it
    const productPicked = resuming?.expecting === 'product' ? (turn.itemQuery ?? turn.itemCode) : null;
    // an account picked from the list or named whole answers which customer, though the classifier read no name in the reply
    const asksWhich = resuming?.expecting === 'customer' && !turn.customerName;
    const picks = asksWhich ? this.resolver.selectedAccounts(scope) : [];
    const accountGiven = !asksWhich
      ? null
      : picks.length === 1
        ? picks[0]
        : await this.resolver.accountNamedIn(text, scope).catch(() => null);
    if (accountGiven) turn = { ...turn, customerName: accountGiven.name };
    const filled =
      productPicked ??
      turn.customerName ??
      turn.invoiceNumber ??
      turn.itemCode ??
      turn.itemQuery ??
      turn.classification.researchSite ??
      null;
    const original = resuming?.originalText ?? null;
    // the brief is read again from the words that asked for it, since the reply only answered the question asked before it
    let askedText = correctionQuestion ?? (briefChosen && briefFor ? (offered?.originalText ?? text) : text);
    const siteReply = !accepted && resuming?.expecting === 'site' && looksLikeSiteReply(text) ? siteFromReply(text) : null;
    // read before the slot fill and not through it
    let sourceChosen: SourceChoice | null = null;
    // a yes to looking a company up on the web is the published record chosen, read again from the question held
    const webPicked = resuming?.expecting === 'customer' && resuming.orWeb && readSourceChoice(text) === 'published';
    if (!accepted && original && resuming && (resuming.expecting === 'source' || resuming.expecting === 'web_lookup' || webPicked)) {
      sourceChosen =
        resuming.expecting === 'source'
          ? readSourceChoice(text)
          : webPicked || saysYesToTheWeb(repWords(text, voice) || text)
            ? 'published'
            : null;
      if (sourceChosen) {
        const read = await timed('classify', 'ok', () => this.classifier.classify(original, state));
        const held = resuming.orWeb ?? resuming.candidates?.[0] ?? read.customerName;
        const asked = resuming.reading;
        const again = asked
          ? {
              ...read,
              classification: {
                ...read.classification,
                researchNeeds: asked.needs ?? read.classification.researchNeeds,
                researchSite: asked.site ?? read.classification.researchSite,
              },
            }
          : read;
        turn = turnForSourceChoice(again, sourceChosen, held, resuming.several ?? null);
        askedText = original;
        // the figures of several accounts ask which one next, and that pick resumes a briefing, so words that read as the trade are not taken as a trade question
        if (resuming.several && sourceChosen === 'figures') resuming = { ...resuming, originalText: `brief me on ${resuming.several}` };
        annotate(`resumed "${original}" against ${sourceChosen === 'figures' ? 'their own figures' : 'the published record'}`);
      }
    }
    let qualified: QualifierChoice | null = null;
    let qualifierProduct: string | null = null;
    if (!accepted && original && resuming?.expecting === 'qualifier' && qualifierChoice && qualifierAccount) {
      const general = qualifierChoice === 'general';
      qualifierProduct = resuming.candidates?.[0] ?? null;
      const named = qualifierProduct ? withTheProductNamed(original, qualifierProduct) : original;
      const again = await timed('classify', 'ok', () =>
        this.classifier.classify(named, general ? { ...state, activeCustomer: null } : state),
      );
      turn = turnForQualifier(again, qualifierChoice, qualifierAccount.name, qualifierProduct ?? original);
      askedText = named;
      qualified = qualifierChoice;
      state.pendingClarification = null;
      resuming = null;
      annotate(`resumed "${original}" ${general ? 'in general, with no account' : `for ${qualifierAccount.name}`}`);
    }
    const quoteOrderChosen = !accepted && original && resuming?.expecting === 'quote_order' ? quoteOrderIn(text) : null;
    if (original && quoteOrderChosen) {
      const again = await timed('classify', 'ok', () => this.classifier.classify(original, state));
      turn = { ...again, customerName: resuming?.candidates?.[0] ?? again.customerName };
      askedText = `${original} ${quoteOrderChosen} first`;
      annotate(`resumed "${original}" with the ${quoteOrderChosen} quotes first`);
    }
    const bookPicked =
      !accepted && original && resuming?.expecting === 'customer' && resuming.question === BOOK_PICK_QUESTION && picksAcrossTheBook(text);
    if (bookPicked) {
      turn = {
        ...turn,
        customerName: null,
        classification: {
          ...turn.classification,
          intent: 'portfolio',
          portfolioView: 'call_first',
          requiresClarification: false,
          unsupportedTopic: null,
          entities: { ...turn.classification.entities, customerName: null },
        },
      };
      askedText = original;
      annotate(`resumed "${original}" across the book, as the accounts to call first`);
    }
    // a free reply matching no product offered and filling no slot is read by the small model against the options, and an option it picks is taken as tapped
    if (
      !accepted &&
      original &&
      resuming?.expecting === 'product' &&
      (resuming.candidates?.length ?? 0) > 0 &&
      productPickedIn(resuming, text) === null &&
      siteReply === null &&
      confirmedName === null &&
      // the classifier reads "All of them" as item words, which name no option
      (filled === productPicked || !isSlotFillReply(text, filled))
    ) {
      const read = await this.readReply(text, resuming.candidates ?? [], null, timed);
      // a total the classifier read naming an item that shares no word with the one category picked asks about that item, as "how much thhn" over Wire/Cable
      const ownItem = turn.classification.entities.itemTotal === true ? (turn.itemCode ?? turn.itemQuery) : null;
      const wordsOf = (s: string): string[] =>
        s
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((w) => w.length > 2);
      const itemApart =
        read.option !== null &&
        read.option !== ALL_OFFERED &&
        ownItem !== null &&
        !wordsOf(ownItem).some((w) => wordsOf(read.option!).includes(w));
      annotate(
        itemApart
          ? `the small model read "${text}" as the option "${read.option}", but it totals ${ownItem}, which is none of it, so no option was taken`
          : read.option
            ? `the small model read "${text}" as the option "${read.option}"`
            : `the small model read "${text}" as none of the ${resuming.candidates?.length} options`,
      );
      if (read.option && !itemApart) ctx.text = text = read.option;
    }
    // a product offered and picked fills the slot whatever the classifier read in its words
    const productOffered = productPickedIn(resuming, text) !== null;
    const plainWords = (s: string): string => s.replace(/[^A-Za-z0-9']+/g, ' ');
    const slotFilled =
      siteReply !== null ||
      confirmedName !== null ||
      productOffered ||
      isSlotFillReply(text, filled) ||
      (accountGiven !== null && isSlotFillReply(plainWords(text), plainWords(accountGiven.name)));
    // "none of those, I want RTK" names the account the held question was asked of, though its other words fill no slot
    const declined =
      !slotFilled &&
      resuming?.expecting === 'customer' &&
      (resuming.candidates?.length ?? 0) > 0 &&
      !!turn.customerName &&
      turnsDownTheOffer(text);
    if (!accepted && !sourceChosen && !qualified && !quoteOrderChosen && !bookPicked && original && (slotFilled || declined)) {
      const reply = turn;
      // out loud the tool the spoken model reached for is the reading, and the typed model reads the bare original as needing an account it has just been given
      const again = await timed('classify', 'ok', () =>
        this.classifier.classify(original, state, correctingAccount ? undefined : voice?.hint),
      );
      // a reply the classifier reads as another intent from the held question is a new question, and answered as one
      if (slotFilled || again.classification.intent === reply.classification.intent) {
        // the slot the rep just gave lives in the reply and never in the question being resumed, which named an account since turned down
        turn = {
          ...again,
          customerName: confirmedName ?? (declined ? reply.customerName : null) ?? again.customerName ?? reply.customerName,
          invoiceNumber: again.invoiceNumber ?? reply.invoiceNumber,
          // the product picked replaces the words that matched several, which the question read again still holds
          itemCode: productPicked ? reply.itemCode : (again.itemCode ?? reply.itemCode),
          itemQuery: productPicked ? reply.itemQuery : (again.itemQuery ?? reply.itemQuery),
          classification: {
            ...again.classification,
            researchSite: again.classification.researchSite ?? reply.classification.researchSite ?? siteReply,
          },
        };
        askedText = original;
        annotate(`resumed "${original}" now that ${filled} is known`);
      }
    }

    // "give me a list of customer" reads to the classifier as a list about one customer, so it asks it back, when the whole book is what was meant
    if (asksForTheBook(text) && turn.classification.intent === 'clarification_required') {
      mark('classify', 'ok', 'a list of accounts, read from the words rather than left as a question');
      turn.classification = { ...turn.classification, intent: 'portfolio', portfolioView: 'assignments', requiresClarification: false };
    }

    // out loud only what the rep said can overrule the tool the spoken model picked, so with nothing heard its pick stands
    const ownWords = !voice ? askedText : !voice.heard ? '' : askedText === text && text.startsWith(voice.heard) ? voice.heard : askedText;

    // the model can send a figure asked of one of their accounts to research, which then asks figures or published of a question that already chose
    const researched = turn.classification.intent === 'research' ? (turn.classification.researchSubject ?? null) : null;
    const figureAsked = NAMES_THEIR_FIGURES.test(ownWords) && !asksForPublished(ownWords) && !asksWhyTheyStopped(ownWords);
    // "brief me on" chose their figures too, and the model reads it as research when the account is a company it knows
    const briefingAsked = !figureAsked && ASKS_A_BRIEFING.test(ownWords) && !asksForPublished(ownWords);
    if (researched && sourceChosen === null && briefingAsked) {
      const known = productSubject(researched) ? null : await this.resolver.knownAccountOrNone(researched, scope);
      if (known?.customer && known.status !== 'no_figures') {
        mark('classify', 'ok', `"${known.customer.name}" is one of their accounts and the words ask for a briefing, so theirs was read`);
        turn = turnForSourceChoice(turn, 'figures', known.customer.name);
        turn.classification = {
          ...turn.classification,
          recommendedTool: 'GetCustomerBriefing',
          requiresClarification: false,
          clarificationQuestion: null,
          entities: { ...turn.classification.entities, customerName: known.customer.name },
        };
      }
    }
    // their other distributors are in nobody's data but they read as something published, so one of their accounts gets the line saying so
    const distributorsAsked = asksTheirDistributors(ownWords);
    if (researched && sourceChosen === null && distributorsAsked) {
      const known = productSubject(researched) ? null : await this.resolver.knownAccountOrNone(researched, scope);
      if (known?.customer && known.status !== 'no_figures') {
        mark(
          'classify',
          'ok',
          `"${known.customer.name}" is one of their accounts and its other distributors aren't held, so its Revenue whispers were read`,
        );
        turn.classification = {
          ...turn.classification,
          intent: 'revenue',
          recommendedTool: 'GetWhispersByCategory',
          requiresClarification: false,
          clarificationQuestion: null,
          entities: { ...turn.classification.entities, customerName: known.customer.name },
        };
        turn.customerName = known.customer.name;
      }
    }
    if (researched && sourceChosen === null && figureAsked && !distributorsAsked) {
      const known = productSubject(researched) ? null : await this.resolver.knownAccountOrNone(researched, scope);
      if (known?.customer && known.status !== 'no_figures') {
        mark(
          'classify',
          'ok',
          `"${known.customer.name}" is one of their accounts and the words ask for its figures, so they were read rather than searched for`,
        );
        const focus = /\borders?\b/i.test(ownWords)
          ? 'orders'
          : /\bmargins?\b|\bgross\s+profit\b/i.test(ownWords)
            ? 'margin'
            : turn.classification.focus;
        turn.classification = {
          ...turn.classification,
          intent: 'revenue_facts',
          focus,
          recommendedTool: 'GetRevenueSummary',
          requiresClarification: false,
          clarificationQuestion: null,
          entities: { ...turn.classification.entities, customerName: known.customer.name },
        };
        turn.customerName = known.customer.name;
      }
    }

    if (turn.classification.intent === 'product_groups' && ASKS_TO_BUY_MORE.test(ownWords)) {
      mark('classify', 'ok', 'asked what they should buy more of, which is what to push rather than every group they buy nothing in');
      turn.classification = { ...turn.classification, intent: 'recommendation', recommendedTool: null, requiresClarification: false };
    }

    const readAsTheMonth = ['customer_briefing', 'monthly', 'period_sales'].includes(turn.classification.intent);
    if (readAsTheMonth && ASKS_FOR_MONTHLY_WHISPERS.test(ownWords)) {
      mark('classify', 'ok', 'asked for monthly concerns, which the monthly answer holds as the month figures and the Monthly feed');
      turn.classification = {
        ...turn.classification,
        intent: 'monthly',
        recommendedTool: 'GetPeriodSales',
        requiresClarification: false,
      };
    }

    // the model can write the account itself into the item slot of "how much have I sold <account>", which then searches its items for its own name
    const oneSpaced = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim();
    const itemSlot = turn.classification.intent === 'order_history' && !turn.itemCode ? turn.itemQuery : null;
    const slotIsTheAccount = Boolean(itemSlot && turn.customerName && oneSpaced(turn.customerName) === oneSpaced(itemSlot));
    const slotAccount =
      itemSlot && !turn.customerName ? ((await this.resolver.knownAccount(itemSlot, scope).catch(() => null))?.customer ?? null) : null;
    // the account in play written into the account slot leaves another account the rep typed in the item slot, and a name two accounts share asks which
    const letters = (s: string): string =>
      s
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const inheritedName = Boolean(turn.customerName && letters(turn.customerName) === letters(state.activeCustomer?.name ?? ''));
    const slotNamesAccounts =
      itemSlot && inheritedName && !slotIsTheAccount
        ? await this.resolver
            .knownAccount(itemSlot, scope)
            .then((r) => [...(r.customer ? [r.customer] : []), ...(r.candidates ?? [])].some((a) => letters(a.name) === letters(itemSlot)))
            .catch(() => false)
        : false;
    const accountInSlot = slotIsTheAccount
      ? turn.customerName
      : slotNamesAccounts
        ? itemSlot
        : slotAccount && oneSpaced(slotAccount.name) === oneSpaced(itemSlot ?? '')
          ? slotAccount.name
          : null;
    if (accountInSlot) {
      mark('classify', 'ok', `the item read is the account ${accountInSlot} itself, so its own sales were read`);
      turn.customerName = accountInSlot;
      turn.itemQuery = null;
      turn.classification = {
        ...turn.classification,
        intent: 'revenue_facts',
        recommendedTool: 'GetRevenueSummary',
        requiresClarification: false,
        entities: { ...turn.classification.entities, customerName: accountInSlot, itemQuery: null, itemTotal: false },
      };
    }

    // order history naming nothing ("how much have I sold <account>") goes to the reader, except after this account's item total, whose item is held
    const itemHeld =
      heldItemsFor(state) !== null && (!turn.customerName || oneSpaced(turn.customerName) === oneSpaced(state.activeCustomer?.name ?? ''));
    const namesNoLine =
      turn.classification.intent === 'order_history' &&
      !itemHeld &&
      !turn.itemCode &&
      !turn.itemQuery &&
      !turn.invoiceNumber &&
      !turn.latestInvoice;
    const readAs =
      namesNoLine && ownWords ? await this.readReply(ownWords, [ITEM_OR_INVOICE_READING, ACCOUNT_SALES_READING], null, timed) : null;
    if (readAs?.option === ACCOUNT_SALES_READING) {
      mark('classify', 'ok', `order history naming no item or invoice, read by the small model as what they bought in total`);
      turn.classification = {
        ...turn.classification,
        intent: 'revenue_facts',
        recommendedTool: 'GetRevenueSummary',
        requiresClarification: false,
        entities: { ...turn.classification.entities, itemTotal: false },
      };
    }

    if (turn.classification.intent === 'revenue' && asksTheRevenueFigure(ownWords)) {
      mark(
        'classify',
        'ok',
        'the words ask for the revenue figure and name no opportunity, so the summary was read rather than the whispers',
      );
      turn.classification = {
        ...turn.classification,
        intent: 'revenue_facts',
        recommendedTool: 'GetRevenueSummary',
        requiresClarification: false,
      };
    }

    // "what period do those sales cover?" after the yearly figures asks their dates, which the model reads as a period it was never given
    const shown = state.activeCustomer;
    // the model writes one space where an account name is stored with two before its number
    const spacedAsOne = (s: string | undefined): string => (s ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
    const sameAccount = !turn.customerName || spacedAsOne(turn.customerName) === spacedAsOne(shown?.name);
    const totalShown = state.lastItemTotal ?? null;
    const totalJustGiven =
      state.lastIntent === 'order_history' && totalShown?.turn === (state.turnNo ?? 0) - 1 && totalShown.custId === shown?.custId;
    // straight after an item total the classifier reads the period question as item words, the total again or the yearly figures, so any reading is checked
    const datesOfWhatWasShown =
      totalJustGiven || (turn.classification.intent === 'clarification_required' && state.lastIntent === 'revenue_facts');
    let periodOfTotal: ConversationState['lastItemTotal'] = null;
    const lastAnswer =
      totalJustGiven && totalShown
        ? `${totalShown.covers} sales for ${shown?.name} ${totalPeriod(totalShown)}`
        : `the sales summary for ${shown?.name}`;
    // the small model reads period words the pattern misses; words naming a period ask for it unless they ask it of the figure ("is that current year?")
    const asksOfTheFigure = /\b(?:is|was|are|were|does|did|do)\s+(?:that|this|those|these|it|they)\b/i.test(ownWords);
    const anotherPeriod = !asksOfTheFigure && (namesDays(ownWords) || namesItemPeriod(ownWords) || namesAnyPeriod(ownWords));
    const datesAsked =
      datesOfWhatWasShown &&
      !anotherPeriod &&
      !!shown &&
      sameAccount &&
      (asksForDates(ownWords) || (ownWords.trim() !== '' && (await this.readReply(ownWords, [], lastAnswer, timed)).asksPeriod));
    if (datesAsked && shown) {
      periodOfTotal = totalJustGiven ? totalShown : null;
      mark(
        'classify',
        'ok',
        periodOfTotal
          ? `asked what period the ${periodOfTotal.covers} total just given for ${shown.name} covers, so its own period and date were said`
          : `asked what period the figures just given for ${shown.name} cover, so they were read again with their dates`,
      );
      turn.classification = {
        ...turn.classification,
        intent: periodOfTotal ? 'order_history' : 'revenue_facts',
        recommendedTool: periodOfTotal ? 'GetInvoiceOrSkuHistory' : 'GetRevenueSummary',
        requiresClarification: false,
        clarificationQuestion: null,
        entities: { ...turn.classification.entities, customerName: shown.name },
      };
      turn.customerName = shown.name;
    }

    // "what about the last 90 days?" straight after an item total asks the same items over those days, which the classifier reads as the account's own sales
    const namesNoItem = !turn.itemCode && !turn.itemQuery && !turn.invoiceNumber;
    const itemOfTotal =
      totalJustGiven && !datesAsked && sameAccount && namesNoItem && followsOn(askedText) && namesDays(askedText)
        ? totalShown?.asked
        : undefined;
    if (itemOfTotal && shown) {
      mark(
        'classify',
        'ok',
        `"${askedText}" asks the ${totalShown?.covers} total just given for ${shown.name} again over the period named`,
      );
      turn.classification = {
        ...turn.classification,
        intent: 'order_history',
        recommendedTool: 'GetInvoiceOrSkuHistory',
        requiresClarification: false,
        clarificationQuestion: null,
        entities: { ...turn.classification.entities, customerName: shown.name, itemTotal: true },
      };
      turn.customerName = shown.name;
    }

    // "and AMADA?" asks the turn before of another account, which the model can read as whatever that account has not had yet
    const before = !accepted && !resuming && !outsideTheBook && !itemOfTotal && followsOn(askedText) ? viewsOfTheTurnBefore(state) : null;
    const forAnother = before && turn.customerName && spacedAsOne(turn.customerName) !== spacedAsOne(before.account);
    const aboutAnAccount = NEEDS_AN_ACCOUNT.has(turn.classification.intent) || turn.classification.intent === 'clarification_required';
    if (before && forAnother && aboutAnAccount) {
      const [first, ...rest] = before.views;
      mark(
        'classify',
        'ok',
        `"${askedText}" asks what the turn before asked of ${before.account}, so the same was asked of ${turn.customerName}`,
      );
      turn.classification = {
        ...turn.classification,
        intent: first.intent,
        itemView: first.itemView,
        focus: first.focus,
        groupView: first.groupView,
        groupFilter: first.groupFilter,
        periodWindow: first.periodWindow,
        alsoAsked: rest.length > 0 ? rest : undefined,
        recommendedTool: null,
        requiresClarification: false,
        clarificationQuestion: null,
      };
    }

    // their rollup is a trailing twelve months, so it would answer year to date and a year the rep named with a different twelve months
    const annualIntent = turn.classification.intent === 'revenue_facts' || turn.classification.intent === 'revenue';
    if (
      annualIntent &&
      !asksTwoYears(askedText) &&
      (asksYearToDate(askedText) || yearNamed(askedText) !== null || wholeYearNamed(askedText) !== null || datesNamed(askedText).length > 0)
    ) {
      mark('classify', 'ok', 'a period counted off their monthly columns rather than taken from the trailing year');
      turn.classification = { ...turn.classification, intent: 'period_sales', requiresClarification: false };
    }

    // a period their columns can speak to is not asked back, since the model offers its own three windows first and drifts on which it does
    if (turn.classification.intent === 'clarification_required') {
      const askedPeriod = countedMonths(text) ?? monthsBeyondSeries(text);
      const finer = subMonthAsked(text) ?? (thisMonthAsked(text) ? 'this month' : null);
      const dated =
        datesNamed(text).length > 0 ||
        quartersAsked(text) !== null ||
        (asksForDates(text) && /\b(?:month|quarter)\b/i.test(text)) ||
        (asksAboutMargin(text) && /\b(?:last|this|previous)\s+(?:month|qtr|quarter)\b/i.test(text));
      // two years means both annual columns, so it goes to the rollup and the rest to the monthly read
      const to = asksTwoYears(text) ? 'revenue_facts' : askedPeriod || finer || dated ? 'period_sales' : null;
      if (to) {
        mark('classify', 'ok', `a period their figures can speak to, taken as ${to} rather than asked back`);
        turn.classification = { ...turn.classification, intent: to, requiresClarification: false };
      }
    }

    const gapAsk = buyingButNot(text);
    const lackingGroup = gapAsk?.lacking ?? null;
    if (gapAsk) {
      mark('classify', 'ok', `asked who buys ${gapAsk.have} and nothing in ${gapAsk.lacking}, read from the words as the group gap view`);
      turn.classification = {
        ...turn.classification,
        intent: 'portfolio',
        portfolioView: 'group_gap',
        requiresClarification: false,
        unsupportedTopic: null,
        entities: { ...turn.classification.entities, productName: gapAsk.have, customerName: null },
      };
      turn.customerName = null;
    }

    // the spoken model puts the group in the account slot, where it would be answered for an account whose name starts with the group's
    const slotGroup =
      !turn.classification.entities.productName && turn.customerName && picksAmongAccounts(text)
        ? await groupCalled(this.deps, turn.customerName)
        : null;
    const inGroup = turn.classification.entities.productName ?? slotGroup;
    const byShare =
      Boolean(inGroup) &&
      NEEDS_AN_ACCOUNT.has(turn.classification.intent) &&
      picksAmongAccounts(text) &&
      (slotGroup !== null || turn.customerName === null || !mentionsName(text, turn.customerName));
    if (byShare) {
      mark('classify', 'ok', `asked which account inside "${inGroup}", taken as their largest accounts in that group`);
      turn.classification = {
        ...turn.classification,
        intent: 'portfolio',
        portfolioView: 'group_leaders',
        requiresClarification: false,
        entities: { ...turn.classification.entities, productName: inGroup },
      };
      turn.customerName = null;
    }

    const leadersAsked = !byShare && turn.classification.intent === 'portfolio';
    const leadersIn = leadersAsked
      ? (accountsInGroup(text) ??
        productBeforeAccounts(text, await timed('resolve', 'ok', () => this.tools.customerTypes(scope).catch(() => [] as string[]))))
      : null;
    const leadersGroup = leadersIn
      ? ((await groupCalled(this.deps, leadersIn)) ?? ((await reachesAGroup(this.deps, leadersIn)) ? leadersIn : null))
      : null;
    if (leadersGroup) {
      mark('classify', 'ok', `asked for the accounts in "${leadersGroup}", taken as their largest accounts in that group`);
      turn.classification = {
        ...turn.classification,
        portfolioView: 'group_leaders',
        requiresClarification: false,
        unsupportedTopic: null,
        entities: { ...turn.classification.entities, productName: leadersGroup },
      };
      turn.customerName = null;
    }

    if (turn.classification.intent === 'revenue_facts' && turn.classification.focus !== 'orders' && asksOrderCountOrSize(text)) {
      mark('classify', 'ok', 'asked how many orders and how large, read from the words as the order figures');
      turn.classification = {
        ...turn.classification,
        focus: 'orders',
        alsoAsked: ASKS_ORDER_COST.test(text) ? [{ intent: 'revenue_facts', focus: 'profitability' }] : [],
      };
    }

    // open quotes are read from the words since no tool of the model's names them
    const quotesAsked = asksAboutQuotes(askedText) && !asksWhoToCallFirst(askedText);
    const quotesOwnCompany =
      quotesAsked && turn.customerName ? namesTheDistributor(turn.customerName, await this.tools.distributorName()) : false;
    const quotesOfOne =
      quotesAsked &&
      !quotesOwnCompany &&
      ((turn.customerName !== null && mentionsName(askedText, turn.customerName)) ||
        (ABOUT_THEM.test(askedText) && state.activeCustomer !== null));
    const quotesFollowOn =
      !quotesAsked &&
      state.activeCategory === 'Quotes' &&
      state.lastIntent === 'operations' &&
      state.activeCustomer !== null &&
      PICKS_FROM_THE_LIST.test(text) &&
      (turn.customerName === null || turn.customerName.trim().toLowerCase() === state.activeCustomer.name.trim().toLowerCase());
    if (quotesOfOne || quotesFollowOn) {
      mark('classify', 'ok', "asked for one account's open quotes, read from the words as its quote lines");
      turn.classification = { ...turn.classification, intent: 'operations', requiresClarification: false, unsupportedTopic: null };
    }

    const bookAsk = asksWhoToCallFirst(text)
      ? 'call_first'
      : quotesAsked && !quotesOfOne
        ? 'open_quotes'
        : asksWhoStoppedAGroup(text)
          ? 'group_stopped'
          : asksWhoStopped(text)
            ? 'stopped'
            : asksBookReturns(text)
              ? 'returns'
              : asksGrowingAtLowerMargin(text)
                ? 'margin_down'
                : asksWhoIsGrowing(text) && MANY_ACCOUNTS.test(text)
                  ? 'growth'
                  : asksByCustomerType(text)
                    ? 'type_mix'
                    : asksSalesDownOrdersUp(text)
                      ? 'orders_up_sales_down'
                      : asksOneOrder(text)
                        ? 'one_order'
                        : asksSalesBetween(text)
                          ? 'sales_between'
                          : asksBookBestSellers(text)
                            ? 'top_items'
                            : asksSmallestAccounts(text)
                              ? 'smallest'
                              : null;
    const ownCompany = bookAsk && turn.customerName ? namesTheDistributor(turn.customerName, await this.tools.distributorName()) : false;
    const typeInSlot =
      bookAsk && turn.customerName
        ? customerTypeIn(turn.customerName, await timed('resolve', 'ok', () => this.tools.customerTypes(scope))) !== null
        : false;
    if (bookAsk && (turn.customerName === null || ownCompany || typeInSlot || !mentionsName(text, turn.customerName))) {
      mark('classify', 'ok', `asked across the book, read from the words as the ${bookAsk} view`);
      turn.classification = {
        ...turn.classification,
        intent: 'portfolio',
        portfolioView: bookAsk,
        requiresClarification: false,
        unsupportedTopic: null,
      };
      turn.customerName = null;
    }

    // the model reads this as declines or as one account's revenue from run to run, so the words settle it and scopedToBook picks book or account
    if (!bookAsk && asksWhereLosing(text) && turn.classification.intent !== 'portfolio') {
      mark('classify', 'ok', 'asked where they lose business, read from the words as the declines view');
      turn.classification = {
        ...turn.classification,
        intent: 'portfolio',
        portfolioView: 'declines',
        requiresClarification: false,
        unsupportedTopic: null,
      };
    }

    // the rep's own distributor named is the whole book, never one account the words point at
    const ownNamed = turn.customerName ? namesTheDistributor(turn.customerName, await this.tools.distributorName()) : false;
    const bookTrendAsked =
      !planGoal && asksBookTrend(text) && (turn.customerName === null || ownNamed || !mentionsName(text, turn.customerName));
    if (bookTrendAsked) {
      mark('classify', 'ok', 'asked how the whole book is moving, read from the words as the year over year across their accounts');
      turn.classification = { ...turn.classification, intent: 'portfolio', requiresClarification: false, unsupportedTopic: null };
      turn.customerName = null;
    }

    const modelView = turn.classification.intent === 'portfolio' ? (turn.classification.portfolioView ?? 'largest') : null;
    const namedGroup = (turn.classification.entities.productName ?? '').trim();
    const realGroup =
      namedGroup.length > 0 && !/^(?:top\s+|largest\s+)?(?:product\s+)?(?:groups?|categor(?:y|ies)|lines?)$/i.test(namedGroup);
    const sizeless = modelView === null || modelView === 'largest' || modelView === 'assignments' || modelView === 'declines';
    const topAsk =
      asksTopAccounts(text) && sizeless && !realGroup && (turn.customerName === null || ownNamed || !mentionsName(text, turn.customerName));
    const sizeView = asksTopByProfit(text) ? 'largest_gp' : 'largest';
    // a window the words name ranks the largest over it, as the list of the largest does
    const sizeWindow = sizeView === 'largest' ? bookWindowFromText(text) : null;
    const top =
      topAsk && asksTheLargestAccount(text)
        ? ((await this.tools.runPortfolio({ scope, view: sizeView, window: sizeWindow })).entries[0]?.name ?? null)
        : null;
    const by =
      sizeView === 'largest_gp' ? 'by gross profit in the last 12 months' : sizeWindow ? `by sales in ${sizeWindow.label}` : 'by sales';
    const largest = top ? { name: top, by } : null;
    if (top) {
      // "prior 12-month growth" read as a period would serve one month alone, so the period read is kept only where a month, a quarter or year to date is named
      const calendar = datesNamed(text).length > 0 || windowFromText(text) !== null || asksYearToDate(text);
      const kept = turn.classification.intent === 'period_sales' ? calendar : NEEDS_AN_ACCOUNT.has(turn.classification.intent);
      const asked = kept ? turn.classification.intent : 'trend_facts';
      mark('classify', 'ok', `asked about the largest account, which is ${top}, answered as ${asked}`);
      turn.classification = {
        ...turn.classification,
        intent: asked,
        requiresClarification: false,
        unsupportedTopic: null,
        entities: { ...turn.classification.entities, customerName: top },
      };
      turn.customerName = top;
    } else if (topAsk) {
      mark('classify', 'ok', `asked for the top accounts by size, read from the words as the ${sizeView} view`);
      turn.classification = {
        ...turn.classification,
        intent: 'portfolio',
        portfolioView: sizeView,
        requiresClarification: false,
        unsupportedTopic: null,
      };
      turn.customerName = null;
    }

    // a product group's opportunities across the book are its wallet share whispers, which no tool of the model's names
    const opportunityAsked = ASKS_FOR_OPPORTUNITY.test(repSaid);
    const sellsAGroup =
      !opportunityAsked &&
      SELLS_A_GROUP.test(repSaid) &&
      (heldGroup !== null || !state.activeCustomer || ASKS_WHICH_ACCOUNTS.test(repSaid));
    const acrossAgain = heldGroup !== null && ACROSS_ALL.test(repSaid);
    const groupWordsOnly =
      !planGoal &&
      !gapAsk &&
      !ASKS_HOW_TO_SELL.test(repSaid) &&
      !ASKS_THE_MAKER.test(repSaid) &&
      !ABOUT_THEM.test(repSaid) &&
      (turn.customerName === null || !mentionsName(repSaid, turn.customerName)) &&
      (!['research', 'industry_knowledge'].includes(turn.classification.intent) ||
        heldGroup !== null ||
        POINTS_AT_THEIR_OWN_BOOK.test(repSaid)) &&
      (!state.activeCustomer || heldGroup !== null || POINTS_AT_THE_BOOK.test(repSaid));
    const opportunityGroups =
      groupWordsOnly && (opportunityAsked || sellsAGroup || acrossAgain)
        ? await this.tools.opportunityGroupNames(scope).catch(() => [] as string[])
        : [];
    const namedGroupHere =
      opportunityGroups.length > 0 ? opportunityGroupIn(opportunityGroups, repSaid, turn.classification.entities.productName) : null;
    // the model filing another name from the words as the customer has left the account in play, so that account no longer holds the group to it
    const leftTheAccount =
      state.activeCustomer !== null &&
      turn.customerName !== null &&
      turn.customerName.toLowerCase() !== state.activeCustomer.name.toLowerCase() &&
      mentionsName(repSaid, turn.customerName);
    const holdsAsked =
      state.activeCustomer !== null &&
      ASKS_WHAT_THEY_HOLD.test(repSaid) &&
      !ABOUT_THEM.test(repSaid) &&
      !mentionsName(repSaid, state.activeCustomer.name);
    // the model may file the group as a customer, so whether it is one of theirs is read from the accounts, not from the model
    const askedGroup =
      !planGoal &&
      !gapAsk &&
      !namedGroupHere &&
      ASKS_FOR_WHISPERS.test(repSaid) &&
      (!state.activeCustomer || POINTS_AT_THE_BOOK.test(repSaid) || leftTheAccount || holdsAsked)
        ? groupAskedFor(repSaid)
        : null;
    const groupsHeld =
      askedGroup && opportunityGroups.length === 0
        ? await this.tools.opportunityGroupNames(scope).catch(() => [] as string[])
        : opportunityGroups;
    const missingGroup =
      askedGroup &&
      groupsHeld.length > 0 &&
      !opportunityGroupIn(groupsHeld, repSaid, null) &&
      !(await namesAnAccount(this.deps, repSaid, scope)) &&
      !(await this.resolver.accountSpeltIn(askedGroup, scope).catch(() => ({ near: [] }))).near.length
        ? askedGroup
        : null;
    if (missingGroup && endsOnACompany(missingGroup)) {
      const company = companyAsSaid(missingGroup);
      mark(
        'classify',
        'ok',
        `asked for the whispers of ${company}, neither a group they hold nor one of their accounts, so offered a lookup`,
      );
      this.stateStore.save(state);
      return {
        outcome: 'clarify',
        answer: null,
        clarificationQuestion: `I can't find ${company} among your accounts. Do you want me to look up what's published about it?`,
        clarificationOptions: [`What can you find published about ${company}?`],
        asOf: null,
        intent: 'research',
        tool: null,
        resolvedCustId: null,
        resolvedCustomerName: null,
        spans,
        llmCalls: [],
      };
    }
    if (missingGroup) {
      mark(
        'classify',
        'ok',
        `asked for the ${missingGroup} whispers across the book, a group they hold none for, so the largest of every kind`,
      );
      turn.classification = { ...weekPlanHint('everything'), confidence: turn.classification.confidence };
      turn.customerName = null;
    }
    // the model can file a group they hold as the customer, and an account named like it would be answered, so a group named whole in the slot is the group
    const groupInSlot =
      askedGroup && !missingGroup && turn.customerName && groupsHeld.length > 0 ? groupNamedIn(groupsHeld, turn.customerName) : null;
    const filedAsCustomer =
      groupInSlot && mentionsName(repSaid, groupInSlot) && !(await namesAnAccount(this.deps, repSaid, scope)) ? groupInSlot : null;
    // the model can keep the account just briefed in the slot, so a group they hold named in the words wins over it
    const heldNamed =
      askedGroup && !missingGroup && holdsAsked && !(await namesAnAccount(this.deps, repSaid, scope))
        ? opportunityGroupIn(groupsHeld, repSaid, null)
        : null;
    const bookGroup = missingGroup ? null : (namedGroupHere ?? filedAsCustomer ?? heldNamed ?? (acrossAgain ? heldGroup : null));
    if (bookGroup) {
      mark(
        'classify',
        'ok',
        `asked for the ${bookGroup} opportunities across the book, read from the words as their wallet share whispers`,
      );
      turn.classification = {
        ...turn.classification,
        intent: 'portfolio',
        portfolioView: 'group_opportunity',
        requiresClarification: false,
        unsupportedTopic: null,
        entities: { ...turn.classification.entities, productName: bookGroup, customerName: null },
      };
      turn.customerName = null;
    }

    // makers asked straight after a group ranked across the book are that group's makers, which the trade answers and no account holds
    const makersOf =
      !bookGroup && !missingGroup && heldGroup && !state.activeCustomer && ASKS_THE_MAKER.test(repSaid) && !groupAskedFor(repSaid)
        ? heldGroup
        : null;
    if (makersOf) {
      mark(
        'classify',
        'ok',
        `asked which makers straight after the ${makersOf} ranking across the book, so the trade was asked for ${makersOf} makers`,
      );
      turn.classification = {
        ...turn.classification,
        intent: 'industry_knowledge',
        requiresClarification: false,
        clarificationQuestion: null,
        entities: { ...turn.classification.entities, customerName: null },
      };
      turn.customerName = null;
      state.bookGroup = makersOf;
    }

    const claim = claimedFigure(text);
    if (claim) {
      const named = turn.classification.researchSubject ?? turn.classification.entities.customerName ?? turn.customerName;
      const known = named ? await this.resolver.knownAccountOrNone(named, scope) : null;
      if (known?.customer) {
        mark(
          'classify',
          'ok',
          `"${claim.said}" said to be in their data for ${known.customer.name}, so their figures are read to check it`,
        );
        turn.classification = { ...turn.classification, intent: 'trend_facts', requiresClarification: false };
        turn.customerName = known.customer.name;
      }
    }

    const productAsk = productAskOf(text);
    const heldProduct = state.heldProduct ?? null;
    const newSubject =
      turn.classification.intent === 'research' &&
      turn.classification.researchSubject &&
      subjectWasSaid(turn.classification.researchSubject, text)
        ? turn.classification.researchSubject
        : null;
    if (
      heldProduct &&
      (productAsk === 'documents' || productAsk === 'family') &&
      !newSubject &&
      (turn.customerName === null || !mentionsName(text, turn.customerName))
    ) {
      mark(
        'classify',
        'ok',
        `asked for the ${productAsk === 'documents' ? 'documentation' : 'product family'} of ${heldProduct.subject}, the product just looked up`,
      );
      turn.classification = {
        ...turn.classification,
        intent: 'research',
        researchSubject: heldProduct.subject,
        researchNeeds: 'technical',
        requiresClarification: false,
        unsupportedTopic: null,
      };
      turn.customerName = null;
    }

    if (turn.classification.intent === 'recommendation' && asksWhatGoesWith(text) && !turn.customerName && !pointsAtAnAccount(text)) {
      mark('classify', 'ok', 'asked what goes with a kind of product for no account, answered from the trade');
      turn.classification = { ...turn.classification, intent: 'industry_knowledge', requiresClarification: false };
    }

    if (turn.classification.intent === 'revenue_facts' && asksWhatWasSold(askedText)) {
      mark('classify', 'ok', 'asked what was sold to them, answered with their groups and the sales in each rather than the totals');
      turn.classification = { ...turn.classification, intent: 'group_performance', requiresClarification: false };
    }

    if (
      asksAboutTheMonth(askedText) &&
      (turn.classification.intent === 'group_performance' || turn.classification.intent === 'product_groups')
    ) {
      mark('classify', 'ok', 'asked about their usual month, answered from this month against it rather than the year');
      turn.classification = { ...turn.classification, intent: 'monthly', requiresClarification: false };
    }

    const othersInMonth =
      asksForOthers(text) &&
      !!state.activeCustomer &&
      Array.isArray(state.monthFlagsShown) &&
      (state.lastIntent === 'monthly' || state.lastIntent === 'period_sales');
    if (othersInMonth && state.activeCustomer) {
      mark('classify', 'ok', `"${text}" continues with the month's flags`);
      turn.classification = { ...turn.classification, intent: 'monthly', requiresClarification: false };
      turn.customerName = turn.customerName ?? state.activeCustomer.name;
    }

    const continued = state.lastIntent === 'group_performance' ? (state.lastGroupView ?? null) : null;
    if (asksForOthers(text) && continued && state.activeCustomer) {
      mark('classify', 'ok', `"${text}" continues with the ${continued} reading of their groups`);
      turn.classification = { ...turn.classification, intent: 'group_performance', groupView: continued, requiresClarification: false };
      turn.customerName = turn.customerName ?? state.activeCustomer.name;
    }

    const accountTool =
      NEEDS_AN_ACCOUNT.has(turn.classification.intent) ||
      turn.classification.intent === 'recommendation' ||
      turn.classification.intent === 'clarification_required';
    if (accountTool && describesACustomer(text) && (turn.customerName === null || !mentionsName(text, turn.customerName))) {
      mark('classify', 'ok', 'a customer described by what they buy and never named, answered from the trade');
      turn.classification = {
        ...turn.classification,
        intent: 'industry_knowledge',
        requiresClarification: false,
        entities: { ...turn.classification.entities, customerName: null },
      };
      turn.customerName = null;
    }

    const researchLike = turn.classification.intent === 'research' || turn.classification.intent === 'clarification_required';
    if (researchLike && asksWhyTheyStopped(text)) {
      const named = turn.classification.researchSubject ?? turn.classification.entities.customerName ?? turn.customerName;
      const known = named ? await this.resolver.knownAccountOrNone(named, scope) : null;
      if (known?.customer) {
        mark(
          'classify',
          'ok',
          `a cause question about ${known.customer.name}, answered from what they stopped buying and what the data does not hold`,
        );
        turn.classification = { ...turn.classification, intent: 'item_facts', itemView: 'lapsed', requiresClarification: false };
        turn.customerName = known.customer.name;
      }
    }

    const onList = state.heldList && !planGoal ? listFollowUp(text, state.heldList.shown.view, state.heldList.shown.entries) : null;
    let picked: string | null = null;
    if (onList?.kind === 'pick' && state.heldList && (turn.customerName === null || !mentionsName(text, turn.customerName))) {
      const row = pickFrom(state.heldList, onList.index);
      if (row) {
        // the row's own number goes with the pick, since a name on the list can belong to several accounts and the name alone would ask which
        picked = row.accountNumber ? `${row.name} (account ${row.accountNumber})` : row.name;
        if (!NEEDS_AN_ACCOUNT.has(turn.classification.intent)) {
          const named = withPickNamed(text, row.name);
          turn = await timed('classify', 'ok', () => this.classifier.classify(named, state));
        }
        if (!NEEDS_AN_ACCOUNT.has(turn.classification.intent))
          turn.classification = { ...turn.classification, intent: 'customer_briefing', requiresClarification: false };
        turn.customerName = row.name;
        mark('classify', 'ok', `"${text}" points at ${row.name} on the list just shown`);
      }
    }
    // asked what it would do in the rep's place with a list on screen, it takes the top of that list and recommends for it
    if (
      !picked &&
      !planGoal &&
      state.heldList &&
      asksWhatYouWouldDo(repSaid) &&
      (turn.customerName === null || !mentionsName(text, turn.customerName))
    ) {
      const row = pickFrom(state.heldList, 1);
      if (row) {
        picked = row.accountNumber ? `${row.name} (account ${row.accountNumber})` : row.name;
        turn.classification = { ...turn.classification, intent: 'recommendation', requiresClarification: false, unsupportedTopic: null };
        turn.customerName = row.name;
        mark(
          'classify',
          'ok',
          `asked what it would do in their place, so ${row.name}, first on the list just shown, was taken and recommended for`,
        );
      }
    }
    // a re-sort or a period on its own is the list just shown again, ranked that way or over that period
    if (
      (onList?.kind === 'resort' || onList?.kind === 'rewindow') &&
      state.heldList &&
      (turn.customerName === null || !mentionsName(text, turn.customerName))
    ) {
      const shown = state.heldList.shown;
      const view = onList.kind === 'resort' ? onList.view : shown.view;
      turn.classification = {
        ...turn.classification,
        intent: 'portfolio',
        portfolioView: view,
        requiresClarification: false,
        unsupportedTopic: null,
        entities: { ...turn.classification.entities, productName: shown.group, customerName: null },
      };
      turn.customerName = null;
      mark(
        'classify',
        'ok',
        `"${text}" asks for the list just shown ${onList.kind === 'resort' ? `ranked as ${view}` : 'over that period'}`,
      );
    }

    // the words a plan is asked in also read as trends, margins or the top accounts, so the plan is put back after every reading of them
    if (planGoal) {
      turn.classification = {
        ...turn.classification,
        intent: 'portfolio',
        portfolioView: 'week_plan',
        requiresClarification: false,
        unsupportedTopic: null,
        alsoAsked: [],
        entities: { ...turn.classification.entities, productName: planGoal, customerName: null },
      };
      turn.customerName = null;
    }

    const spokenTrade = voice?.hint?.intent === 'industry_knowledge' && turn.classification.intent === 'industry_knowledge';
    if (spokenTrade && namesAMaker(text) && !asksWhatItCosts(text) && !asksAboutPayback(text) && !asksAMarketEvent(text)) {
      mark('classify', 'ok', `"${text}" names a maker, so it was looked up rather than answered from the trade`);
      turn.classification = {
        ...turn.classification,
        intent: 'research',
        researchSubject: turn.classification.researchSubject ?? text,
        researchNeeds: 'background',
        requiresClarification: false,
      };
    }

    // one account's quarters, months or margin over time are their own figures, so the trade never answers them and an unnamed account is asked for
    const ownSeries =
      asksQuarterByQuarter(askedText) || asksMonthByMonth(askedText) || asksWhenItFell(askedText) || asksMarginOverTime(askedText);
    if (
      turn.classification.intent === 'industry_knowledge' &&
      ownSeries &&
      pointsAtAnAccount(askedText) &&
      POINTS_AT_THE_BOOK.test(askedText)
    ) {
      mark('classify', 'ok', `"${askedText}" asks for one of their accounts' own series, read as their figures rather than the trade`);
      turn.classification = { ...turn.classification, intent: 'period_sales', requiresClarification: false, unsupportedTopic: null };
    }

    if (
      turn.classification.intent === 'industry_knowledge' &&
      asksForMissingLines(text) &&
      (asksToSeparateKinds(text) || asksToRankAndExplain(text))
    ) {
      let account: CustomerRef | null = null;
      for (const name of namesInTheWords(text)) {
        account = (await this.resolver.knownAccountOrNone(name, scope)).customer ?? null;
        if (account) break;
      }
      account ??= state.activeCustomer ?? null;
      if (account) {
        mark('classify', 'ok', `missing lines for ${account.name} with the kinds kept apart, answered from their own lines`);
        turn.classification = {
          ...turn.classification,
          intent: 'product_groups',
          groupFilter: 'gap',
          requiresClarification: false,
          entities: { ...turn.classification.entities, productName: null },
        };
        turn.customerName = account.name;
      }
    }

    if (!picked && turn.classification.intent === 'clarification_required' && MOVES_TO_AN_ACCOUNT.test(text)) {
      const inPlay = state.activeCustomer?.name ?? null;
      const slotName = turn.classification.entities.customerName;
      const tried = [...(slotName ? [slotName] : []), ...namesInTheWords(text)];
      for (const name of [...new Set(tried)].filter((n) => !inPlay || !mentionsName(n, inPlay))) {
        const hit = await timed('resolve', 'ok', () => this.resolver.resolve(name, scope, voice ? 'voice' : 'text')).catch(() => null);
        if (hit?.status !== 'resolved' || !hit.customer) continue;
        mark(
          'classify',
          'ok',
          `the model asked back with no account read, and "${name}" in the words is ${hit.customer.name}, so it was briefed`,
        );
        turn.classification = {
          ...turn.classification,
          intent: 'customer_briefing',
          requiresClarification: false,
          clarificationQuestion: null,
        };
        turn.customerName = hit.customer.name;
        break;
      }
    }

    // a lookup naming one of their accounts in lower case or misspelled is put to their book before the web is searched for a stranger
    let spelledLookup: { name: string; label: string }[] = [];
    const lookingUp =
      turn.classification.intent === 'research' || (turn.lookupWithoutName === true && turn.classification.intent === 'industry_knowledge');
    // a market figure names no company, so an account whose name opens on the same word as "current price" is never offered for it
    if (ownWords && lookingUp && !namesAMaker(ownWords) && !asksAMarketFigure(ownWords)) {
      const subject = turn.classification.intent === 'research' ? (turn.classification.researchSubject ?? null) : null;
      const settled = confirmedName ? await this.resolver.resolve(confirmedName, scope).catch(() => null) : null;
      // an account picked without figures is theirs too, and left unnamed the lookup reads the shared name again and asks which once more
      const pickedOne = settled?.status === 'resolved' || settled?.status === 'no_figures';
      let named: CustomerRef | null = pickedOne ? (settled.customer ?? null) : null;
      if (!named && !confirmedName && subject && !productSubject(subject)) {
        const known = await this.resolver.knownAccountOrNone(subject, scope);
        // a name several of their accounts share is asked about like a misspelt one, figures or not, since none of them is a stranger
        const spelt =
          known.status === 'none'
            ? await this.resolver.resolve(subject, scope, 'text').catch(() => null)
            : known.status === 'ambiguous'
              ? known
              : null;
        if (spelt?.status === 'ambiguous' && (spelt.totalMatches ?? 0) <= CLARIFY_MAX) spelledLookup = spelt.candidates ?? [];
      } else if (!named && !confirmedName && !subject) {
        const spelt = await this.resolver.accountSpeltIn(ownWords, scope).catch(() => ({ named: null, near: [] }));
        named = spelt.named;
        spelledLookup = named || spelt.near.length > 0 ? spelt.near : await this.resolver.accountStartedIn(ownWords, scope).catch(() => []);
      }
      if (named) {
        mark('classify', 'ok', `"${named.name}" is one of their accounts, so the lookup was asked about it by its own name`);
        // the option offered carries the account's type, which the model reads back as a site to narrow the search to
        const site = turn.classification.researchSite ?? null;
        const typed = site && ownWords.toLowerCase().includes(site.toLowerCase()) ? site : null;
        turn.classification = {
          ...turn.classification,
          intent: 'research',
          researchSubject: named.name,
          researchSite: typed,
          requiresClarification: false,
        };
      }
    }

    const rankedAsked = asksForRanked(askedText);
    const monthChanged =
      asksWhatChanged(askedText) && asksOverTheLastMonth(askedText) && MONTH_BY_MONTH_FROM.has(turn.classification.intent);
    const routed = monthChanged
      ? 'monthly'
      : rankedAsked && (turn.classification.intent === 'opportunity_total' || turn.classification.intent === 'revenue')
        ? 'customer_briefing'
        : turn.classification.intent;
    // a product sold to the account is answered for the product, and call prep would brief the account and drop it
    const callPrep = !qualified && (asksForCallPrep(askedText) || asksHowToWork(askedText)) && CALL_PREP_FROM.has(routed);
    const intent = callPrep ? 'customer_briefing' : routed;
    annotate(
      `intent ${intent} (confidence ${turn.classification.confidence})` +
        (turn.customerName ? `, customer "${turn.customerName}"` : ', no customer named') +
        (voice?.hint && voice.called ? `, chosen by the spoken model calling ${voice.called}` : ''),
    );

    // a product or maker asked about with an account in play reads both ways, and the model is as sure of the wrong one as the right one
    const askedOf = state.activeCustomer;
    const comparison = productAskOf(said) === 'comparison' ? comparedProducts(said) : null;
    const source = turn.classification.informationSource;
    const publishedComparison =
      (routed === 'research' || routed === 'industry_knowledge') &&
      comparison &&
      !asksComparisonAdvice(said) &&
      !asksHowItSells(said) &&
      (source === 'web' ||
        (source !== 'warehouse' &&
          !POINTS_AT_THE_BOOK.test(said) &&
          !pointsAtAnAccount(said) &&
          !asksWhatItCosts(said) &&
          !asksAboutPayback(said) &&
          comparesKinds(comparison) &&
          comparison.every((side) => kindOfProductAsked(null, side) !== null)));
    const eitherWay =
      askedOf &&
      !publishedComparison &&
      !accepted &&
      !resuming &&
      !state.pendingClarification &&
      !confirmedName &&
      !outsideTheBook &&
      !carried &&
      askedText === text &&
      ABOUT_A_PRODUCT.has(routed) &&
      (!turn.customerName || turn.customerName === askedOf.name) &&
      !!said &&
      leavesTheAccountOpen(said, askedOf.name);
    if (askedOf && eitherWay) {
      const held = pointsAtTheProductHeld(said) ? (state.heldProduct?.subject ?? null) : null;
      const reading = held ? null : await timed('classify', 'ok', () => this.classifier.readSubject(said, state));
      const product =
        held ??
        (reading?.about === 'product' && reading.name ? reading.name : null) ??
        (reading?.about === 'trade' ? kindOfProductAsked(reading.name, said) : null);
      if (product) {
        const question = qualifierQuestion(product, askedOf.name);
        state.pendingFollowUp = null;
        state.pendingClarification = { question, expecting: 'qualifier', candidates: [product], originalText: askedText };
        state.clarifyStreak += 1;
        this.stateStore.save(state);
        mark(
          'classify',
          'ok',
          `${product} with ${askedOf.name} in play could mean selling it to them or the product itself, so which was asked`,
        );
        return {
          outcome: 'clarify',
          answer: null,
          clarificationQuestion: question,
          clarificationOptions: qualifierOptions(askedOf.name),
          asOf: null,
          intent: routed,
          tool: null,
          resolvedCustId: null,
          resolvedCustomerName: null,
          spans,
          llmCalls: [],
        };
      }
    }

    const bookView = turn.classification.portfolioView;
    const bookScoped =
      intent !== 'portfolio' ||
      turn.customerName === null ||
      scopedToBook(text, bookView && isPortfolioView(bookView) ? bookView : 'declines');
    if (intent === 'portfolio' && !bookScoped) {
      annotate(
        `asked across the book but "${turn.customerName ?? ''}" is in play and the words name no accounts, so answering about that one`,
      );
    }

    // the rep named something no tool holds, so every exit says so, except an answer given in full, which clears it before leaving
    const flagged = onList?.kind === 'filter' || onList?.kind === 'drop_top' ? null : (turn.classification.unsupportedTopic ?? null);
    out.gap = flagged === 'across_accounts' && intent === 'portfolio' && bookScoped ? null : flagged;

    const halves = accepted
      ? accepted.slice(1)
      : (turn.classification.alsoAsked ?? []).filter((a) => a.intent !== 'period_sales' || namesAShorterPeriod(text));
    const namedTrade = halves.find((a) => a.intent === 'industry_knowledge') ?? null;
    // "how might that affect what they pay" straight after a trade answer asks what the trade means for the account, which the figures alone never say
    const tradeCarried = !namedTrade && !accepted && heldTrade && NEEDS_AN_ACCOUNT.has(intent) && POINTS_BACK.test(text) ? heldTrade : null;
    if (tradeCarried)
      annotate(`the words point back at the trade answer before ("${tradeCarried}"), so the trade is asked again beside the figures`);
    const tradeHalf: FollowUp | null = namedTrade ?? (tradeCarried ? { intent: 'industry_knowledge' } : null);
    out.alsoAsked = tradeHalf ? halves.filter((a) => a !== tradeHalf) : halves;
    state.pendingFollowUp = out.alsoAsked.length > 0 ? out.alsoAsked : null;

    // out loud a period the rep named wins, and words naming none keep the one in the model's copy, as its period argument is kept
    const spokenNoPeriod =
      (intent === 'period_sales' || intent === 'monthly' || intent === 'returns_facts' || intent === 'order_history') &&
      !!voice?.heard &&
      askedText === text &&
      // a corrected account replaces the words, and the words the rep said still name no period
      (text === voice.heard || (!!correctingAccount && text === correction)) &&
      !namesAnyPeriod(voice.heard) &&
      // an item total also reads "this year", "the last twelve months" and "both" as periods
      !(intent === 'order_history' && namesItemPeriod(voice.heard));
    const modelPeriod = spokenNoPeriod && voice?.asked && namesAnyPeriod(voice.asked) ? voice.asked : null;
    if (modelPeriod) annotate(`"${text}" names no period, so the period was read from the model's copy, "${modelPeriod}"`);
    // a copy naming none either, straight after a period answer, keeps the period that answer was asked for, unless the words ask for its margin
    const heldPeriod =
      spokenNoPeriod &&
      !modelPeriod &&
      intent !== 'returns_facts' &&
      !asksAboutMargin(text) &&
      (intent === 'order_history'
        ? state.lastIntent === 'order_history'
        : state.lastIntent === 'period_sales' || state.lastIntent === 'monthly')
        ? (state.periodAsked ?? null)
        : null;
    if (heldPeriod) annotate(`"${text}" and the model's copy name no period, so the period just answered was kept, "${heldPeriod}"`);

    const t: RoutedTurn = {
      ...ctx,
      turn,
      intent,
      askedText: modelPeriod ?? heldPeriod ?? askedText,
      tradeHalf,
      tradeCarried,
      resuming,
      claim,
      othersInMonth,
      quotesFollowOn,
      callPrep,
      bookScoped,
      original: original ?? correctionQuestion,
      accepted,
      confirmedName,
      picked,
      inPlay,
      outsideTheBook,
      carried,
      sourceChosen,
      qualified,
      qualifierProduct,
      productAsk,
      lackingGroup,
      byShare,
      bookGroup,
      missingGroup,
      makersOf,
      planGoal,
      planGoalTaken,
      bookTrendAsked,
      onList,
      spelledLookup,
      largest,
      periodOfTotal,
      itemOfTotal,
      datesAsked,
    };

    for (const branch of [
      heldListTurn,
      (r: RoutedTurn) => this.severalAccounts(r),
      carriedCompany,
      itemMaker,
      listedParts,
      spelledLookupOffer,
      tradeKnowledge,
      researchTurn,
      bookTrend,
      wholeBook,
      unsupportedRequest,
    ]) {
      const r = await branch(t);
      if (r) return r;
    }
    const settled = await resolveTheAccount(t);
    return 'outcome' in settled ? settled : this.forTheAccount(t, settled);
  }

  // a reading that fails or runs late is no reading, so the turn goes on as it would without one
  private async readReply(
    reply: string,
    options: readonly string[],
    lastAnswer: string | null,
    timed: ReturnType<typeof stageRecorder>['timed'],
  ): Promise<ReplyReading> {
    const llm = this.deps.answers.llm;
    if (!llm.replyReading) return NO_READING;
    const read = await timed('classify', 'ok', () => withinMs(REPLY_READING_MS, llm.replyReading!({ reply, options, lastAnswer }))).catch(
      () => null,
    );
    return read ?? NO_READING;
  }

  // a question about two or more accounts gets each account's own answer in turn, and the side-by-side card only for a plain compare
  private async severalAccounts(t: RoutedTurn): Promise<PipelineResult | null> {
    const again = await compareAskedAgain(t);
    if (again) return again;
    const { accounts: asked, missed } = await accountsAsked(t);
    // a compare that finds one of its names but not the other asks about the other, where answering the one found would drop it unsaid
    const near = asked.length === 1 && missed.length > 0 ? await nearByTheModel(t, missed[0]) : [];
    if (near.length > 0) return askBeforeTheWeb(t, missed[0], false, near);
    if (asked.length < 2) return null;
    const names = asked.map((x) => x.name).join(', ');
    if (answeredSideBySide(t)) {
      t.mark('classify', 'ok', `asked to compare ${names}, answered side by side`);
      return serveScorecard(t, asked);
    }
    if (!NEEDS_AN_ACCOUNT.has(t.intent)) return null;
    t.mark('classify', 'ok', `asked about ${names}, answered for each in turn`);
    const routed = marginOverACarriedPeriod(t) ? asTheirMargin(t) : t;
    const answered: PipelineResult[] = [];
    const answeredFor: CustomerRef[] = [];
    let first: PipelineResult | null = null;
    for (const [i, customer] of asked.entries()) {
      // the trade half and what no tool holds are said once, under the last, and naming the accounts answers across_accounts
      const lastOne = i === asked.length - 1;
      const gap = lastOne && t.out.gap !== 'across_accounts' ? t.out.gap : null;
      const each: RoutedTurn = { ...routed, out: { ...freshOutput(), gap }, tradeHalf: lastOne ? t.tradeHalf : null, largest: null };
      const r = await this.aboutTheAccount(each, customer);
      first ??= r;
      if (r.answer && (ANSWERING_OUTCOMES.has(r.outcome) || r.outcome === 'partial')) {
        recordServed(each, customer);
        answered.push(r);
        answeredFor.push(customer);
      }
    }
    noteTogether(t.state, answeredFor);
    this.stateStore.save(t.state);
    // the turn record names every account answered, or "and what about A?" next turn has no account to ask the same of A after
    const said = answeredFor.map((c) => c.name);
    const resolvedCustomerName = said.length > 0 ? `${said.slice(0, -1).join(', ')}${said.length > 1 ? ' and ' : ''}${said.at(-1)}` : null;
    if (answered.length < 2) return answered[0] ? { ...answered[0], resolvedCustomerName } : first;
    const last = answered[answered.length - 1];
    const answer = this.answers.inTurn(answered.map((r) => r.answer as GeneratedAnswer));
    // a held-back page or a why belongs to one account's answer, and "more" next turn would read it as the whole
    t.state.pendingMore = null;
    t.state.pendingDetail = null;
    this.stateStore.save(t.state);
    return {
      ...last,
      outcome: answered.some((r) => r.outcome === 'partial') ? 'partial' : 'answered',
      answer,
      resolvedCustomerName,
      asOf: answered.map((r) => r.asOf).find(Boolean) ?? null,
      onScreen:
        answered
          .map((r) => r.onScreen)
          .filter(Boolean)
          .join('\n\n') || null,
    };
  }

  // in the order the guards were written, since several of them overlap and the first to answer wins
  private async forTheAccount(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult> {
    if (marginOverACarriedPeriod(t)) t = asTheirMargin(t);
    const r = await this.aboutTheAccount(t, customer);
    if (ANSWERING_OUTCOMES.has(r.outcome) && r.answer) recordServed(t, customer);
    // the figures answer for the account, and without this line nothing says it is the largest one that was asked for
    if (!t.largest || t.largest.name !== customer.name || !r.answer) return r;
    const lead = `${customer.name} is your largest account ${t.largest.by}.`;
    return { ...r, answer: { ...r.answer, written: `${lead}\n\n${r.answer.written}`, spoken: `${lead} ${r.answer.spoken}` } };
  }

  private async aboutTheAccount(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult> {
    for (const branch of [
      calendarYearSales,
      figuresAcrossIntents,
      revenueFacts,
      trendFacts,
      missingLinesExplained,
      visitBrief,
      moneyCaseTurn,
      againstIncumbent,
      recommendation,
      itemFacts,
      orderHistory,
      productGroups,
      groupPerformance,
      priceMethod,
      periodSales,
      pricingRisk,
      frequentItems,
      opportunityTotal,
      returnsFacts,
    ]) {
      const r = await branch(t, customer);
      if (r) return r;
    }
    return quotesOrBriefing(t, customer);
  }
}
