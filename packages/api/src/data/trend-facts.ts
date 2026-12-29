import type { MetricFact } from '@nudge/shared';
import { metricDisplay, metricValue, ROLLING_YEAR } from './metric-format';

// the change columns hold dollar deltas, so none of them is a percentage
export interface TrendRaw {
  lastYearSales: number | null;
  previousYearSales: number | null;
  yoySalesChange: number | null;
  lastMonthSales: number | null;
  previousMonthSales: number | null;
  momSalesChange: number | null;
}

interface TrendSpec {
  key: string;
  label: string;
  pick: (r: TrendRaw) => number | null;
}

interface PeriodSpec {
  current: TrendSpec;
  previous: TrendSpec;
  change: TrendSpec;
  percent: { key: string; label: string };
  emptyKey: string;
  emptyLabel: string;
}

const NOTHING_ON_RECORD = 'nothing on record';

const PERIODS: PeriodSpec[] = [
  {
    current: { key: 'sales_this_year', label: ROLLING_YEAR, pick: (r) => r.lastYearSales },
    previous: { key: 'sales_previous_year', label: 'Sales previous year', pick: (r) => r.previousYearSales },
    change: { key: 'yoy_sales_change', label: 'Year-over-year change', pick: (r) => r.yoySalesChange },
    percent: { key: 'yoy_sales_change_pct', label: 'Year-over-year change in percent' },
    emptyKey: 'no_previous_year',
    emptyLabel: 'Previous year',
  },
  {
    current: { key: 'sales_last_month', label: 'Sales last month', pick: (r) => r.lastMonthSales },
    previous: { key: 'sales_previous_month', label: 'Sales previous month', pick: (r) => r.previousMonthSales },
    change: { key: 'mom_sales_change', label: 'Month-over-month change', pick: (r) => r.momSalesChange },
    percent: { key: 'mom_sales_change_pct', label: 'Month-over-month change in percent' },
    emptyKey: 'no_previous_month',
    emptyLabel: 'Previous month',
  },
];

function usable(n: number | null | undefined): number | null {
  return n === null || n === undefined || !Number.isFinite(n) ? null : n;
}

function money(spec: TrendSpec, n: number): MetricFact {
  return { key: spec.key, label: spec.label, value: metricValue('money', n), display: metricDisplay('money', n) };
}

function percent(key: string, label: string, change: number, previous: number): MetricFact {
  const rate = change / previous;
  const display = `${rate > 0 ? '+' : ''}${metricDisplay('rate', rate)}`;
  return { key, label, value: metricValue('rate', rate), display };
}

export function buildTrendFacts(raw: TrendRaw): MetricFact[] {
  const facts: MetricFact[] = [];
  for (const period of PERIODS) {
    const current = usable(period.current.pick(raw));
    const previous = usable(period.previous.pick(raw));
    const stored = usable(period.change.pick(raw));
    if (current !== null) facts.push(money(period.current, current));
    // an earlier period of zero is not a comparison
    if (previous === 0) {
      facts.push({ key: period.emptyKey, label: period.emptyLabel, value: null, display: NOTHING_ON_RECORD });
      continue;
    }
    if (previous !== null) facts.push(money(period.previous, previous));
    // the two figures on screen are rounded apart, so the change is taken from them or a rep who subtracts them finds a dollar missing
    const change = current !== null && previous !== null ? metricValue('money', current) - metricValue('money', previous) : stored;
    if (change === null) continue;
    facts.push(money(period.change, change));
    if (previous !== null) facts.push(percent(period.percent.key, period.percent.label, change, metricValue('money', previous)));
  }
  return facts;
}

const MONTH_KEYS = new Set(
  PERIODS[1] ? [PERIODS[1].current.key, PERIODS[1].previous.key, PERIODS[1].change.key, PERIODS[1].percent.key, PERIODS[1].emptyKey] : [],
);

export function yearFactsOnly(facts: readonly MetricFact[]): MetricFact[] {
  return facts.filter((f) => !MONTH_KEYS.has(f.key));
}

// written from the served figures alone so every number in it is already on the allow list
export function trendWorkings(facts: readonly MetricFact[]): string[] {
  const byKey = new Map(facts.map((f) => [f.key, f]));
  const lines: string[] = [];
  for (const period of PERIODS) {
    const now = byKey.get(period.current.key);
    const before = byKey.get(period.previous.key);
    const change = byKey.get(period.change.key);
    const pct = byKey.get(period.percent.key);
    if (!now || !before || !change || !pct) continue;
    lines.push(
      `${change.label}: ${now.display} - ${before.display} = ${change.display}, and ${change.display} / ${before.display} = ${pct.display}`,
    );
  }
  return lines;
}
