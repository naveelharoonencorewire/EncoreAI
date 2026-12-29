import { SCORECARD_ROWS, SCORECARD_TWO_YEAR_ROWS } from '@nudge/shared';
import type { MetricFact, RevenueFact, WhisperCategory } from '@nudge/shared';
import { accountOrderValue } from './revenue-facts';
import { metricDisplay, metricValue } from './metric-format';
import { buildTrendFacts } from './trend-facts';

const LABEL = new Map([...SCORECARD_ROWS, ...SCORECARD_TWO_YEAR_ROWS].map((r) => [r.key, r.label]));

// the feed each row follows, the same gates the revenue answer uses, so a login without margins gets a thinner card and not a refusal
const FEED: Record<string, WhisperCategory> = {
  gross_margin_pct: 'Pricing',
  previous_gross_margin_pct: 'Pricing',
  total_orders: 'Operations',
  previous_total_orders: 'Operations',
  average_order_value: 'Operations',
  previous_average_order_value: 'Operations',
};

// margin and order value taken over both years together, with no averaging of the two
function overTwoYears(
  pick: (key: string) => number | null,
  before: { orders: number | null; sales: number | null } | null,
  allowed: readonly WhisperCategory[],
): MetricFact[] {
  const out: MetricFact[] = [];
  const add = (key: string, kind: 'money' | 'rate' | 'count', n: number): void => {
    out.push({ key, label: '', value: metricValue(kind, n), display: metricDisplay(kind, n) });
  };
  const now = pick('annual_sales');
  const was = pick('previous_annual_sales');
  if (allowed.includes('Revenue') && now !== null && was !== null) add('two_year_sales', 'money', now + was);
  const profitNow = pick('gross_profit');
  const profitWas = pick('previous_gross_profit');
  if (allowed.includes('Pricing') && now !== null && was !== null && profitNow !== null && profitWas !== null && now + was > 0)
    add('two_year_gross_margin_pct', 'rate', (profitNow + profitWas) / (now + was));
  const ordersNow = pick('total_orders');
  const ordersWas = before?.orders ?? null;
  if (allowed.includes('Operations') && ordersNow !== null && ordersWas !== null) {
    add('two_year_orders', 'count', ordersNow + ordersWas);
    const value = now !== null && was !== null ? accountOrderValue(now + was, ordersNow + ordersWas) : null;
    if (value !== null) add('two_year_average_order_value', 'money', value);
  }
  return out;
}

export function buildScorecardFacts(
  all: readonly RevenueFact[],
  before: { orders: number | null; sales: number | null } | null,
  allowed: readonly WhisperCategory[],
): MetricFact[] {
  const pick = (key: string): number | null => {
    const f = all.find((x) => x.key === key);
    return typeof f?.value === 'number' ? f.value : null;
  };
  const found = (key: string): MetricFact | null => all.find((x) => x.key === key) ?? null;
  const facts: MetricFact[] = [];
  if (allowed.includes('Revenue')) {
    const year = buildTrendFacts({
      lastYearSales: pick('annual_sales'),
      previousYearSales: pick('previous_annual_sales'),
      yoySalesChange: null,
      lastMonthSales: null,
      previousMonthSales: null,
      momSalesChange: null,
    });
    facts.push(...year);
  }
  for (const key of ['gross_margin_pct', 'previous_gross_margin_pct', 'total_orders']) {
    const f = found(key);
    if (f) facts.push(f);
  }
  if (allowed.includes('Operations') && before?.orders)
    facts.push({
      key: 'previous_total_orders',
      label: '',
      value: metricValue('count', before.orders),
      display: metricDisplay('count', before.orders),
    });
  const aov = found('average_order_value');
  if (aov) facts.push(aov);
  const was = before ? accountOrderValue(pick('previous_annual_sales') ?? before.sales, before.orders) : null;
  if (allowed.includes('Operations') && was !== null)
    facts.push({ key: 'previous_average_order_value', label: '', value: metricValue('money', was), display: metricDisplay('money', was) });
  const groups = found('product_groups_purchased');
  if (groups && allowed.includes('Revenue')) facts.push(groups);
  facts.push(...overTwoYears(pick, before, allowed));
  return facts
    .filter((f) => !FEED[f.key] || allowed.includes(FEED[f.key]))
    .map((f) => ({ key: f.key, label: LABEL.get(f.key) ?? f.label, value: f.value, display: f.display }));
}
