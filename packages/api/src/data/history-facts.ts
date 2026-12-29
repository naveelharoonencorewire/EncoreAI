import type { AccountItem, MetricFact } from '@nudge/shared';
import { metricDisplay, metricValue } from './metric-format';

export interface HistoryRow {
  date: Date | string | null;
  invoiceNumber: string | null;
  qty: number | null;
  sales: number | null;
}

export interface InvoiceLine {
  itemCode: string | null;
  category: string | null;
  qty: number | null;
  sales: number | null;
}

export function formatDate(d: Date | string | null): string {
  if (d === null || d === undefined) return '';
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return '';
  // invoice dates are calendar days, not instants to shift into the server's timezone
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function qtyAndSales(qty: number | null, sales: number | null): MetricFact[] {
  const facts: MetricFact[] = [];
  if (qty !== null && qty !== undefined && Number.isFinite(qty)) {
    facts.push({ key: 'qty', label: 'Units', value: metricValue('count', qty), display: metricDisplay('count', qty) });
  }
  if (sales !== null && sales !== undefined && Number.isFinite(sales)) {
    facts.push({ key: 'sales', label: 'Sales', value: metricValue('money', sales), display: metricDisplay('money', sales) });
  }
  return facts;
}

export function buildHistoryRow(r: HistoryRow): AccountItem {
  const date = formatDate(r.date);
  const label = r.invoiceNumber ? `${date || 'undated'} (invoice ${r.invoiceNumber})` : date || 'undated';
  return { label, facts: qtyAndSales(r.qty, r.sales) };
}

export function buildInvoiceLine(l: InvoiceLine): AccountItem {
  const name = l.category ?? l.itemCode ?? 'item';
  const label = l.category && l.itemCode ? `${l.category} (${l.itemCode})` : name;
  return { label, facts: qtyAndSales(l.qty, l.sales), code: l.itemCode ?? null };
}
