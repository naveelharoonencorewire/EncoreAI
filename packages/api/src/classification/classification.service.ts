import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  describeFollowUp,
  INTENTS,
  isGroupView,
  isItemView,
  askedAboutNobodyNamed,
  nameIsNobody,
  namesSomethingToLookUp,
  asksAMarketEvent,
  asksProductLifecycle,
  comparedProducts,
  namesAMaker,
  namesAModel,
  isPeriodWindow,
  isResearchNeeds,
  isRevenueFocus,
  isUnsupportedTopic,
  NEEDS_AN_ACCOUNT,
  priceMethodGap,
  asksForProfitability,
  asksForOrderFigures,
  asksHowManyItems,
  asksForAnItemTarget,
  asksYearToDate,
  asksAboutTheYearOnly,
  asksTheirDistributors,
  datesNamed,
  windowFromText,
  asksToWorkOutShownFigures,
  asksForMissingLinesNotPrice,
  isProductGroupFilter,
  sameFollowUp,
  withoutRepeats,
  viewForBothWays,
} from '@nudge/shared';
import type { IntentName } from '@nudge/shared';
import type { Classification, ClassificationEntities, ConversationState, FollowUp, Period, SubjectReading } from '@nudge/shared';
import { LLM_PROVIDER } from '../llm/llm.provider';
import type { LlmProvider } from '../llm/llm.provider';
import { guardRefusal } from './refusal-guard';
import { fixableWords, keptRespelling } from './respell';

const PROFITABILITY_FROM = new Set<IntentName>(['revenue_facts', 'pricing', 'pricing_risk', 'customer_briefing', 'unsupported_request']);

const TREND_FROM = new Set<IntentName>(['trend_facts', 'revenue_facts', 'customer_briefing']);

const ORDERS_FROM = new Set<IntentName>(['trend_facts', 'revenue_facts']);

const MOST_OFTEN =
  /\b(?:order|orders|ordered|buy|buys|bought|purchase|purchases|purchased)\b[^.?!]*\bmost\s+(?:often|frequently|regularly)\b|\bmost\s+(?:often|frequently)\s+(?:order|ordered|bought|purchased)\b/i;

const DISTRIBUTORS_FROM = new Set<IntentName>([
  'customer_briefing',
  'revenue',
  'revenue_facts',
  'unsupported_request',
  'clarification_required',
]);

const OPERATIONAL_COSTS = /\b(?:operational|operating|operations?)\s+(?:costs?|expenses?|spend)\b/i;

const EACH_GROUP =
  /\b(?:by|per|for|across|in)\s+(?:each|every)\s+(?:product\s+)?(?:groups?|lines?|categor(?:y|ies))\b|\b(?:broken\s+down|split|break\s*down)\s+by\s+(?:product\s+)?(?:groups?|lines?|categor(?:y|ies))\b|\b(?:by|per)\s+product\s+(?:groups?|lines?|categor(?:y|ies))\b/i;

const HOW_TRENDING = /\bhow\s+(?:are|is|have|has)\b[^.?!]*\btrend(?:ing|ed)\b/i;
const SALES_WORDS = /\b(?:sales|revenue|spend|sold|bought|purchases?)\b/i;

const GROUP_MOVEMENT =
  /\b(?:grow\w*|growth|shrink\w*|declin\w*|falling|dropping|rising|drift\w*|margins?|year on year|year over year|compared?)\b/i;

export interface MergedTurn {
  classification: Classification;
  customerName: string | null;
  period: Period | null;
  region: string | null;
  itemCode: string | null;
  invoiceNumber: string | null;
  itemQuery: string | null;
  latestInvoice: boolean;
  // read as a lookup with nothing capitalised to look up, which is how an account typed in lower case or misspelled arrives
  lookupWithoutName?: boolean;
  // kept as research only because the reading of the words found a company in lower case
  keptByReading?: boolean;
}

function normaliseAlsoAsked(raw: unknown, main: FollowUp): FollowUp[] {
  if (!Array.isArray(raw)) return [];
  const out: FollowUp[] = [];
  for (const entry of raw) {
    const source = typeof entry === 'string' ? { intent: entry } : (entry as Record<string, unknown>);
    const name = typeof source?.intent === 'string' ? source.intent : null;
    if (!name || !isIntent(name)) continue;
    if (name === 'unsupported_request' || name === 'clarification_required') continue;
    const ask: FollowUp = { intent: name };
    if (typeof source.itemView === 'string' && isItemView(source.itemView)) ask.itemView = source.itemView;
    if (typeof source.focus === 'string' && isRevenueFocus(source.focus)) ask.focus = source.focus;
    if (typeof source.groupView === 'string' && isGroupView(source.groupView)) ask.groupView = source.groupView;
    if (typeof source.periodWindow === 'string' && isPeriodWindow(source.periodWindow)) {
      ask.periodWindow = source.periodWindow;
    }
    if (typeof source.groupFilter === 'string' && isProductGroupFilter(source.groupFilter)) ask.groupFilter = source.groupFilter;
    // compared whole, since two parts can share an intent and differ only in a view
    if (sameFollowUp(ask, main) || out.some((o) => sameFollowUp(o, ask))) continue;
    const spoken = describeFollowUp(ask);
    if (spoken && out.some((o) => describeFollowUp(o) === spoken)) continue;
    out.push(ask);
  }
  return out;
}

function isIntent(value: string): value is IntentName {
  return (INTENTS as readonly string[]).includes(value);
}

// a model reply can be a valid intent with an extra word, so the first whole-word match is taken before giving up
function nearestIntent(value: string): IntentName {
  const words = String(value)
    .toLowerCase()
    .split(/[^a-z_]+/)
    .filter(Boolean);
  for (const w of words) {
    if (isIntent(w)) return w;
  }
  return 'clarification_required';
}

// a pronoun in the account slot names nobody, and taken as a name it becomes an outside company called Their
const A_PRONOUN = /^(?:they|them|their|theirs|it|its|he|him|his|she|her|hers)$/i;

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

// a period is one of the named windows or a from and to pair, and anything else reads as none given
function periodOf(v: unknown): Period | null {
  if (typeof v === 'string') return v as Period;
  const p = v as { from?: unknown; to?: unknown } | null;
  return p !== null && typeof p === 'object' && typeof p.from === 'string' && typeof p.to === 'string' ? { from: p.from, to: p.to } : null;
}

// an item total is taken with its item: one named is totalled, and none named is the account's sales unless its item total was just answered
export function totalReadWithItsItem(c: Classification, itemHeld = false): Classification {
  const e = c.entities;
  if (e.itemTotal !== true || (c.intent !== 'order_history' && c.intent !== 'item_facts' && c.intent !== 'revenue_facts')) return c;
  const named = Boolean(e.itemCode || e.itemQuery);
  if (named && c.intent !== 'order_history') return { ...c, intent: 'order_history', recommendedTool: 'GetInvoiceOrSkuHistory' };
  if (!named && !itemHeld && !e.invoiceNumber && !e.latestInvoice && c.intent === 'order_history')
    return { ...c, intent: 'revenue_facts', recommendedTool: 'GetRevenueSummary', entities: { ...e, itemTotal: false } };
  return c;
}

// each field the pipeline reads is narrowed to its type, since a number or a list where a name belongs throws deep in resolution
function entitiesOf(raw: unknown): ClassificationEntities {
  const e = (raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const name = text(e.customerName);
  return {
    ...(e as Partial<ClassificationEntities>),
    customerName: name !== null && A_PRONOUN.test(name.trim()) ? null : name,
    productName: text(e.productName),
    period: periodOf(e.period),
    region: text(e.region),
    ...('itemCode' in e ? { itemCode: text(e.itemCode) } : {}),
    ...('invoiceNumber' in e ? { invoiceNumber: text(e.invoiceNumber) } : {}),
    ...('itemQuery' in e ? { itemQuery: text(e.itemQuery) } : {}),
    ...('latestInvoice' in e ? { latestInvoice: e.latestInvoice === true } : {}),
    ...('itemTotal' in e ? { itemTotal: e.itemTotal === true } : {}),
  };
}

// the provider catches a JSON parse failure and nothing else, so a valid object in the wrong shape reaches this
function shaped(raw: unknown): Classification {
  const c = (raw !== null && typeof raw === 'object' ? raw : {}) as Partial<Classification>;
  return {
    ...(c as Classification),
    intent: typeof c.intent === 'string' ? c.intent : 'clarification_required',
    entities: entitiesOf(c.entities),
    confidence: typeof c.confidence === 'number' && Number.isFinite(c.confidence) ? c.confidence : 0,
  };
}

// past this the rep waits on a spelling fix longer than the misreading would cost them
const RESPELL_MS = 2500;

// the same wait for the reading of what a question is about, which only decides between research and the trade
const SUBJECT_MS = 2500;

function withinMs<T>(ms: number, work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), ms)));
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

@Injectable()
export class ClassificationService {
  private readonly logger = new Logger('classify');

  constructor(@Inject(LLM_PROVIDER) private readonly llm: LlmProvider) {}

  // an account named by a button stands in for the one in play, since the rep pressed it under that account's answer
  async forFollowUp(ask: FollowUp, state: ConversationState, account?: string): Promise<MergedTurn> {
    return {
      classification: {
        intent: ask.intent,
        itemView: ask.itemView,
        focus: ask.focus,
        groupView: ask.groupView,
        periodWindow: ask.periodWindow,
        groupFilter: ask.groupFilter,
        portfolioView: ask.portfolioView,
        confidence: 1,
        entities: { customerName: account ?? null, productName: null, period: null, region: null },
        missingRequiredFields: [],
        requiresClarification: false,
        clarificationQuestion: null,
        candidateIntents: [],
        recommendedTool: null,
      },
      customerName: account ?? state.activeCustomer?.name ?? null,
      period: state.activePeriod ?? null,
      region: state.activeRegion ?? null,
      itemCode: null,
      invoiceNumber: null,
      itemQuery: null,
      latestInvoice: false,
    };
  }

  // a misspelt word slips past the router and every word rule after it, so it is put right once, before either reads the question
  async respelt(text: string, accountWords: () => Promise<ReadonlySet<string>>): Promise<string> {
    if (process.env.NUDGE_RESPELL === 'off' || !this.llm.respell) return text;
    if (fixableWords(text, new Set()).length === 0) return text;
    try {
      const unknown = fixableWords(text, await accountWords());
      if (unknown.length === 0) return text;
      const fixed = await withinMs(RESPELL_MS, this.llm.respell({ text, unknown }));
      if (fixed === null) this.logger.warn(`respell took over ${RESPELL_MS} ms, reading "${text}" as typed`);
      const kept = fixed === null ? text : keptRespelling(text, fixed, unknown);
      if (kept !== text) this.logger.log(`read "${text}" as "${kept}"`);
      return kept;
    } catch (e) {
      this.logger.warn(`could not respell "${text}", reading it as typed: ${(e as Error)?.message ?? String(e)}`);
      return text;
    }
  }

  // what a question is about, a company, a product, the account in play or the trade, read by the fast model and null when it can't say in time
  async readSubject(text: string, state: ConversationState): Promise<SubjectReading | null> {
    if (!this.llm.subjectReading) return null;
    const asked = state.recentAsked ?? [];
    const earlier = (asked[asked.length - 1] === text ? asked.slice(0, -1) : asked).slice(-4);
    try {
      return await withinMs(
        SUBJECT_MS,
        this.llm.subjectReading({
          question: text,
          earlier,
          accountInPlay: state.activeCustomer?.name ?? null,
          heldCompany: state.outsideCompany ?? null,
        }),
      );
    } catch (e) {
      this.logger.warn(`could not read what "${text}" is about: ${(e as Error)?.message ?? String(e)}`);
      return null;
    }
  }

  // asked only where the word rules would turn research into trade, so a question naming no company costs no call
  private async namesASubject(text: string, state: ConversationState): Promise<boolean> {
    const reading = await this.readSubject(text, state);
    // a product typed in lower case is mostly a kind of product, which research turns away and the trade answers
    const named = reading?.about === 'company' && Boolean(reading.name);
    if (named) this.logger.log(`"${text}" names the company "${reading?.name}", so research stays research`);
    return named;
  }

  private checkedResearch(c: Classification): Classification {
    if (c.intent !== 'research') return c;
    const subject = typeof c.researchSubject === 'string' ? c.researchSubject.trim() : '';
    if (subject.length === 0) {
      this.logger.warn('model routed to research with no subject, asking instead');
      return {
        ...c,
        intent: 'clarification_required',
        clarificationQuestion: 'What would you like me to look into?',
        requiresClarification: true,
      };
    }
    const needs = c.researchNeeds;
    const checked = typeof needs === 'string' && isResearchNeeds(needs) ? needs : 'background';
    if (needs !== checked) this.logger.warn(`model returned an unknown research need "${String(needs)}", read as background`);
    const site = typeof c.researchSite === 'string' && c.researchSite.trim().length > 0 ? c.researchSite.trim() : null;
    return { ...c, researchSubject: subject, researchNeeds: checked, researchSite: site };
  }

  // a hint is the spoken model's tool call read as a classification
  async classify(text: string, state: ConversationState, hint?: Classification): Promise<MergedTurn> {
    let raw = shaped(hint ?? (await this.llm.classify({ text, state })));
    const customerName = raw.entities.customerName ?? state.activeCustomer?.name ?? null;

    // the model can return "pricing whispers", which matches no branch and would be answered as a briefing with nothing said
    const intent = isIntent(raw.intent) ? raw.intent : nearestIntent(raw.intent);
    if (intent !== raw.intent) {
      this.logger.warn(`model returned an unknown intent "${raw.intent}", read as ${intent}`);
      raw = { ...raw, intent };
    }
    // the item total held for the account in play (as heldItemsFor reads it), asked of again when no other account is named
    const sameAccount = !raw.entities.customerName || raw.entities.customerName === state.activeCustomer?.name;
    const itemHeld =
      sameAccount && state.lastIntent === 'order_history' && !!state.heldItems && state.heldItems.custId === state.activeCustomer?.custId;
    raw = totalReadWithItsItem(raw, itemHeld);

    // the model occasionally refuses a legitimate account question, caught here because the API is not deterministic even at temperature zero
    const guarded = guardRefusal(raw.intent, text, customerName);
    const c: Classification = guarded.overridden
      ? {
          ...raw,
          intent: guarded.intent,
          recommendedTool: null,
          confidence: Math.min(raw.confidence, 0.5),
          ...(guarded.portfolioView ? { portfolioView: guarded.portfolioView } : {}),
        }
      : raw;
    if (guarded.overridden) {
      this.logger.warn(`model refused an account question, routed to ${guarded.intent}: "${text}"`);
    }

    // the source is decided per question, so a specific public question can follow a warehouse answer even when the model also chose a briefing intent
    const active = state.activeCustomer;
    const pointsToActive =
      /\b(?:they|them|their|theirs|it|its|(?:this|that|the) (?:customer|account|company|business))\b/i.test(text) ||
      Boolean(active && text.toLowerCase().includes(active.name.toLowerCase()));
    const subject = typeof c.researchSubject === 'string' ? c.researchSubject.trim() : '';
    const activeSubject = active && (!subject || subject.toLowerCase() === active.name.toLowerCase());
    const publicFollowUp =
      active &&
      (pointsToActive || activeSubject) &&
      c.informationSource === 'web' &&
      c.intent !== 'unsupported_request' &&
      c.intent !== 'portfolio' &&
      // a comparison against the maker they're on is answered from published pages by design, so its source is never a reason to look up the account
      c.intent !== 'against_incumbent' &&
      (c.intent !== 'industry_knowledge' || pointsToActive);
    const inheritedSubject =
      !subject ||
      /^(?:they|them|their|theirs|it|this customer|that customer|this account|that account)$/i.test(subject) ||
      !text.toLowerCase().includes(subject.toLowerCase());
    const sourced: Classification = publicFollowUp
      ? {
          ...c,
          intent: 'research',
          researchSubject: inheritedSubject ? active.name : subject,
          recommendedTool: null,
          requiresClarification: false,
        }
      : c;

    // the spoken model writes "my customer" into the account slot, which names nobody just the same as leaving it empty
    const slot = raw.entities.customerName ?? '';
    const noAccountInIt =
      NEEDS_AN_ACCOUNT.has(sourced.intent) &&
      text.trim().length > 0 &&
      (nameIsNobody(slot) || (!customerName && askedAboutNobodyNamed(text)));
    // out loud the subject slot holds a name when anything in it is capitalised or numbered, which "iAutomation" is and "lighting control adoption" is not
    const spokenName = Boolean(hint) && /[A-Z0-9]/.test(sourced.researchSubject ?? '');
    const productLifecycle = sourced.intent === 'research' && asksProductLifecycle(text);
    const namedComparison = sourced.intent === 'research' && comparedProducts(text)?.every(namesAModel);
    const ruledOut =
      sourced.intent === 'research' &&
      !productLifecycle &&
      !namedComparison &&
      !namesSomethingToLookUp(text) &&
      !namesAMaker(text) &&
      !spokenName &&
      !publicFollowUp;
    // capitals can't find a company typed in lower case, so a reading of the words has the last say before research becomes trade
    const nothingToLookUp = ruledOut && !(await this.namesASubject(text, state));
    const marketEvent = sourced.intent === 'research' && asksAMarketEvent(text) && !productLifecycle;
    const routed: Classification =
      noAccountInIt || nothingToLookUp || marketEvent
        ? { ...sourced, intent: 'industry_knowledge', recommendedTool: null, confidence: Math.min(sourced.confidence, 0.6) }
        : sourced;
    if (noAccountInIt) {
      this.logger.warn(`"${text}" names no account and none is in play, so ${c.intent} was answered as general trade knowledge`);
    }
    if (nothingToLookUp) {
      this.logger.warn(`"${text}" names nothing to look up, so research was answered as general trade knowledge`);
    } else if (marketEvent) {
      this.logger.warn(`"${text}" asks about a market event, so research was answered by the trade search`);
    }

    // the model can invent a topic outside the list, which would look up an undefined gap and throw on the way to the rep
    const topic = routed.unsupportedTopic;
    const sane: Classification = topic && !isUnsupportedTopic(topic) ? { ...routed, unsupportedTopic: null } : routed;
    if (topic && !isUnsupportedTopic(topic)) {
      this.logger.warn(`model returned an unknown unsupported topic "${topic}", ignoring it`);
    }

    // an SPA or override question is told to carry its topic and comes back without one often enough to matter, and the words settle which it was
    const dropped = sane.intent === 'price_method' && !sane.unsupportedTopic ? priceMethodGap(text) : null;
    const gapped: Classification = dropped ? { ...sane, unsupportedTopic: dropped } : sane;
    if (dropped) {
      this.logger.warn(`price method question carried no unsupported topic, reading "${dropped}" from the question`);
    }

    const settled = PROFITABILITY_FROM.has(gapped.intent) || (gapped.intent === 'clarification_required' && Boolean(customerName));
    const profitability = asksForProfitability(text) && settled;
    const onShown =
      !profitability && Boolean(state.activeCustomer) && TREND_FROM.has(state.lastIntent as IntentName) && asksToWorkOutShownFigures(text);
    const checked: Classification = profitability
      ? { ...gapped, intent: 'revenue_facts', focus: 'profitability', recommendedTool: 'GetRevenueSummary', requiresClarification: false }
      : onShown
        ? {
            ...gapped,
            intent: 'trend_facts',
            recommendedTool: 'GetCustomerTrend',
            requiresClarification: false,
            clarificationQuestion: null,
            missingRequiredFields: [],
          }
        : gapped;
    if (profitability && gapped.intent !== 'revenue_facts') {
      this.logger.warn(`"${text}" asks for their profitability, so ${gapped.intent} was answered from the profitability table`);
    }
    if (onShown && gapped.intent !== 'trend_facts') {
      this.logger.warn(`"${text}" works on the figures just shown, so ${gapped.intent} was answered with the trend figures`);
    }

    const ordersAsked = !profitability && ORDERS_FROM.has(checked.intent) && checked.focus !== 'orders' && asksForOrderFigures(text);
    const ordered: Classification = ordersAsked
      ? { ...checked, intent: 'revenue_facts', focus: 'orders', recommendedTool: 'GetRevenueSummary' }
      : checked;
    if (ordersAsked)
      this.logger.warn(`"${text}" asks for order counts or order values, so ${checked.intent} was answered from the orders view`);

    // "what do they order most often" is the frequent items view, and out loud it can land on the item list ranked by spend instead
    const often = ordered.intent === 'item_facts' && ordered.itemView !== 'lapsed' && MOST_OFTEN.test(text);
    const counted: Classification = often
      ? { ...ordered, intent: 'frequent_items', recommendedTool: 'GetFrequentItems', itemView: undefined }
      : ordered;
    if (often) this.logger.warn(`"${text}" asks what they order most often, so item_facts was answered from the frequent items view`);

    // a count of the items they buy is the distinct items on the revenue summary, and out loud it can land on the product group names or the headline
    const itemCount =
      asksHowManyItems(text) &&
      !counted.entities.productName &&
      !windowFromText(text) &&
      datesNamed(text).length === 0 &&
      !asksYearToDate(text) &&
      (counted.intent === 'product_groups' || (counted.intent === 'revenue_facts' && (!counted.focus || counted.focus === 'headline')));
    const itemed: Classification = itemCount
      ? {
          ...counted,
          intent: 'revenue_facts',
          focus: 'product_breadth',
          recommendedTool: 'GetRevenueSummary',
          groupFilter: undefined,
          unsupportedTopic: counted.unsupportedTopic ?? (asksForAnItemTarget(text) ? 'sku_count' : null),
        }
      : counted;
    if (itemCount) this.logger.warn(`"${text}" asks how many items they buy, so ${counted.intent} was answered with the distinct items`);

    // operational costs is the Operations goal, and the word overview pulls it to the briefing
    const costs = itemed.intent === 'customer_briefing' && OPERATIONAL_COSTS.test(text);
    const distributors = DISTRIBUTORS_FROM.has(itemed.intent) && Boolean(customerName) && asksTheirDistributors(text);
    const costed: Classification =
      costs || distributors
        ? { ...itemed, intent: costs ? 'operations' : 'revenue', recommendedTool: 'GetWhispersByCategory', requiresClarification: false }
        : itemed;
    if (costs) this.logger.warn(`"${text}" asks about operational costs, so customer_briefing was answered from the Operations whispers`);
    if (distributors)
      this.logger.warn(
        `"${text}" asks which other distributors they use, so ${itemed.intent} was answered as not held, then the Revenue whispers`,
      );

    // the year's sales per group is the group figures, and it lands on the account total or on the quarters instead
    const perGroup =
      EACH_GROUP.test(text) &&
      SALES_WORDS.test(text) &&
      !GROUP_MOVEMENT.test(text) &&
      !/\bhow many\b|\bnumber of\b/i.test(text) &&
      !windowFromText(text) &&
      (costed.intent === 'revenue_facts' || (costed.intent === 'period_sales' && asksAboutTheYearOnly(text)));
    const grouped: Classification = perGroup
      ? {
          ...costed,
          intent: 'group_performance',
          groupView: 'size',
          focus: undefined,
          periodWindow: undefined,
          byGroup: undefined,
          recommendedTool: 'GetProductGroupPerformance',
        }
      : costed;
    if (perGroup)
      this.logger.warn(
        `"${text}" asks for the year's sales by each product group, so ${costed.intent} was answered with the group figures`,
      );

    // "how are sales trending" asks for their figures over time, and the word trending pulls it to the trend whispers
    const salesTrend = grouped.intent === 'trending' && HOW_TRENDING.test(text) && !/\bwhispers?\b/i.test(text);
    const trended: Classification = salesTrend ? { ...grouped, intent: 'trend_facts', recommendedTool: 'GetCustomerTrend' } : grouped;
    if (salesTrend) this.logger.warn(`"${text}" asks how their sales are trending, so trending was answered with the trend figures`);

    const researched = this.checkedResearch(trended);
    // the customer types view takes no product group, so a product the model named beside it would be dropped and every type listed instead
    const typedWithAGroup =
      researched.intent === 'portfolio' && researched.portfolioView === 'type_mix' && Boolean(researched.entities.productName?.trim());
    const research: Classification = typedWithAGroup ? { ...researched, portfolioView: 'group_leaders' } : researched;
    if (typedWithAGroup)
      this.logger.warn(
        `"${text}" named ${researched.entities.productName} beside the customer types view, so it was read as the largest accounts in that group`,
      );

    const linesNotPrice = asksForMissingLinesNotPrice(text);
    const asLines = (f: FollowUp): FollowUp =>
      linesNotPrice && f.intent === 'pricing_risk' ? { intent: 'product_groups', groupFilter: 'gap' } : f;
    const lined: Classification =
      linesNotPrice && research.intent === 'pricing_risk'
        ? { ...research, intent: 'product_groups', groupFilter: 'gap', recommendedTool: 'GetCustomerProductGroups' }
        : research;
    if (lined !== research)
      this.logger.warn(`"${text}" asks which lines they buy nothing in with no word about price, so pricing_risk was answered as the gaps`);
    // the model returns these as bare intent names or as objects depending on the turn
    const main: FollowUp = {
      intent: lined.intent,
      itemView: lined.itemView,
      focus: lined.focus,
      groupView: lined.groupView && isGroupView(String(lined.groupView)) ? viewForBothWays(lined.groupView, text) : lined.groupView,
      periodWindow: lined.periodWindow,
      groupFilter: isProductGroupFilter(String(lined.groupFilter)) ? (lined.groupFilter as FollowUp['groupFilter']) : undefined,
    };
    const bothWays = (f: FollowUp): FollowUp =>
      f.groupView && isGroupView(String(f.groupView)) ? { ...f, groupView: viewForBothWays(f.groupView, text) } : f;
    const asks = withoutRepeats(normaliseAlsoAsked(research.alsoAsked, main).map(asLines).map(bothWays), main);
    const withAsks: Classification = asks.length > 0 ? { ...lined, alsoAsked: asks } : { ...lined, alsoAsked: undefined };

    return {
      classification: withAsks,
      customerName,
      period: c.entities.period ?? state.activePeriod ?? null,
      region: c.entities.region ?? state.activeRegion ?? null,
      // not inherited, a history lookup names its item or invoice each turn
      itemCode: c.entities.itemCode ?? null,
      invoiceNumber: c.entities.invoiceNumber ?? null,
      itemQuery: c.entities.itemQuery ?? null,
      latestInvoice: c.entities.latestInvoice ?? false,
      lookupWithoutName: nothingToLookUp,
      keptByReading: ruledOut && !nothingToLookUp,
    };
  }
}
