import type { MetricFact } from '@nudge/shared';
import type { PriceMethodRow } from './data-provider';
import { metricFact } from './metric-format';

function usable(n: number | null): n is number {
  return n !== null && n !== undefined && Number.isFinite(n);
}

interface Method {
  key: string;
  label: string;
  sales: number | null;
  cost: number | null;
  items: number | null;
}

function methodsOf(row: PriceMethodRow): Method[] {
  return [
    { key: 'agreement', label: 'Agreement pricing', sales: row.agreementSales, cost: row.agreementCost, items: row.agreementItems },
    { key: 'override', label: 'Overridden pricing', sales: row.overrideSales, cost: row.overrideCost, items: row.overrideItems },
    { key: 'normal', label: 'Normal pricing', sales: row.normalSales, cost: row.normalCost, items: null },
  ];
}

export function buildPriceMethodFacts(row: PriceMethodRow): MetricFact[] {
  const facts: MetricFact[] = [];
  const total = usable(row.totalSales) ? row.totalSales : null;
  if (total !== null) facts.push(metricFact('price_total_sales', 'Total sales', 'money', total));

  for (const m of methodsOf(row)) {
    // a method with nothing on it is dropped, since a zero would read as a finding
    if (!usable(m.sales) || m.sales === 0) continue;
    facts.push(metricFact(`${m.key}_sales`, `${m.label} sales`, 'money', m.sales));
    if (total !== null && total !== 0) {
      facts.push(metricFact(`${m.key}_share`, `${m.label} share of sales`, 'rate', m.sales / total));
    }
    if (usable(m.cost)) {
      facts.push(metricFact(`${m.key}_margin`, `${m.label} margin`, 'rate', (m.sales - m.cost) / m.sales));
    }
    if (usable(m.items) && m.items > 0) {
      facts.push(metricFact(`${m.key}_items`, `${m.label} items`, 'count', m.items));
    }
  }
  return facts;
}
