import type { AccountItem, ItemSort, MetricFact } from '@nudge/shared';
import { isUnassignedGroup } from './group-facts';
import { metricDisplay, metricValue } from './metric-format';
import type { MetricKind } from './metric-format';

// ItemDescription is just the code so the readable label is the product category plus the code
export interface ItemRaw {
  productCategory: string | null;
  itemCode: string | null;
  itemDescription: string | null;
  annualSales: number | null;
  annualQty: number | null;
  annualInvoices: number | null;
  // the annual gross profit rate as a fraction, gated on the Pricing feed
  annualGpRate: number | null;
}

export const ITEM_MARGIN_KEY = 'item_margin';

interface ItemFactSpec {
  key: string;
  label: string;
  kind: MetricKind;
  pick: (r: ItemRaw) => number | null;
}

const SPECS: ItemFactSpec[] = [
  { key: 'item_sales', label: 'Sales', kind: 'money', pick: (r) => r.annualSales },
  { key: 'item_units', label: 'Units', kind: 'count', pick: (r) => r.annualQty },
  { key: 'item_orders', label: 'Orders', kind: 'count', pick: (r) => r.annualInvoices },
  { key: ITEM_MARGIN_KEY, label: 'Margin', kind: 'rate', pick: (r) => r.annualGpRate },
];

export function buildItem(raw: ItemRaw): AccountItem {
  const facts: MetricFact[] = [];
  for (const spec of SPECS) {
    const n = spec.pick(raw);
    if (n === null || n === undefined || !Number.isFinite(n)) continue;
    facts.push({ key: spec.key, label: spec.label, value: metricValue(spec.kind, n), display: metricDisplay(spec.kind, n) });
  }
  return { label: itemLabel(raw), facts, code: raw.itemCode ?? null };
}

export function itemLabel(raw: ItemRaw): string {
  const code = raw.itemCode ?? raw.itemDescription ?? null;
  // an unclassified product is no category, so it is named by its code alone
  const category = raw.productCategory && !isUnassignedGroup(raw.productCategory) ? raw.productCategory : null;
  const name = raw.itemDescription && raw.itemDescription !== raw.itemCode ? raw.itemDescription : category;
  if (name && code) return `${name} (${code})`;
  return name ?? code ?? 'item';
}

export function stripItemMargin(item: AccountItem): AccountItem {
  return { ...item, facts: item.facts.filter((f) => f.key !== ITEM_MARGIN_KEY) };
}

// allow-listed, never interpolated raw
export const ITEM_SORT_COLUMN: Record<ItemSort, string> = {
  sales: 'AnnualSales',
  units: 'AnnualQty',
  orders: 'AnnualInvoices',
};

export const ITEM_SORT_FACT: Record<ItemSort, string> = {
  sales: 'item_sales',
  units: 'item_units',
  orders: 'item_orders',
};

export function itemSortValue(raw: ItemRaw, sort: ItemSort): number {
  if (sort === 'units') return raw.annualQty ?? 0;
  if (sort === 'orders') return raw.annualInvoices ?? 0;
  return raw.annualSales ?? 0;
}

export function leadWith(item: AccountItem, factKey: string): AccountItem {
  const lead = item.facts.filter((f) => f.key === factKey);
  const rest = item.facts.filter((f) => f.key !== factKey);
  return { ...item, facts: [...lead, ...rest] };
}
