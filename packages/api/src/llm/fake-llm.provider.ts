import {
  ABOUT_ANSWERS,
  CALL_PREP_N,
  chosenGroups,
  INTENT_CATEGORY,
  jobFor,
  MISSING_LINES_N,
  needsGroup,
  PRODUCT_TYPES_N,
  sameFollowUp,
  windowFromText,
} from '@nudge/shared';
import type { AboutPick, CallPrepDraft, ComparisonPick, MissingLinePick, ProductTypePick } from '@nudge/shared';
import { looksLikeCode, normaliseSpokenCode } from '../resolution/spoken-code';
import { isLapsedItems, isPeriodSales, pickIntent } from '../classification/keyword-intent';
import type {
  ApplicationChoice,
  RecommendationDraft,
  Classification,
  GeneratedAnswer,
  GroupView,
  IndustryDraft,
  IntentName,
  FollowUp,
  ItemSort,
  ItemView,
  PeriodWindow,
  PortfolioView,
  ProductGroupFilter,
  ResearchNeeds,
  RevenueFocus,
  ToolName,
  UnsupportedTopic,
} from '@nudge/shared';
import type {
  ClassifyInput,
  GenerateInput,
  LlmProvider,
  RecommendInput,
  ApplicationInput,
  CallPrepInput,
  ComparisonPickInput,
  MissingLinesInput,
  ProductTypesInput,
} from './llm.provider';
import type { ReplyReading, ReplyReadingInput } from '../classification/reply-reading';

export class FakeLlmProvider implements LlmProvider {
  async pickAbout(question: string): Promise<AboutPick | null> {
    const plain = (s: string): string =>
      s
        .toLowerCase()
        .replace(/[^a-z0-9 ]+/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    return ABOUT_ANSWERS.find((e) => plain(e.question) === plain(question)) ?? null;
  }

  // offline an option named whole in the reply is picked, a reply opening with all or both picks the all option, and a year or period word asks the period
  async replyReading({ reply, options, lastAnswer }: ReplyReadingInput): Promise<ReplyReading> {
    const r = reply.toLowerCase();
    const named = [...options].sort((a, b) => b.length - a.length).find((o) => r.includes(o.toLowerCase()));
    const all = /^\s*(?:all|both|every)\b/.test(r) ? options.find((o) => /^all\b/i.test(o)) : undefined;
    return { option: named ?? all ?? null, asksPeriod: lastAnswer !== null && /\b(?:years?|period|months?|dates?)\b/.test(r) };
  }

  async classify(input: ClassifyInput): Promise<Classification> {
    const routed = await this.route(input);
    const topic = detectUnsupportedTopic(input.text.toLowerCase());
    const alsoAsked = otherIntentsIn(input.text, {
      intent: routed.intent,
      itemView: routed.itemView,
      focus: routed.focus,
      groupView: routed.groupView,
      periodWindow: routed.periodWindow,
    });
    const withTopic = topic ? { ...routed, unsupportedTopic: topic } : routed;
    return alsoAsked.length > 0 ? { ...withTopic, alsoAsked } : withTopic;
  }

  private async route({ text, state }: ClassifyInput): Promise<Classification> {
    const raw = text.trim();
    const t = raw.toLowerCase();

    const invoiceNumber = extractInvoice(raw);
    const entities = {
      customerName: extractCustomer(raw),
      productName: extractProduct(raw),
      period: extractPeriod(t),
      region: extractRegion(raw),
      itemCode: extractItemCode(raw),
      invoiceNumber,
      itemQuery: extractItemQuery(raw),
      latestInvoice: !invoiceNumber && wantsLatestInvoice(t),
    };

    // the offline stand-in for the model's own reading of a visit, which the live router decides
    if (
      /\bvisit brief\b|\bmy visit to\b|\b(?:i'm|i am) (?:seeing|visiting|meeting)\b|\bmeeting (?:at|with)\b|\b(?:brief|prep) me\b/.test(t)
    ) {
      return build('visit_brief', 0.85, entities, null);
    }

    // the offline stand-in for the live router, which is told from state that a job is held and reads the payback question itself
    const heldJob = state?.activeCustomer ? jobFor(state, state.activeCustomer.custId) : null;
    if (heldJob && /\b(?:payback|pays? (?:for )?itself|pay back|return on|save a year|would they save)\b/.test(t)) {
      return build('money_case', 0.85, entities, null);
    }

    // the offline stand-in for the live router's reading of positioning against a maker the account is on
    if (/\b(?:(?:position(?:ing)?|compete|win)\b[^?.]*?\b(?:against|off)|compete\s+with)\s+[A-Z][a-z]/.test(raw)) {
      const at = raw.match(/\bat\s+([A-Z][A-Za-z0-9&'.-]*(?:\s+[A-Z][A-Za-z0-9&'.-]*)*)/)?.[1];
      return build('against_incumbent', 0.85, { ...entities, customerName: at ? tidy(at) : null }, null);
    }

    const wantsAdvice =
      /\b(lead with|recommend|what should i (sell|push|pitch|offer)|what would you (sell|push|pitch|suggest)|should be buying|position (it|this)|how should i (sell|pitch|approach))\b/.test(
        t,
      );
    if (wantsAdvice && !/\b(my|our) (accounts|customers|book)\b/.test(t)) {
      return build('recommendation', 0.85, entities, null);
    }

    // ahead of the refusal since it would otherwise read as off topic
    const aboutATrade =
      /\b(manufacturers?|plants?|factories|factory|industry|industries|sector)\b/.test(t) ||
      /\b(typical|typically|usually|payback|roi|return on investment|common problems)\b/.test(t);
    const namesACompany = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+/.test(raw);
    if (aboutATrade && !namesACompany && !/\b(their|they|them|my|our)\b/.test(t)) {
      return build('industry_knowledge', 0.8, entities, null);
    }

    if (isOffTopic(t)) return build('unsupported_request', 0.95, entities, null);

    // checked before the account routes because several would try
    const needs = researchNeedsOf(t);
    if (needs) {
      return {
        ...build('research', 0.8, entities, null),
        researchSubject: researchSubjectOf(raw) ?? entities.customerName,
        researchNeeds: needs,
        researchSite: siteOf(raw),
      };
    }

    const bookView = portfolioViewOf(t);
    if (bookView) {
      const named = needsGroup(bookView) ? groupAfterIn(raw) : null;
      return {
        ...build('portfolio', 0.85, named ? { ...entities, productName: named } : entities, 'GetPortfolio'),
        portfolioView: bookView,
      };
    }

    const hasCustomer = Boolean(entities.customerName) || Boolean(state?.activeCustomer);

    if (!hasCustomer && /(what should i know|what do i need to know|^help$|what can you do)/.test(t)) {
      return clarify(entities, 'Which customer would you like a briefing on?');
    }

    // a compound question routes on its FIRST part, or the other half contaminates the parameters
    const lead = leadPart(t);
    const intent = pickIntent(lead);
    const focus = intent === 'revenue_facts' ? revenueFocus(lead) : undefined;
    const itemSort = intent === 'item_facts' ? itemSortOf(lead) : undefined;
    const itemView = intent === 'item_facts' ? itemViewOf(lead) : undefined;
    const groupFilter = intent === 'product_groups' ? groupFilterOf(lead) : undefined;
    const groupView = intent === 'group_performance' ? groupViewOf(lead) : undefined;
    const byGroup = intent === 'period_sales' ? wantsGroupSplit(lead) : undefined;
    return build(
      intent,
      intent === 'customer_briefing' ? 0.7 : 0.9,
      entities,
      intentToTool(intent),
      hasCustomer ? [] : ['customer'],
      focus,
      itemSort,
      groupFilter,
      groupView,
      intent === 'period_sales' ? periodWindowOf(lead) : intent === 'item_facts' && namesAPeriod(lead) ? periodWindowOf(lead) : undefined,
      byGroup,
      itemView,
    );
  }

  async industry(question: string): Promise<IndustryDraft> {
    const asked = question.trim().replace(/\?+$/, '');
    const opener = 'A plant of that kind runs on the things you sell, and the usual pressures are downtime, spares and energy.';
    return {
      spoken: `${opener} That is general industry knowledge rather than their own figures. What would you say ${asked} comes down to on their site?`,
      written: `${opener} ${asked} is the sort of thing worth opening on, and this is general industry knowledge rather than their own figures.\n\nWhat would you say ${asked} comes down to on their site?`,
    };
  }

  async lineForApplication({ question, offered }: ApplicationInput): Promise<ApplicationChoice> {
    if (!/\b(building|buildings|plant|site|facility|warehouse|office|offices)\b/i.test(question)) return { application: null, groups: [] };
    const words = question.toLowerCase();
    const picked = offered.filter((g) =>
      g
        .toLowerCase()
        .split(/[^a-z]+/)
        .some((w) => w.length > 3 && words.includes(w)),
    );
    return chosenGroups({ application: question.trim(), groups: picked.length > 0 ? picked : offered.slice(0, 1) }, offered);
  }

  async callPrep({ facts }: CallPrepInput): Promise<CallPrepDraft> {
    const topics = facts.slice(0, CALL_PREP_N).map(
      (f, i) =>
        f
          .split(/[.,]/)[0]
          ?.replace(/\$?[\d,.]+%?/g, '')
          .trim() || `point ${['one', 'two', 'three'][i]}`,
    );
    return {
      questions: topics.map((t) => `What is behind this: ${t}?`),
      actions: topics.map((t) => `Follow up on ${t.toLowerCase()} within the week.`),
    };
  }

  async comparisonPick({ accounts }: ComparisonPickInput): Promise<ComparisonPick | null> {
    const first = accounts[0];
    return first ? { account: first.name, why: 'Its sales are the largest of the three to protect.' } : null;
  }

  async missingLines({ gaps }: MissingLinesInput): Promise<MissingLinePick[]> {
    return gaps.slice(0, MISSING_LINES_N).map((group) => ({
      group,
      general: `Contractors use ${group} on commercial jobs.`,
      fit: `Their customer type suggests they could use ${group}.`,
    }));
  }

  async productTypes({ gaps, bought }: ProductTypesInput): Promise<ProductTypePick[]> {
    return [...gaps, ...bought]
      .slice(0, PRODUCT_TYPES_N)
      .map((group) => ({ group, why: `A line worth raising given what was found about them.` }));
  }

  async recommend({ bundle }: RecommendInput): Promise<RecommendationDraft> {
    const name = bundle.customer.name;
    const lead = bundle.pool?.makers[0]?.manufacturer ?? null;
    const gap = bundle.gaps[0] ?? null;
    const strength = bundle.strengths[0] ?? null;
    let text: string;
    if (bundle.line && lead) {
      text = `For ${bundle.line} at ${name}, I'd lead with ${lead}: it is who sells that line on your book. Who are you using for that today?`;
    } else if (bundle.line) {
      text = `The data does not show who sells ${bundle.line} on your book, so I would not name a maker for ${name}. What they do buy is ${strength?.name ?? 'not recorded'}.`;
    } else if (gap && strength) {
      text = `I'd open with ${gap} at ${name}. They buy ${strength.name}${strength.thisYear ? ` at ${strength.thisYear}` : ''} and nothing in ${gap}. Who are you using for that today?`;
    } else {
      text = `I'd start from what ${name} already buys${strength ? `, which is ${strength.name}` : ''}. Is there a project coming where more of that would fit?`;
    }
    return { spoken: text, written: text };
  }

  async generate({ bundle }: GenerateInput): Promise<GeneratedAnswer> {
    const name = bundle.customer.name;
    if (bundle.whispers.length === 0) {
      const msg = `I don't have anything on ${name} for that.`;
      return { spoken: msg, written: msg, factualClaims: [], suggestedTalkingPoints: [] };
    }
    // no "data as of" line, the UI already shows it under the message
    const lines = bundle.whispers.map((w) => `- ${w.text}`);
    const written = [`## ${name}`, ...lines, ...(bundle.partial ? ['', '_Some sources were unavailable._'] : [])].join('\n');
    const spoken =
      `${name}. ` +
      bundle.whispers
        .slice(0, 3)
        .map((w) => w.shortText ?? w.text)
        .join(' ');
    const factualClaims = bundle.whispers.map((w) => w.text);
    return { spoken, written, factualClaims, suggestedTalkingPoints: [] };
  }
}

function leadPart(t: string): string {
  const parts = questionParts(t);
  return parts.length > 1 ? parts[0] : t;
}

function questionParts(raw: string): string[] {
  return raw
    .split(/[?]+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 3);
}

function otherIntentsIn(raw: string, main: FollowUp): FollowUp[] {
  const parts = questionParts(raw);
  if (parts.length < 2) return [];
  const out: FollowUp[] = [];
  for (const part of parts) {
    const ask = routeOf(part.toLowerCase());
    if (sameFollowUp(ask, main) || out.some((o) => sameFollowUp(o, ask))) continue;
    if (ask.intent === 'unsupported_request' || ask.intent === 'clarification_required') continue;
    out.push(ask);
  }
  return out;
}

const TRADE_PART = /\b(industry|industries|sector)\b/;

const THEIR_FIGURES = /\b(sales|revenue|margin|profit|orders?|items?|price|pricing|spend|returns?)\b/;

function routeOf(t: string): FollowUp {
  // read here and not in pickIntent, which the refusal guard borrows, where an account question must never come back as a trade answer
  if (TRADE_PART.test(t) && !THEIR_FIGURES.test(t)) return { intent: 'industry_knowledge' };
  const intent = pickIntent(t);
  return {
    intent,
    itemView: intent === 'item_facts' ? itemViewOf(t) : undefined,
    focus: intent === 'revenue_facts' ? revenueFocus(t) : undefined,
    groupView: intent === 'group_performance' ? groupViewOf(t) : undefined,
    periodWindow: intent === 'period_sales' ? periodWindowOf(t) : undefined,
  };
}

const STOP = new Set([
  'me',
  'the',
  'my',
  'our',
  'us',
  'it',
  'what',
  'when',
  'where',
  'who',
  'how',
  'is',
  'are',
  'do',
  'does',
  'give',
  'show',
  'tell',
  'can',
  'you',
  'a',
  'an',
  'and',
  'product',
  'i',
  'we',
  'they',
]);
const REGIONS = new Set(['arizona', 'texas', 'california', 'nevada', 'oregon']);

function isOffTopic(t: string): boolean {
  return (
    /\b(book|schedule|set up|arrange)\b[\s\S]*\b(meeting|call|appointment)\b/.test(t) ||
    /\bweather\b/.test(t) ||
    /\b(recipe|cake|bake|cook|tyre|tire|football|joke|poem|holiday|film|movie)\b/.test(t) ||
    /\b(run|write|execute)\b[\s\S]*\b(query|sql|select)\b/.test(t) ||
    /all customers over/.test(t)
  );
}

function periodWindowOf(t: string): PeriodWindow {
  const counted = windowFromText(t);
  if (counted) return counted;
  if (/\b(six months|6 months|half year|last 181)\b/.test(t)) return 'last_6_months';
  if (/\b(quarter|three months|3 months|last 91)\b/.test(t)) return 'last_quarter';
  return 'last_month';
}

function wantsGroupSplit(t: string): boolean {
  return /\b(product groups?|product lines?|categor(y|ies)|by group|per group|breakdown)\b/.test(t);
}

function groupViewOf(t: string): GroupView {
  // ahead of every direction word, since drift is neither grow nor shrink
  if (/\b(drift|drifting|drifted)\b/.test(t)) return 'drift';
  if (/\bconcentrat/.test(t) || /\b(reliant|dependent)\b/.test(t)) return 'concentration';
  // ahead of the direction words, since worst sits in the decline branch and best in the growth one
  if (/\b(margins?|gross profit|profitab)\w*\b/.test(t)) {
    if (/\b(worst|weakest|lowest|thinnest|poorest)\b/.test(t)) return 'margin_low';
    if (/\b(best|strongest|highest|healthiest)\b/.test(t)) return 'margin_high';
    return 'margin';
  }
  // both directions at once takes the growth ordering
  if (/\b(grow|growing)\w*\b/.test(t) && /\b(shrink|declin)\w*\b/.test(t)) return 'growth';
  if (/\b(shrink|declin|falling|dropping|losing|worst)\w*\b/.test(t)) return 'decline';
  if (/\b(grow|growth|increas|rising|drove|driving|best)\w*\b/.test(t)) return 'growth';
  return 'size';
}

function groupFilterOf(t: string): ProductGroupFilter {
  if (
    /\bnot buying\b/.test(t) ||
    /\b(aren'?t|are not|don'?t|do not)\b[\s\S]*\b(buy|buying|purchas)/.test(t) ||
    /\b(missing|gaps?|whitespace|white space|could (we )?sell|gap)\b/.test(t)
  ) {
    return 'gap';
  }
  if (/\b(do|does|are) (they|we)\b[\s\S]*\bbuy\b/.test(t) || /\bbuying (from|in)\b/.test(t)) return 'buying';
  return 'all';
}

function revenueFocus(t: string): RevenueFocus {
  if (
    /\borders?\b/.test(t) ||
    /\baov\b/.test(t) ||
    /\baverage order (value|size)\b/.test(t) ||
    /\bat a loss\b/.test(t) ||
    /\blow[- ]?margin\b/.test(t) ||
    /\blow[- ]?profit\b/.test(t) ||
    /\bnegative[- ]?margin\b/.test(t) ||
    /\bsingle[- ]?(item|line)\b/.test(t)
  ) {
    return 'orders';
  }
  // checked before breadth, or "what does their buying look like" reads as a question about how many items
  if (/\b(sale[s]? base|buying look|buy look|steady buyer|buying pattern)\b/.test(t)) return 'sale_base';
  if (/\b(product groups?|product lines?|products|skus?|items)\b/.test(t)) return 'product_breadth';
  if (/\b(drop[- ]?ship|from stock|stock)\b/.test(t)) return 'fulfilment';
  if (/\b(largest quarter|how consistent|quarterly|each quarter)\b/.test(t)) return 'sales_history';
  return 'headline';
}

function portfolioViewOf(t: string): PortfolioView | undefined {
  const mine = /\b(my|our|i have|i hold|do i have|am i)\b/.test(t);
  if (!mine) return undefined;
  if (/\b(customers?|accounts?)\b/.test(t) && /\b(types?|kinds?)\b/.test(t)) return 'type_mix';
  if (
    /\b(assigned|look after|responsible for)\b/.test(t) ||
    /\b(how many|which|what|list)\b.*\b(customers?|accounts?)\b.*\b(do i have|have i got|am i)\b/.test(t)
  )
    return 'assignments';
  if (/\b(target|targets|targeting|focus on|prioriti[sz]e|chase|go after)\b/.test(t)) return 'opportunity';
  if (/\b(declines?|declining|losing|lost|dropping|falling|shrinking|slipping|down)\b/.test(t)) return 'declines';
  if (/\b(popular|best[- ]selling|top)\b/.test(t) && /\b(items?|products?|skus?|lines?)\b/.test(t) && /\bin\s/.test(t))
    return 'group_items';
  if (/\b(largest|biggest|top|best)\b/.test(t) && /\b(customers?|accounts?)\b/.test(t) && /\bin\s/.test(t)) return 'group_leaders';
  // checked before the account view so "my largest products" is not read as a question about accounts
  if (/\b(largest|biggest|top|popular|best[- ]selling)\b/.test(t) && /\b(items?|products?|skus?|lines?)\b/.test(t)) return 'top_items';
  // after the group view, so naming a group still narrows to it
  if (/\b(smallest|lowest|bottom)\b/.test(t) && /\b(customers?|accounts?)\b/.test(t)) return 'smallest';
  if (/\b(largest|biggest|top|highest)\b/.test(t) && /\b(customers?|accounts?)\b/.test(t)) return 'largest';
  return undefined;
}

function groupAfterIn(raw: string): string | null {
  const m = /\bin\s+(?:the\s+)?(?:product\s+group|group|category)?\s*([a-z][a-z0-9 /&-]*)/i.exec(raw);
  if (!m) return null;
  return (
    m[1]
      .replace(/\b(product\s+group|group|category)\b/gi, '')
      .replace(/[?.]+$/, '')
      .trim() || null
  );
}

function itemViewOf(t: string): ItemView {
  return isLapsedItems(t) ? 'lapsed' : 'top';
}

function namesAPeriod(t: string): boolean {
  return isPeriodSales(t);
}

function itemSortOf(t: string): ItemSort {
  if (/\bunits?\b/.test(t) || /\bvolume\b/.test(t) || /\bquantit/.test(t)) return 'units';
  if (
    /\bmost\s+(frequently|often)\b/.test(t) ||
    /\bmost\s+orders?\b/.test(t) ||
    /\bfrequently ordered\b/.test(t) ||
    /\bhow often\b/.test(t)
  ) {
    return 'orders';
  }
  return 'sales';
}

function intentToTool(intent: IntentName): ToolName | null {
  if (intent === 'customer_briefing') return 'GetCustomerBriefing';
  if (intent === 'revenue_facts') return 'GetRevenueSummary';
  if (intent === 'trend_facts') return 'GetCustomerTrend';
  if (intent === 'item_facts') return 'GetCustomerItems';
  if (intent === 'order_history') return 'GetInvoiceOrSkuHistory';
  if (intent === 'returns_facts') return 'GetCustomerReturns';
  if (intent === 'product_groups') return 'GetCustomerProductGroups';
  if (intent === 'group_performance') return 'GetProductGroupPerformance';
  if (intent === 'price_method') return 'GetPriceMethodMix';
  if (intent === 'period_sales') return 'GetPeriodSales';
  if (intent === 'pricing_risk') return 'GetPricingRisk';
  if (intent === 'frequent_items') return 'GetFrequentItems';
  if (intent === 'opportunity_total') return 'GetOpportunityTotal';
  if (intent === 'portfolio') return 'GetPortfolio';
  if (intent === 'visit_brief') return 'GetAccountScorecard';
  return INTENT_CATEGORY[intent] ? 'GetWhispersByCategory' : null;
}

// only when it really looks like a code, since "item lighting" is a spoken name and belongs in itemQuery
function extractItemCode(raw: string): string | null {
  const m = raw.match(/\b(?:item|sku|part)\s+(?:code\s+|number\s+|#)?([A-Za-z0-9][A-Za-z0-9.\-\s]*?)(?:\s+for\b|[?.,]|$)/i);
  if (!m) return null;
  const candidate = m[1];
  return looksLikeCode(candidate) ? normaliseSpokenCode(candidate) : null;
}

function extractInvoice(raw: string): string | null {
  const m = raw.match(/\binvoice\s+(?:number\s+|no\.?\s+|#)?([A-Za-z0-9][A-Za-z0-9.\-\s]*?)(?:\s+for\b|[?.,]|$)/i);
  if (!m) return null;
  const candidate = m[1];
  return looksLikeCode(candidate) ? normaliseSpokenCode(candidate) : null;
}

function extractItemQuery(raw: string): string | null {
  // drop a trailing "for <customer>" first or the account reads as the product
  const text = raw.replace(/\s+for\s+[A-Z][A-Za-z0-9&'.-]*(?:\s+[A-Z][A-Za-z0-9&'.-]*)*\s*[?.!]?\s*$/, '');
  const attempts: RegExp[] = [
    /\b(?:order|ordered|buy|bought|purchase|purchased|ship|shipped)\s+(?:any\s+|some\s+|the\s+)?([A-Za-z][A-Za-z\s]*?)(?:\s+for\b|\s+from\b|[?.,]|$)/i,
    /\b(?:history|orders)\s+(?:for|on|of)\s+(?:the\s+)?([A-Za-z][A-Za-z\s]*?)(?:\s+for\b|[?.,]|$)/i,
  ];
  for (const re of attempts) {
    const m = text.match(re);
    if (!m) continue;
    const words = m[1].trim();
    // reject filler, pronouns and the nouns of the question itself, or "order history" reads as a product called "history"
    if (!words || STOP.has(words.toLowerCase())) continue;
    if (/^(it|them|this|that|any|some|history|orders?|invoices?|purchases?|anything|something)$/i.test(words)) continue;
    if (looksLikeCode(words)) continue;
    return words;
  }
  return null;
}

function wantsLatestInvoice(t: string): boolean {
  return /\b(last|latest|most recent|previous)\s+(invoice|order|purchase)\b/.test(t);
}

function detectUnsupportedTopic(t: string): UnsupportedTopic | null {
  // checked first, since a whole-book question also matches the topic detectors below and the wider miss is the one worth naming
  if (isAcrossAccounts(t)) return 'across_accounts';
  if (/\bspa\b/.test(t)) return 'spa_arrangement';
  if (/\boverrid/.test(t)) return 'price_overrides';
  if (/how many[^.]*(skus?|individual items)/.test(t)) return 'sku_count';
  return null;
}

function isAcrossAccounts(t: string): boolean {
  return (
    /\bmy (largest|biggest|top) customers\b[\s\S]*\b(in|for|within)\b[\s\S]*\b(product )?(group|category|line)\b/.test(t) ||
    /\b(who|which) (are|of) my (largest|biggest|top) customers\b[\s\S]*\b(product )?(group|category|line)\b/.test(t)
  );
}

function build(
  intent: IntentName,
  confidence: number,
  entities: Classification['entities'],
  recommendedTool: ToolName | null,
  missing: string[] = [],
  focus?: RevenueFocus,
  itemSort?: ItemSort,
  groupFilter?: ProductGroupFilter,
  groupView?: GroupView,
  periodWindow?: PeriodWindow,
  byGroup?: boolean,
  itemView?: ItemView,
): Classification {
  return {
    intent,
    confidence,
    entities,
    missingRequiredFields: missing,
    requiresClarification: false,
    clarificationQuestion: null,
    candidateIntents: [],
    recommendedTool,
    focus,
    itemSort,
    groupFilter,
    groupView,
    periodWindow,
    byGroup,
    itemView,
  };
}

function clarify(entities: Classification['entities'], question: string): Classification {
  return {
    intent: 'clarification_required',
    confidence: 0.5,
    entities,
    missingRequiredFields: ['customer'],
    requiresClarification: true,
    clarificationQuestion: question,
    candidateIntents: [],
    recommendedTool: null,
  };
}

function researchNeedsOf(t: string): ResearchNeeds | null {
  if (/\b(who works|who runs|key people|decision makers?|contacts? at|personnel|plant manager)\b/.test(t)) return 'people';
  if (/\b(spec|specs|specification|datasheet|data sheet|rated|rating|certifi\w*|listed to|dimensions)\b/.test(t)) return 'technical';
  if (/\b(do we (carry|stock|sell)|can we (supply|get)|are we authoris\w*|are we authoriz\w*)\b/.test(t)) return 'availability';
  if (/\b(news|going on at|happening at|announce\w*|press release|expanding|acquisition|hiring)\b/.test(t)) return 'background';
  return null;
}

function researchSubjectOf(raw: string): string | null {
  const m = /\b(?:at|about|for|on|with)\s+([A-Z][A-Za-z0-9&'.-]*(?:\s+[A-Z][A-Za-z0-9&'.-]*)*)/.exec(raw);
  return m && looksLikeName(m[1]) ? tidy(m[1]) : null;
}

function siteOf(raw: string): string | null {
  // "works" is left out on purpose, it is a factory in one sentence and the verb in "who works at" in the next
  const m = /\b(?:site|plant|facility|branch|factory)\s+(?:in|at)\s+([A-Z][A-Za-z0-9&'.-]*(?:\s+[A-Z][A-Za-z0-9&'.-]*)*)/.exec(raw);
  if (m) return tidy(m[1]);
  const named = /\b([A-Z][A-Za-z0-9&'.-]*(?:\s+[A-Z][A-Za-z0-9&'.-]*)*)\s+(?:site|plant|facility|branch|works|factory)\b/.exec(raw);
  return named && looksLikeName(named[1]) ? tidy(named[1]) : null;
}

function looksLikeName(s: string): boolean {
  const w = s.trim();
  return w.length > 0 && !STOP.has(w.toLowerCase()) && !REGIONS.has(w.toLowerCase());
}

function tidy(s: string): string {
  return s.replace(/\s+(in|last|this|before|during|over|and|do|does)\b[\s\S]*$/i, '').trim();
}

function extractCustomer(raw: string): string | null {
  const bare = raw.trim().replace(/[.?!]+$/, '');
  if (/^[A-Z][A-Za-z0-9&'.-]*(\s+[A-Z][A-Za-z0-9&'.-]*)*$/.test(bare) && looksLikeName(bare)) return bare;
  const attempts: RegExp[] = [
    /(?:brief(?:ing)?(?:\s+me)?(?:\s+on)?|about|for|with|of|on)\s+([A-Z][A-Za-z0-9&'.-]*(?:\s+[A-Z][A-Za-z0-9&'.-]*)*)/,
    /\btalk\s+to\s+([A-Z0-9][A-Za-z0-9&'.-]*(?:\s+[A-Z][A-Za-z0-9&'.-]*)*)/,
    /how\s+(?:is|are)\s+([A-Z][A-Za-z0-9&'.-]+)/i,
    /\b(?:does|do)\s+([A-Z][A-Za-z0-9&'.-]+)/i,
    /\b(?:has|have)\s+([A-Z][A-Za-z0-9&'.-]*(?:\s+[A-Z][A-Za-z0-9&'.-]*)*)/,
  ];
  for (const re of attempts) {
    const m = raw.match(re);
    if (m && m[1]) {
      const name = tidy(m[1]);
      if (looksLikeName(name)) return name;
    }
  }
  for (const m of raw.matchAll(/([A-Z][A-Za-z0-9&'.-]+)'s\b/g)) {
    if (looksLikeName(m[1])) return m[1];
  }
  return null;
}

function extractProduct(raw: string): string | null {
  const m = raw.match(/\bproduct\s+([A-Za-z0-9]+)/i);
  if (m) return `Product ${m[1].toUpperCase()}`;
  const line = raw.match(/\bin\s+([a-z]+(?:\s+[a-z]+)?)\s+(?:for|at|with|sales)\b/);
  return line ? line[1] : null;
}

function extractRegion(raw: string): string | null {
  const m = raw.match(/\bin\s+([A-Z][a-zA-Z]+)/);
  if (m && REGIONS.has(m[1].toLowerCase())) return m[1];
  return null;
}

function extractPeriod(t: string): Classification['entities']['period'] {
  if (/last quarter|previous quarter/.test(t)) return 'last_quarter';
  if (/last year|previous year/.test(t)) return 'last_year';
  if (/last 30 days|last month|past month/.test(t)) return 'last_30_days';
  if (/this year/.test(t)) return 'this_year';
  return null;
}
