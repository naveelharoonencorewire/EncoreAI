import { PERIOD_BUCKETS, PERIOD_LABEL } from '@nudge/shared';
import type { GroupPerformance, MetricFact, PeriodWindow, WhisperCategory } from '@nudge/shared';
import type { MonthlyGroupRow, MonthlyRow } from './data-provider';
import { metricFact } from './metric-format';

export const PERIOD_GROUP_TOP_N = 5;

// a bucket that is null contributes nothing, which is not the same as contributing a zero
function sumBuckets(series: (number | null)[], from: number, count: number): number | null {
  const slice = series.slice(from, from + count);
  const real = slice.filter((n): n is number => n !== null && Number.isFinite(n));
  return real.length === 0 ? null : real.reduce((s, n) => s + n, 0);
}

interface Window {
  sales: number | null;
  cost: number | null;
}

function windows(row: MonthlyRow, window: PeriodWindow, from = 0, buckets?: number): { now: Window; before: Window } {
  const n = buckets ?? PERIOD_BUCKETS[window];
  // a stretch running off the end of the series would sum the few buckets that exist under a label naming the whole period
  const fits = from + n + n <= row.sales.length;
  return {
    now: { sales: sumBuckets(row.sales, from, n), cost: sumBuckets(row.costs, from, n) },
    before: fits ? { sales: sumBuckets(row.sales, from + n, n), cost: sumBuckets(row.costs, from + n, n) } : { sales: null, cost: null },
  };
}

export function buildPeriodFacts(
  row: MonthlyRow,
  window: PeriodWindow,
  allowed: readonly WhisperCategory[],
  wantsMargin = false,
  from = 0,
  said?: string | null,
  buckets?: number,
  earlierSaid?: string | null,
): MetricFact[] {
  const { now, before } = windows(row, window, from, buckets);
  const label = said ?? PERIOD_LABEL[window];
  const facts: MetricFact[] = [];
  if (now.sales === null) return facts;

  // "Sales in May 2025 before that" names the wrong month, and the stretch behind year to date is not the same months a year earlier, so both are named outright
  const earlier = earlierSaid ?? (said ? 'the month before' : `${label} before that`);
  facts.push(metricFact('period_sales', `Sales in ${label}`, 'money', now.sales));
  if (before.sales !== null) {
    facts.push(metricFact('period_previous_sales', `Sales in ${earlier}`, 'money', before.sales));
    facts.push(metricFact('period_change', 'Change between the two', 'money', now.sales - before.sales));
  }

  if (!allowed.includes('Pricing') || !wantsMargin) return facts;
  if (now.cost !== null && now.sales !== 0) {
    facts.push(metricFact('period_gross_profit', `Gross profit in ${label}`, 'money', now.sales - now.cost));
    facts.push(metricFact('period_margin', `Gross margin in ${label}`, 'rate', (now.sales - now.cost) / now.sales));
  }
  if (before.cost !== null && before.sales !== null && before.sales !== 0) {
    facts.push(
      metricFact('period_previous_margin', 'Gross margin in the period before that', 'rate', (before.sales - before.cost) / before.sales),
    );
  }
  return facts;
}

export function buildPeriodGroups(
  rows: MonthlyGroupRow[],
  window: PeriodWindow,
  allowed: readonly WhisperCategory[],
  buckets?: number,
  from = 0,
  said?: string | null,
  // narrowing to one has to happen before the list is cut
  limit: number | null = PERIOD_GROUP_TOP_N,
): GroupPerformance[] {
  const n = buckets ?? PERIOD_BUCKETS[window];
  const label = said ?? PERIOD_LABEL[window];
  const hasPricing = allowed.includes('Pricing');
  const out: GroupPerformance[] = [];
  for (const row of rows) {
    const sales = sumBuckets(row.sales, from, n);
    if (sales === null || sales === 0) continue;
    const before = sumBuckets(row.sales, from + n, n);
    const cost = sumBuckets(row.costs, from, n);
    const facts: MetricFact[] = [metricFact('group_sales', `Sales in ${label}`, 'money', sales)];
    if (hasPricing && cost !== null) {
      facts.push(metricFact('group_gross_profit', 'Gross profit', 'money', sales - cost));
      facts.push(metricFact('group_margin', 'Gross margin', 'rate', (sales - cost) / sales));
    }
    if (before !== null) facts.push(metricFact('group_change', 'Change on the period before', 'money', sales - before));
    out.push({ name: row.name, facts, sales, changeValue: before === null ? null : sales - before });
  }
  const ranked = out.sort((a, b) => b.sales - a.sales);
  return limit === null ? ranked : ranked.slice(0, limit);
}
