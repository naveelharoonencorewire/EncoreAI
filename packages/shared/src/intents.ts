// whisp_typ is the category and each whisper has a channel

export const WHISPER_CATEGORIES = [
  'Revenue',
  'Operations',
  'Pricing',
  'Trending',
  'Monthly',
  'Briefing',
  'Inventory',
  // a feed from the distributor, so only an entity that sends one has any
  'Quotes',
] as const;

export type WhisperCategory = (typeof WHISPER_CATEGORIES)[number];

// quotes are read from the rep's words in code
export const SPOKEN_WHISPER_CATEGORIES = WHISPER_CATEGORIES.filter((c) => c !== 'Quotes');

export const INTENTS = [
  'customer_briefing',
  'revenue',
  'revenue_facts',
  'operations',
  'pricing',
  'trending',
  'trend_facts',
  'item_facts',
  'product_groups',
  'group_performance',
  'price_method',
  'period_sales',
  'pricing_risk',
  'frequent_items',
  'opportunity_total',
  'portfolio',
  'order_history',
  'returns_facts',
  'monthly',
  'inventory',
  'recommendation',
  'visit_brief',
  'money_case',
  'against_incumbent',
  'industry_knowledge',
  'research',
  'clarification_required',
  'unsupported_request',
] as const;

export type IntentName = (typeof INTENTS)[number];

export const NEEDS_AN_ACCOUNT: ReadonlySet<IntentName> = new Set<IntentName>([
  'customer_briefing',
  'recommendation',
  'visit_brief',
  'money_case',
  'against_incumbent',
  'revenue',
  'revenue_facts',
  'operations',
  'pricing',
  'trending',
  'trend_facts',
  'item_facts',
  'product_groups',
  'group_performance',
  'price_method',
  'period_sales',
  'pricing_risk',
  'frequent_items',
  'opportunity_total',
  'order_history',
  'returns_facts',
  'monthly',
  'inventory',
]);

export const TOOLS = [
  'GetCustomerBriefing',
  'GetWhispersByCategory',
  'GetRevenueSummary',
  'GetCustomerTrend',
  'GetCustomerItems',
  'GetInvoiceOrSkuHistory',
  'GetCustomerReturns',
  'GetCustomerProductGroups',
  'GetOpportunityTotal',
  'GetProductGroupPerformance',
  'GetPriceMethodMix',
  'GetPeriodSales',
  'GetPricingRisk',
  'GetFrequentItems',
  'GetPortfolio',
  'GetAccountScorecard',
] as const;

export type ToolName = (typeof TOOLS)[number];

export const INTENT_CATEGORY: Readonly<Partial<Record<IntentName, WhisperCategory>>> = {
  revenue: 'Revenue',
  operations: 'Operations',
  pricing: 'Pricing',
  trending: 'Trending',
  monthly: 'Monthly',
  inventory: 'Inventory',
};

export function isWhisperCategory(value: string): value is WhisperCategory {
  return (WHISPER_CATEGORIES as readonly string[]).includes(value);
}
