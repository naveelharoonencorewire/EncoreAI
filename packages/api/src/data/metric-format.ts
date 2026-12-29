import type { MetricFact } from '@nudge/shared';

// the validator treats the display string as authoritative
export type MetricKind = 'money' | 'rate' | 'count';

// the rollup covers the twelve months back from the feed, so calling it this year would set it beside a year-to-date figure a fraction its size
export const ROLLING_YEAR = 'Sales in the last 12 months';

export function metricValue(kind: MetricKind, n: number): number {
  if (kind === 'rate') return Number((n * 100).toFixed(1));
  return Math.round(n);
}

export function metricDisplay(kind: MetricKind, n: number): string {
  if (kind === 'money') {
    const r = Math.round(n);
    return r < 0 ? `-$${Math.abs(r).toLocaleString('en-US')}` : `$${r.toLocaleString('en-US')}`;
  }
  if (kind === 'rate') return `${(n * 100).toFixed(1)}%`;
  return Math.round(n).toLocaleString('en-US');
}

export function metricFact(key: string, label: string, kind: MetricKind, n: number): MetricFact {
  return { key, label, value: metricValue(kind, n), display: metricDisplay(kind, n) };
}
