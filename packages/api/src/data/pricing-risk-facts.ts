import type { GroupPerformance, MetricFact } from '@nudge/shared';
import type { MarginRiskRow, ModelGapRow, PeerItemRow, UnagreedItemRow } from './data-provider';
import { metricFact } from './metric-format';

export const MODEL_GAP_TOP_N = 5;

function usable(n: number | null): n is number {
  return n !== null && n !== undefined && Number.isFinite(n);
}

export function buildMarginRiskFacts(row: MarginRiskRow): MetricFact[] {
  const facts: MetricFact[] = [];
  if (usable(row.belowTriggerSales)) {
    facts.push(metricFact('below_trigger_sales', 'Sales below their margin trigger', 'money', row.belowTriggerSales));
  }
  if (usable(row.belowTriggerProfit)) {
    facts.push(metricFact('below_trigger_profit', 'Gross profit on those sales', 'money', row.belowTriggerProfit));
  }
  if (usable(row.profitRate)) {
    facts.push(metricFact('below_trigger_rate', 'Margin on those sales', 'rate', row.profitRate));
  }
  return facts;
}

function itemLabel(code: string, group: string | null): string {
  return group ? `${group} (${code})` : code;
}

// the cohort size is never spoken, it only gates the row
export function buildPeerItems(rows: PeerItemRow[]): GroupPerformance[] {
  const out: GroupPerformance[] = [];
  for (const row of rows) {
    if (!usable(row.ownMargin) || !usable(row.peerMargin) || !usable(row.sales)) continue;
    const behind = row.peerMargin - row.ownMargin;
    if (behind <= 0) continue;
    out.push({
      name: itemLabel(row.code, row.group),
      facts: [
        metricFact('item_margin', 'Your margin', 'rate', row.ownMargin),
        metricFact('peer_margin', 'Typical margin for accounts like them', 'rate', row.peerMargin),
        metricFact('item_sales', 'Sales on the item', 'money', row.sales),
        metricFact('peer_shortfall', 'Gross profit the difference is worth', 'money', behind * row.sales),
      ],
      sales: row.sales,
      changeValue: behind * row.sales,
    });
  }
  return out.sort((a, b) => (b.changeValue ?? 0) - (a.changeValue ?? 0));
}

export function buildUnagreedItems(rows: UnagreedItemRow[]): GroupPerformance[] {
  const out: GroupPerformance[] = [];
  for (const row of rows) {
    if (!usable(row.sales) || row.sales <= 0) continue;
    out.push({
      name: itemLabel(row.code, row.group),
      facts: [
        metricFact('item_sales', 'Bought over the last year', 'money', row.sales),
        ...(usable(row.orders) ? [metricFact('item_orders', 'Orders', 'count', row.orders)] : []),
      ],
      sales: row.sales,
      changeValue: null,
    });
  }
  return out;
}

export function buildModelGaps(rows: ModelGapRow[]): GroupPerformance[] {
  const out: GroupPerformance[] = [];
  for (const row of rows) {
    if (!usable(row.currentProfit) || !usable(row.modelProfit)) continue;
    const shortfall = row.modelProfit - row.currentProfit;
    if (shortfall <= 0) continue;
    // in order: what the group is worth, what it earns, at what rate, the rate it should earn at, and only then the shortfall
    const facts: MetricFact[] = [];
    if (usable(row.sales)) facts.push(metricFact('gap_sales', 'Sales in the group', 'money', row.sales));
    facts.push(metricFact('gap_current', 'Gross profit today', 'money', row.currentProfit));
    // a rep argues a price off a percentage and their model price only ever served a total
    if (usable(row.sales) && row.sales !== 0) {
      facts.push(metricFact('gap_current_margin', 'Margin today', 'rate', row.currentProfit / row.sales));
      facts.push(metricFact('gap_model_margin', 'Margin at their model price', 'rate', row.modelProfit / row.sales));
    }
    facts.push(metricFact('gap_model', 'Gross profit at their model price', 'money', row.modelProfit));
    facts.push(metricFact('gap_shortfall', 'Gross profit short of their model price', 'money', shortfall));
    out.push({ name: row.name, facts, sales: usable(row.sales) ? row.sales : 0, changeValue: shortfall });
  }
  return out.sort((a, b) => (b.changeValue ?? 0) - (a.changeValue ?? 0)).slice(0, MODEL_GAP_TOP_N);
}
