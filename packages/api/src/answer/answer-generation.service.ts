import { salesSeriesChart, itemsChart, groupsChart, comparisonChart, portfolioChart } from './answer-charts';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { TradeFigureMonitor } from '../common/trade-figures.monitor';
import { reportProgress } from '../common/progress';
import { CHECKING_THE_TRADE, WORKING_OUT_A_RECOMMENDATION } from '@nudge/shared';
import type { BookTrend, Install, LadderSplit } from '@nudge/shared';
import {
  ABOUT_GREETING,
  aboutFallbackFor,
  mightBeAboutTheProduct,
  rewriteBorrowed,
  alsoAskedLine,
  deeperOfferLine,
  gapCaveat,
  GROUP_SALES_PERIOD,
  CALL_PREP_FACTS,
  CALL_PREP_N,
  CALL_PREP_NOTE,
  OBJECTION_NOTE,
  asksAboutRisk,
  productTypesAsked,
  riskLines,
  RISKS_HEADING,
  NO_RISKS,
  QUESTION_NOTE,
  BIGGEST_ISSUE,
  type QuoteOrder,
  PRICE_EVIDENCE_NOTE,
  PRODUCT_TYPES_NOTE,
  withoutFigures,
  withoutNames,
  narrowerNote,
  withBasis,
  RECOMMENDATION_BASIS,
  SOURCES_HEADING,
  TRADE_ANSWER_TTL_MS,
  tradeCacheKey,
  tradeFormsFrom,
  withoutCitationMarkup,
  withoutOpeningPhrase,
  withCitationHosts,
  WEB_RESEARCH_BASIS,
  INDUSTRY_BASIS,
  withoutLongDashes,
  withStraightQuotes,
  withSources,
  withoutForeignLinks,
  tradeAsideSpoken,
  withTradeAside,
} from '@nudge/shared';
import type {
  ApplicationChoice,
  RecommendationBundle,
  FollowUp,
  AnswerFraming,
  AccountItemList,
  AccountMetrics,
  GeneratedAnswer,
  GroupPerformanceList,
  PeriodSummary,
  PortfolioEntry,
  PortfolioResult,
  PriceMethodMix,
  PricingRisk,
  ProductGroupList,
  MetricFact,
  ProductLine,
  RevenueSummary,
  UnsupportedTopic,
  Whisper,
  WhisperBundle,
  MissingLinePick,
  ProductTypePick,
  WorkReading,
} from '@nudge/shared';
import { frame } from './framing';
import type { AnswerTopic } from './framing';
import { LLM_PROVIDER } from '../llm/llm.provider';
import type { LlmProvider, MissingLinesInput, ProductTypesInput } from '../llm/llm.provider';
import { CacheService } from '../cache/cache.service';
import { NoResearchProvider, RESEARCH_PROVIDER } from '../research/research.provider';
import type { ResearchProvider } from '../research/research.provider';
import { leadsWithMargin, profitLead } from '../tools/profit-first';
import { biggestIssue, concernLine, pickLine, scorecardAnswer, scorecardLines } from './scorecard-answer';
import { writtenInHouseStyle } from './house-written';
import type { AccountComparison } from '@nudge/shared';
import { OTHER_PARTS_ON_SCREEN, joinWords, laidOut, insertBeforeTail, compose, withPage } from './answer-layout';
import { bookTrendAnswer } from './book-trend-answer';
import {
  revenueAnswer,
  marginByMonthAnswer,
  quarterlyAnswer,
  monthByMonthAnswer,
  trendAnswer,
  returnsAnswer,
  opportunityTotalAnswer,
  accountDaysAnswer,
  periodAnswer,
} from './figures-answer';
import { peerBasis, missingLinesAnswer, productGroupsAnswer, groupPerformanceAnswer } from './group-answer';
import { withIdentity, accountTypeAnswer } from './identity-answer';
import { frequentItemsAnswer, itemsAnswer } from './items-answer';
import { ladderAnswer, ladderSplitAnswer } from './ladder-answer';
import { withMonthlyFeed, otherMonthFlagsAnswer } from './monthly-answer';
import { heldListAnswer, accountQuotesAnswer, portfolioAnswer } from './portfolio-answer';
import { objectionFacts, priceMethodAnswer, priceObjectionAnswer, pricingRiskAnswer } from './pricing-answer';
import { recommendationTemplateAnswer, tidiedRecommendation } from './recommendation-answer';
import { peerItemsSaid, whisperItems } from './speakable';
import { howToAnswer } from './how-to-answer';
import { itemTotalAnswer } from './item-total-answer';
import type { ItemTotal } from '../tools/tool-requests';
import {
  attachTables,
  groupPerformanceTables,
  itemTables,
  metricTables,
  productGroupTables,
  quarterTables,
  revenueTables,
  whisperTables,
} from './table-evidence';
import { briefingSectionsOn, structuredBriefingFallback } from './structured-briefing';
export { forVoice } from './answer-layout';

const EARLIER_FOR_READING = 4;

@Injectable()
export class AnswerGenerationService {
  private readonly logger = new Logger('answer');

  constructor(
    // readable so the spoken path can build the typed pipeline over the same model
    @Inject(LLM_PROVIDER) readonly llm: LlmProvider,
    @Inject(RESEARCH_PROVIDER) private readonly research: ResearchProvider = new NoResearchProvider(),
    // its own by default, so a probe or a test holding one answer cannot hand it to another
    private readonly cache: CacheService = new CacheService(),
    @Optional() private readonly tradeFigures?: TradeFigureMonitor,
  ) {}

  async generate(bundle: WhisperBundle, expedited: boolean, context?: readonly string[], question?: string): Promise<GeneratedAnswer> {
    // evidence tables are built from the rows and never taken from the model
    const {
      tableSnapshots: _untrustedSnapshots,
      tableSources: _untrustedRefs,
      ...drafted
    } = await this.llm.generate({ bundle, expedited, context, ...(question ? { question } : {}) });
    if (bundle.whispers.length === 0) return { ...drafted, chart: undefined, schedule: undefined };
    // told to lead with an extreme margin, the model still opens with sales
    const lead = profitLead(bundle.whispers);
    if (lead && !leadsWithMargin(drafted.written, lead)) {
      this.logger.warn(`briefing for ${bundle.customer.name} did not lead with its margin, served from the rows in order instead`);
      return this.template(bundle, briefingSectionsOn() && !expedited && !question);
    }
    const written = {
      ...drafted,
      chart: undefined,
      schedule: undefined,
      spoken: withoutOpeningPhrase(drafted.spoken),
      written: writtenInHouseStyle(drafted.written, bundle),
      spokenItems: whisperItems(bundle.whispers),
    };
    const framed = withIdentity(
      compose(written, frame({ category: bundle.category, source: 'the approved analytics', hasFacts: true, incomplete: bundle.partial })),
      bundle,
    );
    // a focused answer is a few whispers chosen from the page, so a page count under it would misstate what was shown
    return attachTables(question ? framed : withPage(framed, bundle), whisperTables(bundle));
  }

  async lineFor(question: string, offered: readonly string[]): Promise<ApplicationChoice> {
    return this.llm.lineForApplication({ question, offered });
  }

  async productLine(question: string, offered: readonly string[]): Promise<ProductLine | null> {
    return this.llm.lineForProduct ? this.llm.lineForProduct({ question, offered }) : null;
  }

  async recommendation(
    bundle: RecommendationBundle,
    question: string,
    context?: readonly string[],
    installs?: readonly Install[] | null,
    lead?: { name: string; opening: string; why: string } | null,
  ): Promise<GeneratedAnswer> {
    reportProgress(WORKING_OUT_A_RECOMMENDATION);
    const draft = tidiedRecommendation(await this.llm.recommend({ bundle, question, context, installs, lead }), bundle, question);
    const note = narrowerNote(bundle);
    const base: GeneratedAnswer = {
      spoken: note ? `${draft.spoken} ${note.spoken}` : draft.spoken,
      written: withBasis(note ? `${draft.written}\n\n${note.written}` : draft.written, RECOMMENDATION_BASIS),
      factualClaims: bundle.facts.map((f) => f.display),
      suggestedTalkingPoints: [],
      spokenItems: peerItemsSaid(bundle),
    };
    return compose(
      base,
      frame({
        category: 'Revenue',
        topic: 'recommendation',
        source: 'their own transaction data',
        hasFacts: bundle.facts.length > 0,
        incomplete: bundle.partial,
      }),
    );
  }

  recommendationTemplate(bundle: RecommendationBundle): GeneratedAnswer {
    return recommendationTemplateAnswer(bundle);
  }

  async industry(question: string, customerQuestions = false): Promise<GeneratedAnswer> {
    const searched = await this.searchedIndustry(question, customerQuestions);
    if (searched) return searched;
    // the unsearched answer is deliberately not held, or a search that failed once would be served all day
    const said = await this.llm.industry(question, customerQuestions);
    return {
      spoken: withoutForeignLinks(withStraightQuotes(said.spoken), []),
      written: withBasis(withoutForeignLinks(withStraightQuotes(said.written), [])),
      factualClaims: [],
      suggestedTalkingPoints: [],
    };
  }

  // null when the web was not searched, so a company outside the book is never profiled from the model's memory
  async searchedIndustry(question: string, customerQuestions = false): Promise<GeneratedAnswer | null> {
    // the one answer here that carries nothing of theirs, so it is keyed on the question and the customer questions, and shared by every rep everywhere
    const key = customerQuestions ? `${tradeCacheKey(question)}:ask` : tradeCacheKey(question);
    const held = this.cache.get<GeneratedAnswer>(key);
    if (held) return held;
    reportProgress(CHECKING_THE_TRADE);
    const searched = await this.searchedTrade(question, customerQuestions);
    if (searched) this.cache.set(key, searched, TRADE_ANSWER_TTL_MS);
    return searched;
  }

  // the pages behind it are listed after the basis line, since the browser lifts the links off the end and reads the pill out of what is left
  private async searchedTrade(question: string, customerQuestions: boolean): Promise<GeneratedAnswer | null> {
    const found = await this.research.explain({ question, customerQuestions });
    if (!found) return null;
    const clean = (s: unknown): string => withStraightQuotes(withoutLongDashes(withoutCitationMarkup(String(s ?? ''))));
    const formed = tradeFormsFrom(found.text, clean, (s) => withStraightQuotes(withoutLongDashes(withCitationHosts(s))));
    if (!formed) return null;
    const said = { spoken: withoutForeignLinks(formed.spoken, found.sources), written: withoutForeignLinks(formed.written, found.sources) };
    this.tradeFigures?.check(question, said.written, found.sources);
    return {
      spoken: said.spoken,
      written: withSources(withBasis(said.written, found.sources.length > 0 ? WEB_RESEARCH_BASIS : INDUSTRY_BASIS), found.sources),
      factualClaims: [],
      suggestedTalkingPoints: [],
    };
  }

  template(bundle: WhisperBundle, structured = false): GeneratedAnswer {
    const name = bundle.customer.name;
    if (bundle.whispers.length === 0) {
      const msg = `I don't have anything on ${name} for that.`;
      return { spoken: msg, written: msg, factualClaims: [], suggestedTalkingPoints: [] };
    }
    const written = [`## ${name}`, ...bundle.whispers.map((w) => `- ${w.text}`)].join('\n');
    const base: GeneratedAnswer = structured
      ? structuredBriefingFallback(bundle)
      : {
          // spokenText first, it has the dates written out and the codes replaced
          spoken:
            `${name}. ` +
            bundle.whispers
              .slice(0, 3)
              .map((w) => w.spokenText ?? w.shortText ?? w.text)
              .join(' '),
          written,
          factualClaims: bundle.whispers.map((w) => w.text),
          suggestedTalkingPoints: [],
          spokenItems: whisperItems(bundle.whispers),
        };
    // the fallback carries it too, or a validator rejection would drop the identity without a trace
    return attachTables(
      withPage(
        withIdentity(
          compose(base, frame({ category: bundle.category, source: 'the approved analytics', hasFacts: true, incomplete: bundle.partial })),
          bundle,
        ),
        bundle,
      ),
      whisperTables(bundle),
    );
  }

  withGap(answer: GeneratedAnswer, topic: UnsupportedTopic): GeneratedAnswer {
    const caveat = gapCaveat(topic);
    const hasFacts = answer.factualClaims.length > 0;
    if (!hasFacts) return { ...answer, spoken: caveat, written: caveat };
    const spoken = `${answer.spoken} ${caveat}`;
    const written = insertBeforeTail(answer.written, caveat, answer.framing);
    if (!answer.framing) return { ...answer, spoken, written };
    const framing: AnswerFraming = { ...answer.framing, confidence: 'medium' };
    return { ...answer, spoken, written, framing };
  }

  withFollowUp(answer: GeneratedAnswer, asks: readonly FollowUp[]): GeneratedAnswer {
    const line = alsoAskedLine(asks);
    if (!line || answer.factualClaims.length === 0) return answer;
    const spoken = `${answer.spoken} ${line}`;
    const written = insertBeforeTail(answer.written, line, answer.framing);
    if (!answer.framing) return { ...answer, spoken, written };
    const framing: AnswerFraming = { ...answer.framing, confidence: 'medium' };
    return { ...answer, spoken, written, framing };
  }

  // a sentence with no figure, said after the answer and written before its closing lines, so an offer added after it still comes last
  withLine(answer: GeneratedAnswer, line: string): GeneratedAnswer {
    return { ...answer, spoken: `${answer.spoken} ${line}`, written: insertBeforeTail(answer.written, line, answer.framing) };
  }

  withDeeperOffer(answer: GeneratedAnswer, views: readonly FollowUp[]): GeneratedAnswer {
    const line = deeperOfferLine(views);
    if (!line) return answer;
    return { ...answer, spoken: `${answer.spoken} ${line}`, written: insertBeforeTail(answer.written, line, answer.framing) };
  }

  // each account's answer keeps every row, since two accounts both at $0 last month is two facts and not one printed twice
  inTurn(parts: readonly GeneratedAnswer[]): GeneratedAnswer {
    const laid = parts.map((p) => laidOut(p.written));
    const ends = [...new Set(laid.map((l) => l.end).filter(Boolean))];
    return {
      spoken: parts.map((p) => p.spoken).join(' '),
      written: [...laid.map((l) => [l.facts, l.framing].filter(Boolean).join('\n\n')), ...ends].filter(Boolean).join('\n\n'),
      factualClaims: parts.flatMap((p) => p.factualClaims),
      suggestedTalkingPoints: parts.flatMap((p) => p.suggestedTalkingPoints),
      spokenItems: parts.flatMap((p) => p.spokenItems ?? []),
    };
  }

  withParts(
    main: GeneratedAnswer,
    parts: readonly GeneratedAnswer[],
    spoken: boolean,
  ): { answer: GeneratedAnswer; onScreen: string | null } {
    main = { ...main, tableSnapshots: [...(main.tableSnapshots ?? []), ...parts.flatMap((p) => p.tableSnapshots ?? [])] };
    const first = laidOut(main.written);
    const rest = parts.map((p) => laidOut(p.written));
    // two parts read off the same group each say how many accounts buy it
    const printed = new Set(first.facts.split('\n').filter((l) => l.trim() && !l.startsWith('## ')));
    const kept = rest
      .map((r) => ({
        ...r,
        facts: r.facts
          .split('\n')
          .filter((l) => !printed.has(l) || !l.trim() || l.startsWith('## '))
          .join('\n')
          .replace(/^(## .*)\n\n/, '$1\n'),
      }))
      // a part whose every row the first already printed is only its heading, which on screen reads as a list that never came
      .filter((r) => r.framing || r.facts.split('\n').some((l) => l.trim() && !l.startsWith('## ')));
    if (kept.length === 0) return { answer: main, onScreen: null };
    const facts = kept.map((r) => r.facts).filter(Boolean);
    const framing = kept.map((r) => r.framing).filter(Boolean);
    const said = `${main.spoken} ${OTHER_PARTS_ON_SCREEN}`;
    if (spoken) return { answer: { ...main, spoken: said }, onScreen: [...facts, ...framing].join('\n\n') };
    const written = [first.facts, ...facts, first.framing, ...framing, first.end].filter(Boolean).join('\n\n');
    const claims = [...main.factualClaims, ...parts.flatMap((p) => p.factualClaims)];
    const items = [...(main.spokenItems ?? []), ...parts.flatMap((p) => p.spokenItems ?? [])];
    return {
      answer: {
        ...main,
        written,
        spoken: said,
        factualClaims: claims,
        spokenItems: items,
        chart: main.chart ?? parts.find((p) => p.chart)?.chart,
      },
      onScreen: null,
    };
  }

  withTrade(answer: GeneratedAnswer, trade: GeneratedAnswer, heading?: string): GeneratedAnswer {
    const written = withTradeAside(answer.written, trade.written, heading);
    if (written === answer.written) return answer;
    // nothing is added to the claims, because the trade half quotes no figure of theirs and validation must never see one from here
    const aside = tradeAsideSpoken(answer.spoken, trade.spoken);
    return { ...answer, spoken: aside ? `${answer.spoken} ${aside}` : answer.spoken, written };
  }

  revenue(summary: RevenueSummary): GeneratedAnswer {
    return attachTables(revenueAnswer(summary), revenueTables(summary));
  }

  bookTrend(trend: BookTrend, monthAsked = false): { answer: GeneratedAnswer; facts: MetricFact[] } {
    return bookTrendAnswer(trend, monthAsked);
  }

  marginByMonth(group: AccountMetrics): GeneratedAnswer {
    return marginByMonthAnswer(group);
  }

  // said first and in plain text since the page reads a bold first line as framing
  withConcern(
    answer: GeneratedAnswer,
    c: AccountComparison,
    netProfit: { value: number | null; display: string } | null = null,
  ): GeneratedAnswer {
    const card = c.accounts[0];
    if (!card) return answer;
    const concern = concernLine(card);
    // a net loss is said under the concern and never ranked into it, since its handling and admin costs are their estimates with nothing behind them in the ledger
    const loss =
      netProfit && typeof netProfit.value === 'number' && netProfit.value < 0
        ? `Data Whispers also shows them at a net loss over the year, net profit ${netProfit.display}.`
        : null;
    const line = loss ? `${concern}\n${loss}` : concern;
    return {
      ...answer,
      written: `${line}\n\n${answer.written}`,
      spoken: `${loss ? `${concern} ${loss}` : concern} ${answer.spoken}`,
      factualClaims: loss && netProfit ? [`Net profit: ${netProfit.display}`, ...answer.factualClaims] : answer.factualClaims,
    };
  }

  quarterly(group: AccountMetrics, lead: string | null = null): GeneratedAnswer {
    const answer = attachTables(quarterlyAnswer(group, lead), quarterTables(group));
    return { ...answer, chart: salesSeriesChart(group, true) };
  }

  ladder(group: AccountMetrics, rowNoun = 'item'): GeneratedAnswer {
    return ladderAnswer(group, rowNoun);
  }

  ladderSplit(
    whole: AccountMetrics,
    splits: { metrics: AccountMetrics; by: LadderSplit }[],
    spoken = false,
  ): { answer: GeneratedAnswer; onScreen: string | null } {
    return ladderSplitAnswer(whole, splits, spoken);
  }

  monthByMonth(group: AccountMetrics): GeneratedAnswer {
    const answer = attachTables(
      monthByMonthAnswer(group),
      metricTables(group.customer, group.asOf, group.facts, group.covers ?? 'Calendar months', {
        table: 'MainSlsHist',
        category: 'Revenue',
      }),
    );
    return { ...answer, chart: salesSeriesChart(group) };
  }

  trend(group: AccountMetrics): GeneratedAnswer {
    const yearly = group.facts.filter((f) => !/month/.test(f.key));
    const monthly = group.facts.filter((f) => /month/.test(f.key));
    return attachTables(trendAnswer(group), [
      ...metricTables(group.customer, group.asOf, yearly, group.covers ?? 'Rolling annual comparison', {
        table: 'NudgeTrend',
        category: 'Trending',
      }),
      ...metricTables(group.customer, group.asOf, monthly, group.covers ?? 'Calendar-month comparison', {
        table: 'MainSlsHist',
        category: 'Trending',
      }),
    ]);
  }

  returns(group: AccountMetrics): GeneratedAnswer {
    return returnsAnswer(group);
  }

  opportunityTotal(group: AccountMetrics): GeneratedAnswer {
    return opportunityTotalAnswer(group);
  }

  scorecard(c: AccountComparison, table: boolean, opportunity: string | null = null, asked = ''): GeneratedAnswer {
    const answer = scorecardAnswer(c, table, opportunity, asked);
    const chart = comparisonChart(c);
    return {
      ...answer,
      chart: chart?.points.every((p) => answer.factualClaims.some((claim) => claim.includes(p.display))) ? chart : undefined,
    };
  }

  async withPick(answer: GeneratedAnswer, c: AccountComparison, question: string): Promise<GeneratedAnswer> {
    if (!this.llm.comparisonPick || c.accounts.length < 2) return answer;
    const pick = await this.llm.comparisonPick({
      question,
      accounts: c.accounts.map((a) => ({ name: a.customer.name, facts: scorecardLines(a) })),
    });
    const card = pick ? c.accounts.find((a) => a.customer.name === pick.account) : null;
    const names = c.accounts.map((a) => a.customer.name);
    const why = pick ? withoutFigures([pick.why], names)[0] : undefined;
    if (!card || !why) return answer;
    const line = pickLine(card, why);
    return { ...answer, written: `${answer.written}\n\n${line}`, spoken: `${answer.spoken} I'd put ${card.customer.name} first: ${why}` };
  }

  async withAction(answer: GeneratedAnswer, c: AccountComparison, question: string): Promise<GeneratedAnswer> {
    const card = c.accounts[0];
    if (!this.llm.callPrep || !card) return answer;
    const issue = biggestIssue(card);
    const facts = [...(issue ? [`${BIGGEST_ISSUE}: ${issue}`] : []), ...scorecardLines(card)];
    const draft = await this.llm.callPrep({ customer: card.customer.name, question, facts });
    const names = [card.customer.name, ...(card.topGroup ? [card.topGroup.name] : [])];
    const action = withoutFigures(draft.actions, names)[0];
    if (!action) return answer;
    return { ...answer, written: `${answer.written}\n\n**One action:** ${action}`, spoken: `${answer.spoken} One thing to do: ${action}` };
  }
  withPriceEvidence(answer: GeneratedAnswer, mix: PriceMethodMix): GeneratedAnswer {
    const keys = ['override_share', 'override_margin', 'agreement_margin', 'normal_margin'];
    const shown = keys.flatMap((k) => mix.facts.filter((f) => f.key === k));
    if (shown.length === 0 || answer.factualClaims.length === 0) return answer;
    const lines = shown.map((f) => `- ${f.label}: ${f.display}`);
    const block = ['### Price evidence, over the last 12 months', ...lines, PRICE_EVIDENCE_NOTE].join('\n');
    return {
      ...answer,
      written: insertBeforeTail(answer.written, `\n${block}`, answer.framing),
      factualClaims: [...answer.factualClaims, ...lines.map((l) => l.slice(2))],
    };
  }

  async withQuestion(
    answer: GeneratedAnswer,
    customer: string,
    lines: string[],
    question: string,
    names: readonly string[],
  ): Promise<GeneratedAnswer> {
    if (!this.llm.callPrep || answer.factualClaims.length === 0 || lines.length === 0) return answer;
    try {
      const draft = await this.llm.callPrep({ customer, question, facts: lines });
      const ask = withoutFigures(draft.questions, [customer, ...names])[0];
      if (!ask) return answer;
      return {
        ...answer,
        written: `${answer.written}\n\n**A question to ask:** ${ask}\n\n${QUESTION_NOTE}`,
        spoken: `${answer.spoken} A question to ask them: ${ask}`,
      };
    } catch {
      return answer;
    }
  }

  // the visit brief's questions, written from its own lines, each dropped where it carries a figure
  async briefQuestions(customer: string, facts: string[], question: string, names: readonly string[]): Promise<string[]> {
    if (!this.llm.callPrep || facts.length === 0) return [];
    const draft = await this.llm.callPrep({ customer, question, facts });
    return withoutFigures(draft.questions, [customer, ...names]).slice(0, CALL_PREP_N);
  }

  async callPrep(bundle: WhisperBundle, question: string, how = false): Promise<GeneratedAnswer | null> {
    const facts = bundle.whispers.slice(0, CALL_PREP_FACTS).map((w) => w.text);
    if (!this.llm.callPrep) return null;
    const draft = await this.llm.callPrep({ customer: bundle.customer.name, question, facts, how });
    const names = [bundle.customer.name, ...bundle.whispers.map((w) => w.productCategory ?? '').filter(Boolean)];
    const questions = withoutFigures(draft.questions, names).slice(0, CALL_PREP_N);
    const actions = withoutFigures(draft.actions, names).slice(0, CALL_PREP_N);
    if (questions.length === 0 && actions.length === 0) return null;
    const name = bundle.customer.name;
    if (how) return howToAnswer(name, facts, actions, questions, bundle);
    const risks = asksAboutRisk(question) ? riskLines(bundle.whispers.map((w) => w.text)) : null;
    const written = [
      `## ${name} - for your next call`,
      '### From their data',
      ...facts.map((f) => `- ${f}`),
      '',
      ...(risks ? [`### ${RISKS_HEADING}`, ...(risks.lines.length > 0 ? risks.lines.map((r) => `- ${r}`) : [NO_RISKS]), ''] : []),
      // bullets with no numbers, since a list number is a digit the validator has no served figure for
      ...(questions.length > 0 ? ['### Questions to ask', ...questions.map((q) => `- ${q}`), ''] : []),
      ...(actions.length > 0 ? ['### After the call', ...actions.map((a) => `- ${a}`), ''] : []),
      CALL_PREP_NOTE,
    ].join('\n');
    const spoken = [
      `For your call with ${name}, you could ask: ${questions.join(' ')}`,
      actions.length > 0 ? 'What to do afterwards is on screen.' : '',
    ]
      .filter(Boolean)
      .join(' ');
    return {
      spoken,
      written,
      factualClaims: [...facts, ...(risks?.from ?? [])],
      suggestedTalkingPoints: [...questions, ...actions],
      spokenItems: whisperItems(bundle.whispers.slice(0, CALL_PREP_FACTS)),
    };
  }

  async productTypes(input: ProductTypesInput): Promise<ProductTypePick[]> {
    if (!this.llm.productTypes) return [];
    const picks = await this.llm.productTypes(input);
    const names = [input.customer, ...input.bought, ...input.gaps];
    return picks.filter((p) => withoutFigures([p.why], names).length === 1).slice(0, productTypesAsked(input.question));
  }

  withProductTypes(answer: GeneratedAnswer, list: ProductGroupList, picks: readonly ProductTypePick[]): GeneratedAnswer {
    const byName = new Map(list.groups.map((g) => [g.name, g]));
    const chosen = picks.filter((p) => byName.has(p.group));
    if (chosen.length === 0) return answer;
    const data = chosen.map((p) => {
      const g = byName.get(p.group)!;
      return g.buying && g.sales
        ? `- ${g.name}: ${g.sales.display} ${GROUP_SALES_PERIOD}`
        : `- ${g.name}: they buy nothing in it${peerBasis(g)}`;
    });
    const section = [
      '',
      '### From your own account data',
      ...data,
      '',
      '### My inference: product types to raise',
      ...chosen.map((p) => `- ${p.group}: ${p.why}`),
      '',
      PRODUCT_TYPES_NOTE,
    ];
    const rows = answer.written.split('\n');
    if (rows[0]?.startsWith('## ')) rows.splice(1, 0, '### Public information');
    const at = rows.findIndex((r) => r.trim() === SOURCES_HEADING);
    const cut = at < 0 ? rows.length : at;
    const written = [...rows.slice(0, cut), ...section, ...(at < 0 ? [] : ['', ...rows.slice(cut)])].join('\n');
    const spoken = `${answer.spoken} From what was found, I'd raise ${joinWords(chosen.map((p) => p.group))}, and why is on screen.`;
    // their own lines join the claims, since on voice the claims are what the model may quote
    const factualClaims = [...answer.factualClaims, ...data.map((d) => d.slice(2))];
    return { ...answer, spoken, written, factualClaims, suggestedTalkingPoints: chosen.map((p) => `${p.group}: ${p.why}`) };
  }

  accountDays(name: string, said: string, facts: readonly MetricFact[]): GeneratedAnswer {
    return accountDaysAnswer(name, said, facts);
  }

  async aboutAnswer(question: string): Promise<string | typeof ABOUT_GREETING | null> {
    if (!mightBeAboutTheProduct(question) || !this.llm.pickAbout) return null;
    try {
      const entry = await this.llm.pickAbout(question);
      if (entry === ABOUT_GREETING) return entry;
      return entry?.answer ?? aboutFallbackFor(question);
    } catch {
      return null;
    }
  }

  async workReading(question: string, earlier: readonly string[]): Promise<WorkReading | null> {
    if (!this.llm.workReading) return null;
    try {
      return await this.llm.workReading({ question, earlier: earlier.slice(-EARLIER_FOR_READING) });
    } catch {
      return null;
    }
  }

  // every account name out of both sides, since this regime must never be told one
  async standaloneQuestion(question: string, earlier: readonly string[], names: readonly (string | null | undefined)[]): Promise<string> {
    const before = earlier.map((q) => withoutNames(q, names)).filter((q) => q.trim().length > 0);
    if (!this.llm.standalone || before.length === 0) return question;
    try {
      const rewrite = withoutNames(await this.llm.standalone({ question: withoutNames(question, names), earlier: before }), names);
      return rewriteBorrowed(question, rewrite, before) ? question : rewrite;
    } catch {
      return question;
    }
  }

  async missingLinePicks(input: MissingLinesInput): Promise<MissingLinePick[]> {
    if (!this.llm.missingLines) return [];
    const picks = await this.llm.missingLines(input);
    const names = [input.customer, ...input.gaps];
    return picks.filter((p) => withoutFigures([p.general, p.fit], names).length === 2);
  }

  missingLines(list: ProductGroupList, picks: readonly MissingLinePick[]): GeneratedAnswer | null {
    return missingLinesAnswer(list, picks);
  }

  productGroups(list: ProductGroupList): GeneratedAnswer {
    return attachTables(productGroupsAnswer(list), productGroupTables(list));
  }

  groupPerformance(list: GroupPerformanceList): GeneratedAnswer {
    const answer = attachTables(groupPerformanceAnswer(list), groupPerformanceTables(list));
    return { ...answer, chart: groupsChart(list) };
  }

  heldList(title: string, entries: readonly PortfolioEntry[], numbered: boolean, empty: string): GeneratedAnswer {
    return heldListAnswer(title, entries, numbered, empty);
  }

  accountQuotes(result: PortfolioResult, name: string, order: QuoteOrder): GeneratedAnswer {
    return accountQuotesAnswer(result, name, order);
  }

  portfolio(result: PortfolioResult, table = false): GeneratedAnswer {
    return { ...portfolioAnswer(result, table), chart: portfolioChart(result) };
  }

  priceMethod(mix: PriceMethodMix, offAgreementFirst = false): GeneratedAnswer {
    return priceMethodAnswer(mix, offAgreementFirst);
  }

  period(summary: PeriodSummary): GeneratedAnswer {
    return attachTables(
      periodAnswer(summary),
      metricTables(
        summary.customer,
        summary.asOf,
        [...summary.facts, ...summary.groups.flatMap((g) => g.facts.map((f) => ({ ...f, label: `${g.name} · ${f.label}` })))],
        summary.dates ?? summary.covers ?? summary.window,
        { table: 'MainSlsHist', category: 'Revenue' },
      ),
    );
  }

  monthly(answer: GeneratedAnswer, whispers: readonly Whisper[], lead = false): GeneratedAnswer {
    return withMonthlyFeed(answer, whispers, lead);
  }

  otherMonthFlags(name: string, others: readonly Whisper[]): GeneratedAnswer {
    return otherMonthFlagsAnswer(name, others);
  }

  accountType(identity: NonNullable<GeneratedAnswer['identity']>): GeneratedAnswer {
    return accountTypeAnswer(identity);
  }

  pricingRisk(risk: PricingRisk, peersFirst = false): GeneratedAnswer {
    return pricingRiskAnswer(risk, peersFirst);
  }

  async pricingObjection(risk: PricingRisk, question: string): Promise<GeneratedAnswer> {
    const base = pricingRiskAnswer(risk);
    if (!this.llm.callPrep || base.factualClaims.length === 0) return base;
    const facts = objectionFacts(risk);
    const draft = await this.llm.callPrep({ customer: risk.customer.name, question, facts, objection: true });
    const names = [risk.customer.name, ...[...risk.gaps, ...risk.peerItems].map((g) => g.name)];
    const steps = withoutFigures(draft.actions, names).slice(0, CALL_PREP_N);
    const questions = withoutFigures(draft.questions, names).slice(0, 1);
    return priceObjectionAnswer(base, risk.customer.name, steps, questions, OBJECTION_NOTE);
  }

  frequentItems(list: AccountItemList): GeneratedAnswer {
    return attachTables(
      frequentItemsAnswer(list),
      metricTables(
        list.customer,
        list.asOf,
        list.items.flatMap((item) => item.facts.map((f) => ({ ...f, label: `${item.label} · ${f.label}` }))),
        list.title,
        { table: list.source, category: 'Revenue' },
      ),
    );
  }

  itemTotal(total: ItemTotal, each = false): GeneratedAnswer {
    return itemTotalAnswer(total, each);
  }

  items(list: AccountItemList, topic: AnswerTopic = 'top_items'): GeneratedAnswer {
    const answer = attachTables(itemsAnswer(list, topic), itemTables(list));
    return {
      ...answer,
      chart: ['top_items', 'smallest_items', 'lapsed_items'].includes(topic) ? itemsChart(list, topic === 'lapsed_items') : undefined,
    };
  }
}
