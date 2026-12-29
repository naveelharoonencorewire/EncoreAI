import type { RevenueFact, RevenueFactKey, RevenueFocus, WhisperCategory } from '@nudge/shared';
import type { ItemBreadthRow, PeriodOrdersRow, ProfitabilityRow } from './data-provider';
import { metricDisplay, metricValue } from './metric-format';
import type { MetricKind } from './metric-format';
import { revenueOrigin, withOrigin } from './revenue-origins';

// the year's sales over the year's orders, the same definition the period read uses, so the averages a rep can be given mean the same thing
export function accountOrderValue(sales: number | null, orders: number | null): number | null {
  return sales !== null && orders !== null && orders > 0 ? sales / orders : null;
}

// an account with no customer type carries this, and the untyped together are not a peer group
const UNTYPED_COHORT = 'No Type Listed-';

// a null column drops its fact, with no invented zero, and rates are fractions as the source holds them
export interface RevenueRaw {
  currentAnnualSales: number | null;
  previousAnnualSales: number | null;
  activeQuarters: number | null;
  totalOrders: number | null;
  averageOrderValue: number | null;
  normalOrders: number | null;
  largeOrders: number | null;
  largeOrderSales: number | null;
  smallOrders: number | null;
  smallOrderSales: number | null;
  singleItemOrders: number | null;
  singleItemOrderSales: number | null;
  negativeMarginOrders: number | null;
  negativeMarginOrderSales: number | null;
  lowMarginOrders: number | null;
  lowMarginOrderSales: number | null;
  lowProfitOrders: number | null;
  lowProfitOrderSales: number | null;
  grossProfit: number | null;
  grossMarginRate: number | null;
  previousGrossProfit: number | null;
  previousGrossMarginRate: number | null;
  productGroupsPurchased: number | null;
  potentialProductGroups: number | null;
  numItemsPurchased: number | null;
  salesFromStock: number | null;
  salesDropShipped: number | null;
  // the velocity bands, A monthly through N annually, which say how often each item is bought and nothing about how much
  velocityItems: VelocityBands;
  velocitySales: VelocityBands;
}

export interface VelocityBands {
  monthlyA: number | null;
  bimonthlyB: number | null;
  quarterlyC: number | null;
  semiAnnualD: number | null;
  annualN: number | null;
}

// their own briefing counts an item as consistently bought when it clears the bimonthly band
const CONSISTENT: (keyof VelocityBands)[] = ['monthlyA', 'bimonthlyB'];
const OCCASIONAL: (keyof VelocityBands)[] = ['quarterlyC', 'semiAnnualD', 'annualN'];

function bandTotal(bands: VelocityBands, keys: (keyof VelocityBands)[]): number | null {
  const present = keys.map((k) => bands[k]).filter((n): n is number => n !== null && Number.isFinite(n));
  return present.length === 0 ? null : present.reduce((a, b) => a + b, 0);
}

function consistentShare(bands: VelocityBands): number | null {
  const consistent = bandTotal(bands, CONSISTENT);
  const occasional = bandTotal(bands, OCCASIONAL);
  if (consistent === null || occasional === null) return null;
  const total = consistent + occasional;
  return total > 0 ? consistent / total : null;
}

interface FactSpec {
  key: RevenueFactKey;
  label: string;
  kind: MetricKind;
  sections: RevenueFocus[];
  category: WhisperCategory;
  pick: (r: RevenueRaw) => number | null;
}

const SPECS: FactSpec[] = [
  {
    key: 'annual_sales',
    label: 'Annual sales',
    kind: 'money',
    sections: ['headline', 'sales_history', 'sale_base'],
    category: 'Revenue',
    pick: (r) => r.currentAnnualSales,
  },
  {
    key: 'previous_annual_sales',
    label: 'Previous year sales',
    kind: 'money',
    sections: ['headline', 'sales_history'],
    category: 'Revenue',
    pick: (r) => r.previousAnnualSales,
  },
  {
    key: 'active_quarters',
    label: 'Active quarters',
    kind: 'count',
    sections: ['sales_history', 'sale_base'],
    category: 'Revenue',
    pick: (r) => r.activeQuarters,
  },
  {
    key: 'product_groups_purchased',
    label: 'Product groups purchased over the last two years',
    kind: 'count',
    sections: ['headline', 'product_breadth', 'sale_base'],
    category: 'Revenue',
    pick: (r) => r.productGroupsPurchased,
  },
  {
    key: 'potential_product_groups',
    label: 'Potential product groups',
    kind: 'count',
    sections: ['headline', 'product_breadth', 'sale_base'],
    category: 'Revenue',
    pick: (r) => r.potentialProductGroups,
  },
  {
    key: 'num_items_purchased',
    label: 'Distinct items purchased over the last two years',
    kind: 'count',
    sections: ['product_breadth', 'sale_base'],
    category: 'Revenue',
    pick: (r) => r.numItemsPurchased,
  },
  {
    key: 'distinct_items_bought',
    label: 'Distinct items bought over the last two years',
    kind: 'count',
    sections: ['product_breadth', 'sale_base'],
    category: 'Revenue',
    pick: () => null,
  },
  {
    key: 'peer_average_items',
    label: 'A typical account of this type buys over the last two years',
    kind: 'count',
    sections: ['product_breadth', 'sale_base'],
    category: 'Revenue',
    pick: () => null,
  },
  {
    key: 'peer_good_items',
    label: 'A strong account of this type buys over the last two years',
    kind: 'count',
    sections: ['product_breadth', 'sale_base'],
    category: 'Revenue',
    pick: () => null,
  },
  {
    key: 'items_bought_consistently',
    label: 'Items bought at least every other month over the last two years',
    kind: 'count',
    sections: ['sale_base'],
    category: 'Revenue',
    pick: (r) => bandTotal(r.velocityItems, CONSISTENT),
  },
  {
    key: 'items_bought_occasionally',
    label: 'Items bought less often than that over the last two years',
    kind: 'count',
    sections: ['sale_base'],
    category: 'Revenue',
    pick: (r) => bandTotal(r.velocityItems, OCCASIONAL),
  },
  {
    key: 'consistent_share_of_sales',
    label: 'Share of spend over the last two years on the items they buy consistently',
    kind: 'rate',
    sections: ['sale_base'],
    category: 'Revenue',
    pick: (r) => consistentShare(r.velocitySales),
  },
  {
    key: 'sales_from_stock',
    label: 'Sales from stock',
    kind: 'rate',
    sections: ['fulfilment'],
    category: 'Revenue',
    pick: (r) => r.salesFromStock,
  },
  {
    key: 'sales_dropshipped',
    label: 'Sales drop-shipped',
    kind: 'rate',
    sections: ['fulfilment'],
    category: 'Revenue',
    pick: (r) => r.salesDropShipped,
  },
  { key: 'total_orders', label: 'Total orders', kind: 'count', sections: ['orders'], category: 'Operations', pick: (r) => r.totalOrders },
  {
    key: 'average_order_value',
    label: 'Average order value',
    kind: 'money',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.averageOrderValue,
  },
  {
    key: 'normal_orders',
    label: 'Normal orders',
    kind: 'count',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.normalOrders,
  },
  { key: 'large_orders', label: 'Large orders', kind: 'count', sections: ['orders'], category: 'Operations', pick: (r) => r.largeOrders },
  {
    key: 'large_order_sales',
    label: 'Large order sales',
    kind: 'money',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.largeOrderSales,
  },
  { key: 'small_orders', label: 'Small orders', kind: 'count', sections: ['orders'], category: 'Operations', pick: (r) => r.smallOrders },
  {
    key: 'small_order_sales',
    label: 'Small order sales',
    kind: 'money',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.smallOrderSales,
  },
  {
    key: 'single_item_orders',
    label: 'Single-item orders',
    kind: 'count',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.singleItemOrders,
  },
  {
    key: 'single_item_order_sales',
    label: 'Single-item order sales',
    kind: 'money',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.singleItemOrderSales,
  },
  {
    key: 'negative_margin_orders',
    label: 'Orders sold at a loss',
    kind: 'count',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.negativeMarginOrders,
  },
  {
    key: 'negative_margin_order_sales',
    label: 'Loss-making order sales',
    kind: 'money',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.negativeMarginOrderSales,
  },
  {
    key: 'low_margin_orders',
    label: 'Low-margin orders',
    kind: 'count',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.lowMarginOrders,
  },
  {
    key: 'low_margin_order_sales',
    label: 'Low-margin order sales',
    kind: 'money',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.lowMarginOrderSales,
  },
  {
    key: 'low_profit_orders',
    label: 'Low-profit orders',
    kind: 'count',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.lowProfitOrders,
  },
  {
    key: 'low_profit_order_sales',
    label: 'Low-profit order sales',
    kind: 'money',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.lowProfitOrderSales,
  },
  {
    key: 'gross_margin_pct',
    label: 'Gross margin',
    kind: 'rate',
    sections: ['margin'],
    category: 'Pricing',
    pick: (r) => r.grossMarginRate,
  },
  {
    key: 'gross_profit',
    label: 'Annual gross profit',
    kind: 'money',
    sections: ['margin'],
    category: 'Pricing',
    pick: (r) => r.grossProfit,
  },
  {
    key: 'previous_gross_margin_pct',
    label: 'Previous year gross margin',
    kind: 'rate',
    sections: ['margin'],
    category: 'Pricing',
    pick: (r) => r.previousGrossMarginRate,
  },
  {
    key: 'previous_gross_profit',
    label: 'Previous year gross profit',
    kind: 'money',
    sections: ['margin'],
    category: 'Pricing',
    pick: (r) => r.previousGrossProfit,
  },
];

interface FactMeta {
  sections: RevenueFocus[];
  category: WhisperCategory;
}

const META = new Map<RevenueFactKey, FactMeta>(SPECS.map((s) => [s.key, { sections: s.sections, category: s.category }]));

export function buildAllRevenueFacts(raw: RevenueRaw): RevenueFact[] {
  const facts: RevenueFact[] = [];
  for (const spec of SPECS) {
    const n = spec.pick(raw);
    if (n === null || n === undefined || !Number.isFinite(n)) continue;
    facts.push(
      withOrigin(
        { key: spec.key, label: spec.label, value: metricValue(spec.kind, n), display: metricDisplay(spec.kind, n) },
        revenueOrigin(spec.key, raw, spec.category),
      ),
    );
  }
  return facts;
}

export function buildProfitabilityFacts(row: ProfitabilityRow): RevenueFact[] {
  const lines: Array<[RevenueFactKey, string, MetricKind, number | null]> = [
    ['annual_sales', 'Annual sales', 'money', row.totalSales],
    ['gross_profit', 'Annual gross profit', 'money', row.grossProfit],
    ['order_costs', 'Cost of handling their orders', 'money', row.orderCosts],
    ['sales_costs', 'Cost of selling to them', 'money', row.salesCost],
    ['admin_costs', 'Admin cost', 'money', row.adminCost],
    ['net_profit', 'Net profit', 'money', row.netProfit],
    ['net_profit_pct', 'Net profit as a share of sales', 'rate', row.netProfitRate],
  ];
  return lines
    .filter(([, , , n]) => n !== null && Number.isFinite(n))
    .map(([key, label, kind, n]) =>
      withOrigin(
        { key, label, value: metricValue(kind, n as number), display: metricDisplay(kind, n as number) },
        {
          table: 'NudgeProfitability',
          fields: [
            {
              annual_sales: 'TotalSales',
              gross_profit: 'GrossProfit',
              order_costs: 'OrderCosts',
              sales_costs: 'SalesCost',
              admin_costs: 'AdminCost',
              net_profit: 'NetProfit',
              net_profit_pct: 'NetProfit%Revenues',
            }[key as string] ?? key,
          ],
          category: 'Pricing',
          inputs: { sourceValue: n },
        },
      ),
    );
}

interface PeriodFactSpec {
  key: RevenueFactKey;
  label: string;
  kind: MetricKind;
  sections: RevenueFocus[];
  category: WhisperCategory;
  pick: (r: PeriodOrdersRow) => number | null;
}

// the labels carry no period of their own, because the answer states the span once for every line
const PERIOD_SPECS: PeriodFactSpec[] = [
  {
    key: 'period_sales',
    label: 'Sales',
    kind: 'money',
    sections: ['headline', 'orders', 'margin', 'sales_history'],
    category: 'Revenue',
    pick: (r) => r.sales,
  },
  { key: 'period_orders', label: 'Orders', kind: 'count', sections: ['headline', 'orders'], category: 'Operations', pick: (r) => r.orders },
  {
    key: 'period_average_order_value',
    label: 'Average order value',
    kind: 'money',
    sections: ['headline', 'orders'],
    category: 'Operations',
    pick: (r) => r.averageOrderValue,
  },
  {
    key: 'period_single_item_orders',
    label: 'Single-item orders',
    kind: 'count',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.singleItemOrders,
  },
  {
    key: 'period_loss_making_orders',
    label: 'Orders sold at a loss',
    kind: 'count',
    sections: ['orders'],
    category: 'Operations',
    pick: (r) => r.lossMakingOrders,
  },
  {
    key: 'period_gross_profit',
    label: 'Gross profit',
    kind: 'money',
    sections: ['margin'],
    category: 'Pricing',
    pick: (r) => r.grossProfit,
  },
  { key: 'period_gross_margin_pct', label: 'Gross margin', kind: 'rate', sections: ['margin'], category: 'Pricing', pick: marginRate },
];

// divided here because the source carries no rate for a window and the model may never do the arithmetic itself
function marginRate(r: PeriodOrdersRow): number | null {
  if (r.sales === null || r.grossProfit === null || r.sales === 0) return null;
  return r.grossProfit / r.sales;
}

// the bands they define by their own thresholds, which the ledger cannot rebuild without inventing the rule
export const ANNUAL_ONLY_BY_FOCUS: Partial<Record<RevenueFocus, string[]>> = {
  orders: ['normal, large and small orders', 'low-margin and low-profit orders'],
  headline: ['the order size bands'],
};

export function buildPeriodOrderFacts(raw: PeriodOrdersRow, focus: RevenueFocus, allowed: readonly WhisperCategory[]): RevenueFact[] {
  const facts: RevenueFact[] = [];
  for (const spec of PERIOD_SPECS) {
    if (!spec.sections.includes(focus)) continue;
    if (!allowed.includes(spec.category)) continue;
    const n = spec.pick(raw);
    if (n === null || n === undefined || !Number.isFinite(n)) continue;
    const average = spec.key === 'period_average_order_value';
    const margin = spec.key === 'period_gross_margin_pct';
    facts.push(
      withOrigin(
        { key: spec.key, label: spec.label, value: metricValue(spec.kind, n), display: metricDisplay(spec.kind, n) },
        {
          table: 'MainSlsHist',
          fields: average
            ? ['sales_amt', 'invoice_nbr', 'invoice_dt']
            : margin
              ? ['sales_amt', 'cost_amt']
              : ['invoice_dt', spec.category === 'Operations' ? 'invoice_nbr' : 'sales_amt'],
          category: spec.category,
          requiredCategories: average ? ['Revenue', 'Operations'] : [spec.category],
          calculation: average
            ? 'Sales ÷ distinct orders (invoice number + date)'
            : margin
              ? '(Sales − cost) ÷ sales; displayed as a percentage'
              : 'Aggregated within the answer’s reporting window',
          inputs: average
            ? { sales: raw.sales, orders: raw.orders }
            : margin
              ? { sales: raw.sales, grossProfit: raw.grossProfit }
              : { aggregateValue: n },
        },
      ),
    );
  }
  return facts;
}

export function buildBreadthFacts(row: ItemBreadthRow): RevenueFact[] {
  const facts: RevenueFact[] = [];
  const add = (key: RevenueFactKey, label: string, n: number): void => {
    facts.push(
      withOrigin(
        { key, label, value: metricValue('count', n), display: metricDisplay('count', n) },
        {
          table: 'SrcCustProdDvsty',
          fields: [],
          category: 'Revenue',
          calculation: 'Published customer-type benchmark over the two-year basis; no individual peer identities are exposed.',
          inputs: { aggregateValue: n },
        },
      ),
    );
  };
  if (row.items !== null && Number.isFinite(row.items))
    add('distinct_items_bought', 'Distinct items bought over the last two years', row.items);

  // the benchmark is the mean of the cohort, so with no real cohort behind it the comparison says nothing
  if (usableCohort(row.cohort) && usableBenchmark(row.peerAverage, row.peerGood)) {
    if (row.peerAverage !== null && Number.isFinite(row.peerAverage)) {
      add('peer_average_items', 'A typical account of this type buys over the last two years', row.peerAverage);
    }
    if (row.peerGood !== null && Number.isFinite(row.peerGood)) {
      add('peer_good_items', 'A strong account of this type buys over the last two years', row.peerGood);
    }
  }
  return facts;
}

// a cohort holding one account averages that account and its strong figure comes back as zero, which reads as a real comparison and is not one
export function usableBenchmark(average: number | null, good: number | null): boolean {
  if (average === null || good === null || !Number.isFinite(average) || !Number.isFinite(good)) return false;
  return good > average && average > 0;
}

export function usableCohort(cohort: string | null): boolean {
  return Boolean(cohort) && cohort!.trim() !== UNTYPED_COHORT;
}

export function filterRevenueFacts(
  facts: RevenueFact[],
  focus: RevenueFocus,
  allowedCategories: readonly WhisperCategory[],
): RevenueFact[] {
  return facts.filter((f) => {
    const meta = META.get(f.key);
    return Boolean(meta) && meta!.sections.includes(focus) && allowedCategories.includes(meta!.category);
  });
}
