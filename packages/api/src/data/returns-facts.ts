import type { MetricFact } from '@nudge/shared';
import { metricDisplay, metricFact } from './metric-format';

// already a rollup of the negative sales lines, so Nudge quotes it and never recomputes it
export interface ReturnsRaw {
  numReturns: number | null;
  valueReturns: number | null;
  recordedOverall?: number | null;
}

export interface ReturnedProduct {
  productId: number;
  name: string;
  group: string | null;
  count: number;
  value: number;
}

export interface ReturnsDetail {
  lastReturn: string | null;
  products: ReturnedProduct[];
}

function countFact(key: string, label: string, n: number): MetricFact {
  return metricFact(key, label, 'count', n);
}

function moneyFact(key: string, label: string, n: number): MetricFact {
  return metricFact(key, label, 'money', n);
}

export function buildReturnsFacts(raw: ReturnsRaw): MetricFact[] {
  const facts: MetricFact[] = [];
  // a zero reads as a customer who sends nothing back, and their returns feed carries almost nothing, so the two must not sound alike
  if (raw.numReturns === 0) return [noneRecorded(raw.recordedOverall ?? null)];
  if (raw.numReturns !== null && Number.isFinite(raw.numReturns)) {
    facts.push(countFact('returns_count', 'Returns', raw.numReturns));
  }
  if (raw.valueReturns !== null && Number.isFinite(raw.valueReturns)) {
    facts.push(moneyFact('returns_value', 'Value returned', raw.valueReturns));
  }
  return facts;
}

function noneRecorded(overall: number | null): MetricFact {
  const display =
    overall !== null && overall > 0
      ? `None recorded in this period, ${metricDisplay('count', overall)} recorded over the year`
      : 'None recorded, which is not the same as none sent back';
  return { key: 'returns_count', label: 'Returns', value: null, display };
}

// the date is a fact with no number in it, so it carries a null value the validator will not try to trace
export function buildReturnsDetailFacts(detail: ReturnsDetail): MetricFact[] {
  const facts: MetricFact[] = [];
  if (detail.lastReturn) {
    facts.push({ key: 'returns_last', label: 'Last return', value: null, display: detail.lastReturn });
  }
  const top = detail.products[0];
  if (top) {
    facts.push({ key: 'returns_top_product', label: 'Most returned', value: null, display: top.name });
    facts.push(countFact('returns_top_product_count', `Times ${top.name} came back`, top.count));
  }
  if (detail.products.length > 1) {
    facts.push(countFact('returns_distinct_products', 'Products returned', detail.products.length));
  }
  return facts;
}
