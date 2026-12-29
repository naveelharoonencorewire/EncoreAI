export const ANSWER_CHART_KINDS = ['bar', 'line', 'pie', 'sparkline', 'waterfall', 'strip'] as const;
export type AnswerChartKind = (typeof ANSWER_CHART_KINDS)[number];

// built by the server from scoped tool results, never from text a model wrote
export interface AnswerChart {
  kind: AnswerChartKind;
  title: string;
  measure: string;
  unit: 'money' | 'count' | 'percent';
  period: string;
  source: string;
  asOf: string;
  partial: boolean;
  // a waterfall starts and ends on a total with one signed step per point between; a strip marks one point as the account's own
  points: { label: string; value: number; display: string }[];
  // what a part of the chart holds that its labels can't say, such as what a waterfall's remainder step covers
  note?: string;
  // the label of the strip's point that is the account itself, drawn apart from the benchmarks beside it
  highlight?: string;
}

// a waterfall's steps are summed in code from the same values, so a gap wider than rounding means the chart is wrong
const WATERFALL_SLACK = 0.5;

function waterfallAddsUp(points: AnswerChart['points']): boolean {
  if (points.length < 3) return false;
  const steps = points.slice(1, -1).reduce((sum, p) => sum + p.value, 0);
  return Math.abs(points[0].value + steps - points[points.length - 1].value) <= WATERFALL_SLACK;
}

export const VISUAL_OFFER = 'Would you like to see a visual of these results?';

export function requestsChart(text: string): boolean {
  const negative =
    /\b(?:no|without)\s+(?:(?:a|any|the|bar|line|pie|scatter|area|donut|doughnut)\s+)*(?:charts?|graphs?|diagrams?|visuals?|visuali[sz]ations?)\b|\b(?:don't|do not|never)\s+(?:(?:show|give|include|add|make|create|me|us|a|any|the|bar|line|pie|scatter|area|donut|doughnut)\s+)*(?:charts?|graphs?|plots?|diagrams?|visuals?|visuali[sz](?:e|ations?))\b/i.test(
      text,
    );
  const visual = /\bvisuals?(?=\s+(?:of|for|on|about|instead|please|that|this)\b|\s*[,;:.!?]+(?:\s|$)|\s*$)/i.test(text);
  return !negative && (visual || /\b(?:charts?|graphs?|plots?|diagrams?|flowcharts?|visuali[sz](?:e|ations?))\b/i.test(text));
}

// this also guards old saved answers and the SVG geometry against malformed data
export function isAnswerChart(value: unknown): value is AnswerChart {
  if (!value || typeof value !== 'object') return false;
  const c = value as AnswerChart;
  return (
    (ANSWER_CHART_KINDS as readonly string[]).includes(c.kind) &&
    ['money', 'count', 'percent'].includes(c.unit) &&
    [c.title, c.measure, c.period, c.source, c.asOf].every((s) => typeof s === 'string' && s.trim().length > 0) &&
    typeof c.partial === 'boolean' &&
    Array.isArray(c.points) &&
    c.points.length >= 2 &&
    c.points.length <= 24 &&
    c.points.every(
      (p) =>
        p &&
        typeof p.label === 'string' &&
        p.label.trim() &&
        typeof p.display === 'string' &&
        p.display.trim() &&
        typeof p.value === 'number' &&
        Number.isFinite(p.value),
    ) &&
    new Set(c.points.map((p) => p.label)).size === c.points.length &&
    (c.note === undefined || (typeof c.note === 'string' && c.note.trim().length > 0)) &&
    (c.kind !== 'pie' || (c.unit !== 'percent' && c.points.every((p) => p.value >= 0) && c.points.some((p) => p.value !== 0))) &&
    (c.kind !== 'waterfall' || waterfallAddsUp(c.points)) &&
    (c.kind === 'strip' ? c.points.some((p) => p.label === c.highlight) : c.highlight === undefined)
  );
}
