import {
  INDUSTRY_TOOL,
  INTENT_CATEGORY,
  isResearchNeeds,
  RECOMMEND_TOOL,
  RESEARCH_TOOL,
  VISIT_BRIEF_TOOL,
  PAYBACK_TOOL,
  INCUMBENT_TOOL,
  isGroupView,
  isItemSort,
  isItemView,
  isPeriodWindow,
  isPortfolioView,
  isProductGroupFilter,
  isRevenueFocus,
  isWhisperCategory,
} from '@nudge/shared';
import type { Classification, IntentName, RealtimeToolCallRequest, ToolName } from '@nudge/shared';

const INTENT_OF: Readonly<Partial<Record<ToolName, IntentName>>> = {
  GetCustomerBriefing: 'customer_briefing',
  GetRevenueSummary: 'revenue_facts',
  GetCustomerTrend: 'trend_facts',
  GetCustomerItems: 'item_facts',
  GetInvoiceOrSkuHistory: 'order_history',
  GetCustomerReturns: 'returns_facts',
  GetCustomerProductGroups: 'product_groups',
  GetOpportunityTotal: 'opportunity_total',
  GetProductGroupPerformance: 'group_performance',
  GetPriceMethodMix: 'price_method',
  GetPeriodSales: 'period_sales',
  GetPricingRisk: 'pricing_risk',
  GetFrequentItems: 'frequent_items',
  GetPortfolio: 'portfolio',
};

// a category the model made up is no question at all
function intentOfCategory(category: string): IntentName {
  if (!isWhisperCategory(category)) return 'unsupported_request';
  const found = (Object.entries(INTENT_CATEGORY) as [IntentName, string][]).find(([, c]) => c === category);
  return found ? found[0] : 'customer_briefing';
}

function intentOfOneMeasure(words: string): { intent: IntentName; focus?: 'orders' } {
  if (/\b(?:previous|last)\s+year\b|\byear on year\b|\bpercent\w*\b|\btrend\w*\b|\bgr[eo]w\w*\b|\bchange\b/i.test(words))
    return { intent: 'trend_facts' };
  if (/\borders?\b|\border (?:count|value)\b/i.test(words)) return { intent: 'revenue_facts', focus: 'orders' };
  return { intent: 'revenue_facts' };
}

// neither the names tool nor the briefing ranks groups, so the largest are answered from the figures, unless the words ask for gaps or a briefing
const ASKS_GROUP_SIZE = /\b(?:largest|biggest|top|best[\s-]+selling)\s+(?:product\s+)?(?:groups?|categor(?:y|ies)|lines?)\b/i;
const ASKS_GROUP_GAPS = /\b(?:potential|gaps?|missing|could|opportunit\w*|not\s+buy\w*|aren'?t\s+buy\w*|don'?t\s+buy)\b/i;
const ASKS_A_BRIEFING = /\b(?:brief\w*|prep\w*|meeting|overview|run\s+me\s+through|tell\s+me\s+about)\b/i;

function asksGroupSize(tool: ToolName, words: string): boolean {
  if (tool !== 'GetCustomerProductGroups' && tool !== 'GetCustomerBriefing') return false;
  if (tool === 'GetCustomerBriefing' && ASKS_A_BRIEFING.test(words)) return false;
  return ASKS_GROUP_SIZE.test(words) && !ASKS_GROUP_GAPS.test(words);
}

function slot(value: string | null | undefined): string | null {
  const v = (value ?? '').trim();
  return v.length > 0 ? v : null;
}

export function comparedInCall(req: RealtimeToolCallRequest): string[] {
  if (req.name !== 'GetAccountScorecard') return [];
  return [req.arguments.customerName, ...(req.arguments.otherCustomers ?? '').split(/\s*,\s*|\s+and\s+/)]
    .map((s) => (s ?? '').trim())
    .filter(Boolean);
}

const INTENT_OF_TOOL: Readonly<Record<string, IntentName>> = {
  [RESEARCH_TOOL]: 'research',
  [INDUSTRY_TOOL]: 'industry_knowledge',
  [RECOMMEND_TOOL]: 'recommendation',
  [VISIT_BRIEF_TOOL]: 'visit_brief',
  [PAYBACK_TOOL]: 'money_case',
  [INCUMBENT_TOOL]: 'against_incumbent',
};

export function toClassification(req: RealtimeToolCallRequest, words: string): Classification | null {
  const a = req.arguments;
  const tool = req.name as ToolName;
  const oneCard = tool === 'GetAccountScorecard' ? intentOfOneMeasure(words) : null;
  const groupSize = asksGroupSize(tool, words);
  const intent: IntentName | undefined =
    tool === 'GetWhispersByCategory'
      ? intentOfCategory((a.category ?? '').trim())
      : groupSize
        ? 'group_performance'
        : (oneCard?.intent ?? INTENT_OF[tool] ?? INTENT_OF_TOOL[req.name]);
  if (!intent) return null;
  const period = (a.period ?? '').trim();
  const focus = (a.focus ?? '').trim();
  const view = (a.view ?? '').trim();
  const sort = (a.sort ?? '').trim();
  const filter = (a.filter ?? '').trim();
  const needs = (a.needs ?? '').trim();
  return {
    intent,
    confidence: 1,
    entities: {
      customerName: slot(a.customerName),
      productName: slot(a.productName),
      period: null,
      region: null,
      itemCode: slot(a.itemCode),
      invoiceNumber: slot(a.invoiceNumber),
      itemQuery: slot(a.itemQuery),
      latestInvoice: a.latestInvoice === true,
      itemTotal: a.itemTotal === true,
    },
    missingRequiredFields: [],
    requiresClarification: false,
    clarificationQuestion: null,
    candidateIntents: [],
    recommendedTool: null,
    focus: oneCard?.focus ?? (isRevenueFocus(focus) ? focus : undefined),
    itemSort: isItemSort(sort) ? sort : undefined,
    itemView: isItemView(view) ? view : undefined,
    groupFilter: !groupSize && isProductGroupFilter(filter) ? filter : undefined,
    groupView: groupSize ? 'size' : isGroupView(view) ? view : undefined,
    portfolioView: tool === 'GetPortfolio' && isPortfolioView(view) ? view : undefined,
    periodWindow: isPeriodWindow(period) ? period : undefined,
    byGroup: a.byGroup === true ? true : undefined,
    // kept on the trade call too, since a maker named there is looked up under what the model wrote
    ...(req.name === RESEARCH_TOOL || req.name === INDUSTRY_TOOL ? { researchSubject: slot(a.subject) } : {}),
    ...(req.name === RESEARCH_TOOL
      ? {
          researchNeeds: isResearchNeeds(needs) ? needs : 'background',
          researchSite: slot(a.site),
          ...(a.specificQuestion ? { informationSource: 'web' as const, researchScope: 'focused' as const } : {}),
        }
      : {}),
  };
}
