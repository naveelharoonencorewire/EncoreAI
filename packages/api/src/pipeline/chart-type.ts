import { isAnswerChart } from '@nudge/shared';
import type { AnswerChart } from '@nudge/shared';

export function selectChartType(chart: AnswerChart | undefined, requested?: string): { chart: AnswerChart | undefined; notice: string } {
  if (!requested) return { chart, notice: '' };
  let notice = '';
  if (requested === 'diagram') {
    notice = 'I can show bar, line and pie charts from supported figures, but process diagrams are not supported.';
  } else if (!['pie', 'bar', 'line'].includes(requested)) {
    notice = `I don't support ${requested} charts yet. Supported types are line, bar and pie.`;
  } else if (chart) {
    // a waterfall, strip or sparkline carries meaning a plain bar, line or pie would drop, so it keeps its own kind
    if (!['pie', 'bar', 'line'].includes(chart.kind)) {
      notice = `A ${chart.kind} chart can't be redrawn as a ${requested} chart.`;
    } else if (
      requested === 'pie' &&
      (chart.unit === 'percent' ||
        chart.points.some((p) => p.value < 0) ||
        !chart.points.some((p) => p.value > 0) ||
        /change|growth/i.test(chart.measure))
    ) {
      notice =
        'A pie chart needs a positive total of non-negative amounts or counts; percentages, changes, negative values and an all-zero series cannot be shown as slices.';
    } else if (requested === 'pie' && /calendar year/.test(chart.title) && chart.partial) {
      notice = 'A pie chart would imply comparable whole-year shares, but these calendar-year totals include incomplete periods.';
    } else if (requested === 'line' && chart.kind !== 'line' && !/sales by (month|quarter)/.test(chart.title)) {
      notice = 'A line chart needs a time series; these figures are a category comparison.';
    } else {
      const selected = { ...chart, kind: requested as AnswerChart['kind'] };
      if (isAnswerChart(selected)) return { chart: selected, notice: '' };
    }
  }
  return { chart, notice: notice && chart ? `${notice} Showing a ${chart.kind} chart instead.` : notice };
}

export function chartIntro(chart: AnswerChart, notice: string) {
  return [
    notice,
    `Here is the ${chart.kind === 'pie' ? 'pie chart' : 'chart'}: ${chart.title}.`,
    chart.kind === 'pie' ? "Slices show each value's share of the displayed total; zero values remain in the data table." : '',
  ]
    .filter(Boolean)
    .join(' ');
}
