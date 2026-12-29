import type { IntentName } from '@nudge/shared';

// exported because the real classifier borrows these as a safety net
export function pickIntent(t: string): IntentName {
  // returns first, or "how many returns" reads as an order question
  if (/\breturns?\b/.test(t) || /\bsent back\b/.test(t) || /\bgave back\b/.test(t)) return 'returns_facts';
  if (isFrequentItems(t)) return 'frequent_items';
  // checked before pricing, or an SPA question reaches the pricing whispers and comes back as margin text
  if (isPriceMethod(t)) return 'price_method';
  // checked before pricing so "where am I priced too low" reaches the figures
  if (isPricingRisk(t)) return 'pricing_risk';
  if (isLapsedItems(t)) return 'item_facts';
  // checked before pricing and before item_facts so "biggest product groups" is not read as top items
  if (isGroupPerformance(t)) return 'group_performance';
  // ahead of period_sales, or "the biggest changes last month" is answered as a sales total and loses what changed
  if (isTrendFacts(t)) return 'trend_facts';
  if (isPeriodSales(t)) return 'period_sales';
  if (/\b(pricing|price|margins?|discount\w*|override|profit\w*)\b/.test(t)) return 'pricing';
  if (isOrderHistory(t)) return 'order_history';
  // checked before revenue_facts so "best selling items" is not read as a product count
  if (isItemFacts(t)) return 'item_facts';
  // checked before revenue_facts, whose product-breadth branch owns "how many product groups"
  if (isProductGroups(t)) return 'product_groups';
  if (isOpportunityTotal(t)) return 'opportunity_total';
  // kept margin-free, margin and profit are Pricing-gated and would surface through Revenue here
  if (isRevenueFacts(t)) return 'revenue_facts';
  if (/\b(trend|trending|declin|dropping|falling|growth|year over year)\b/.test(t)) return 'trending';
  if (/\b(order|orders|returns?|invoice|delivery|drop ship|operations)\b/.test(t)) return 'operations';
  if (/\b(stock|inventory|reorder|lead time)\b/.test(t)) return 'inventory';
  if (/\b(this month|last month|monthly)\b/.test(t)) return 'monthly';
  if (/\b(revenue|sales|buying|wallet|opportunit|spend|purchas)\b/.test(t)) return 'revenue';
  return 'customer_briefing';
}

function isOpportunityTotal(t: string): boolean {
  const totalling = /\b(total|sum|altogether|all together|combined|overall)\b/.test(t) || /\badd (it |them )?up\b/.test(t);
  if (!totalling) return false;
  return /\b(potential|opportunit\w*|upside|worth|revenue)\b/.test(t);
}

function isFrequentItems(t: string): boolean {
  return (
    /\b(too|very|most)\s+(often|frequently)\b/.test(t) ||
    /\border(ing|ed)?\b[\s\S]*\btoo (often|frequently)\b/.test(t) ||
    /\bfrequently ordered items?\b/.test(t) ||
    /\border frequency\b/.test(t)
  );
}

function isPricingRisk(t: string): boolean {
  return (
    /(similar|comparable|other|peer) customers?[\s\S]*\bpay\b/.test(t) ||
    /\bpriced too low\b/.test(t) ||
    /\bunder ?priced\b/.test(t) ||
    /\bunderpriced\b/.test(t) ||
    /\bbelow (the )?(margin )?trigger\b/.test(t) ||
    /\b(where|which)\b[\s\S]*\b(ask for more price|raise (the )?price|price increase)\b/.test(t) ||
    /\bleaving money\b/.test(t) ||
    /\bmargin (leak|erosion)\b/.test(t)
  );
}

const COUNTED = '(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\\s+';

export function isPeriodSales(t: string): boolean {
  return (
    new RegExp(`\\b(last|past|previous)\\s+(${COUNTED})?(day|week|month|quarter)s?\\b`).test(t) ||
    /\bthis (month|quarter)\b/.test(t) ||
    /\b(month|quarter) to date\b/.test(t)
  );
}

function isPriceMethod(t: string): boolean {
  return (
    /\bspa\b/.test(t) ||
    /\b(special|pricing|price) agreements?\b/.test(t) ||
    /\boverrid/.test(t) ||
    /\bprice method\b/.test(t) ||
    /\bcontract pric/.test(t)
  );
}

function isGroupPerformance(t: string): boolean {
  if (/\b(drift|drifting|drifted)\b/.test(t)) return true;
  if (/\bconcentrat/.test(t) || /\bhow (reliant|dependent)\b/.test(t)) return true;
  if (/\b(drove|driving|behind|coming from)\b/.test(t) && /\b(growth|grown|increase|decline|drop)\b/.test(t)) return true;
  const aboutGroups = /\b(product groups?|product lines?|product categor(y|ies)|categor(y|ies))\b/.test(t);
  if (!aboutGroups) return false;
  // a count question is answered from the revenue summary and must not be stolen by a figures question
  if (/\bhow many\b/.test(t) || /\bnumber of\b/.test(t)) return false;
  return (
    /\b(largest|biggest|main|top|by size)\b/.test(t) ||
    /\b(sales|revenue|spend|worth)\b/.test(t) ||
    /\b(margins?|gross profit|profitab)\w*\b/.test(t) ||
    /\b(grow|growing|growth|shrink|shrinking|declin|falling|dropping|rising)\w*\b/.test(t)
  );
}

function isProductGroups(t: string): boolean {
  const aboutGroups = /\b(product groups?|product lines?|product categor(y|ies)|categor(y|ies))\b/.test(t);
  if (!aboutGroups) return false;
  if (/\bhow many\b/.test(t) || /\bnumber of\b/.test(t)) return false;
  return (
    /\b(what|which|name|list|show|tell me)\b/.test(t) ||
    /\bnot buying\b/.test(t) ||
    /\b(aren'?t|are not|don'?t|do not)\b[\s\S]*\b(buy|buying|purchas)/.test(t) ||
    /\b(missing|gaps?|whitespace|white space)\b/.test(t)
  );
}

function isRevenueFacts(t: string): boolean {
  return (
    /\b(how many|number of)\s+orders?\b/.test(t) ||
    /\btotal orders?\b/.test(t) ||
    /\border count\b/.test(t) ||
    /\baverage order (value|size)\b/.test(t) ||
    /\baov\b/.test(t) ||
    /\borders?\b[\s\S]*\b(sold|placed)\b/.test(t) ||
    /\b(sold|selling|order(s|ed)?)\b[\s\S]*\bat a loss\b/.test(t) ||
    /\blow[- ]?margin orders?\b/.test(t) ||
    /\blow[- ]?profit orders?\b/.test(t) ||
    /\bnegative[- ]?margin\b/.test(t) ||
    /\b(small|single[- ]?item|single[- ]?line|large|normal)\s+orders?\b/.test(t) ||
    /\bsale[s]? base\b/.test(t) ||
    /\b(buying|buy) look\b/.test(t) ||
    /\bsteady buyer\b/.test(t) ||
    /\bbuying pattern\b/.test(t) ||
    /\bhow many\s+(product groups?|products|product lines?|items|skus?)\b/.test(t) ||
    /\b(product groups?|product lines?)\b/.test(t) ||
    /\blargest quarter\b/.test(t) ||
    /\bhow consistent\b/.test(t) ||
    /\bquarterly\b/.test(t) ||
    /\b(drop[- ]?ship|from stock|sales from stock)\b/.test(t) ||
    /\b(annual|total|yearly)\s+sales\b/.test(t) ||
    /\bsales (last|this) year\b/.test(t) ||
    /\bhow much did\b[\s\S]*\b(buy|spend|purchase|purchased)\b/.test(t)
  );
}

function isTrendFacts(t: string): boolean {
  return (
    /\byear[- ]?over[- ]?year\b/.test(t) ||
    /\by[- ]?o[- ]?y\b/.test(t) ||
    /\bmonth[- ]?over[- ]?month\b/.test(t) ||
    /\bm[- ]?o[- ]?m\b/.test(t) ||
    /\bbiggest changes?\b/.test(t) ||
    /\bhow (are|is)\b[\s\S]*\btrending\b/.test(t) ||
    /\b(growing or shrinking|grown or shrunk)\b/.test(t)
  );
}

export function isLapsedItems(t: string): boolean {
  return (
    /\b(stopped|no longer|dropped off|fallen away|fell away|gone quiet|lapsed)\b/.test(t) ||
    /\bused to (buy|order|purchase)\b/.test(t) ||
    /\b(not|aren'?t|haven'?t)\b[\s\S]*\b(buying|bought|ordered)\b[\s\S]*\b(any ?more|since|recently)\b/.test(t)
  );
}

function isItemFacts(t: string): boolean {
  return (
    isLapsedItems(t) ||
    /\bbest[- ]?selling\b/.test(t) ||
    /\btop[- ]?selling\b/.test(t) ||
    /\bbest sellers?\b/.test(t) ||
    /\b(top|biggest|most popular|popular)\s+(items?|skus?|products?|sellers?|lines?)\b/.test(t) ||
    /\bwhich\s+(items?|skus?|products?)\b[\s\S]*\b(sell|selling|buy(?:ing)? most|most|popular)\b/.test(t) ||
    /\bkey items?\b/.test(t) ||
    /\btop items?\b/.test(t)
  );
}

function isOrderHistory(t: string): boolean {
  return (
    /\binvoice\b/.test(t) ||
    /\border history\b/.test(t) ||
    /\bpurchase history\b/.test(t) ||
    /\blast order(ed)?\b/.test(t) ||
    /\bwhen (did|was)\b[\s\S]*\b(order|ordered|buy|bought|purchase[d]?)\b/.test(t)
  );
}
