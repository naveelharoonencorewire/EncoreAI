import { requestsChart } from '@nudge/shared';

// only an explicit request turns a chart on, a bare follow-up draws the last answer's own data, and a named question runs through normal routing
export function chartRequest(text: string): { requested: boolean; followUp: boolean; question: string; kind?: string } {
  if (!requestsChart(text)) return { requested: false, followUp: false, question: text };
  const typePattern =
    /\b(pie|bar|line|scatter|area|histogram|donut|doughnut|bubble|radar|waterfall|heatmap|stacked(?:\s+bar)?|3d(?:\s+pie)?)\s+(?=charts?\b|graphs?\b|plots?\b)/gi;
  const kind = /\b(?:process\s+flows?|flowcharts?|diagrams?)\b/i.test(text)
    ? 'diagram'
    : [...text.matchAll(typePattern)][0]?.[1].toLowerCase();
  const untyped = text.replace(typePattern, '');
  const remainder = untyped
    .replace(/^\s*is\s+(?:this|that|it)\s+something\s+you\s+(?:can|could)\b/i, ' ')
    .replace(/\bi\s+(?:can't|cannot|don't|do not)\s+see\s+(?:(?:a|the)\s+)?(?:visual|chart|graph)\b/gi, ' ')
    .replace(/\bi(?:'m| am)\s+asking\s+you\s+to\b/gi, ' ')
    .replace(/\btry\s+again\b/gi, ' ')
    .replace(/\b(?:those|these|that|this)\s+sales\b/gi, ' ')
    .replace(/\b(?:can|could|would|will)\s+you\b/gi, ' ')
    .replace(/\b(?:show|give|make|create|draw|put|turn|display|present)\b/gi, ' ')
    .replace(/\b(?:charts?|graphs?|plots?|visuals?|visuali[sz](?:e|ations?))\b/gi, ' ')
    .replace(
      /\b(?:but|to|me|us|please|a|an|the|as|in|into|on|of|for|that|this|it|them|those|these|data|figures|results|numbers|instead|visual|bar|line)\b/gi,
      ' ',
    )
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .trim();
  let question = untyped
    .replace(/\b(?:as|in|on)\s+(?:a\s+)?(?:(?:bar|line)\s+)?(?:chart|graph|visual)\b/gi, ' ')
    .replace(/\b(?:chart|graph|plot|visuals?|visuali[sz](?:e|ations?))\b/gi, 'show')
    .replace(/\s+/g, ' ')
    .trim();
  // in a chart request "annual sales" means calendar years, and the typed question without a chart keeps the rolling annual summary
  question = question.replace(/\bannual sales\b/gi, 'calendar-year sales');
  // an annual total is one point, so a sales graph over a rolling year asks for the monthly ledger series in place of the annual rollup
  const rollingYear = /\b(?:over|during|for|in)\s+(?:the\s+)?(?:last|past)\s+(?:year|(?:12|twelve)\s+months)\b/i.test(text);
  const breakdown =
    /\b(?:by|per|each|monthly|quarterly|daily|weekly|compare|versus|vs|against|items?|products?|groups?|categories|margin|units|orders|years)\b|\bmonth[\s-]+by[\s-]+month\b|\byear[\s-]+(?:over|on)[\s-]+year\b|\b(?:19|20)\d{2}\b/i.test(
      text,
    );
  if (rollingYear && /\bsales\b/i.test(text) && !breakdown) question = question.replace(/\bsales\b/i, 'monthly sales');
  return { requested: true, followUp: remainder.length === 0, question, kind };
}

export const NO_CHART =
  "A chart isn't available for this answer. I can show supported sales series or comparisons, but not every total, metric or combined answer can be charted.";

export const NO_SEPARATE_CHARTS = 'I can show one chart per request. Please ask for one view at a time, such as monthly sales.';

export function asksForSeparateCharts(text: string): boolean {
  return /\bseparate\s+(?:charts?|graphs?|visuals?|visuali[sz]ations?)\b|\bone\s+of\s+each\b.*\bone\s+for\b/i.test(text);
}

// only a period/chart clause can extend a question waiting for its account, never a new named request
export function isChartClause(text: string): boolean {
  return /^\s*(?:over|for|in|during)\s+(?:the\s+)?(?:last|past)\s+(?:\d+|three|six|twelve)\s+months?\s+(?:as|in)\s+(?:a\s+)?(?:(?:line|bar|pie)\s+)?(?:chart|graph|visual)\s*[.!?]*\s*$/i.test(
    text,
  );
}

export const NO_OPPORTUNITY_CHART =
  "Opportunity summaries aren't supported as charts yet. I can visualize monthly sales or product sales when those figures are available.";
