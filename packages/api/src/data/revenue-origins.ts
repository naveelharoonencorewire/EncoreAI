import type { FactOrigin, RevenueFactKey } from '@nudge/shared';
import type { RevenueRaw } from './revenue-facts';

// not enumerable, so where a figure came from rides on the fact without reaching its JSON or the tool payload
export function withOrigin<T extends object>(fact: T, origin: FactOrigin | undefined): T {
  if (origin) Object.defineProperty(fact, 'origin', { value: origin, enumerable: false, configurable: true });
  return fact;
}

const COLUMNS: Partial<Record<RevenueFactKey, [keyof RevenueRaw, string]>> = {
  annual_sales: ['currentAnnualSales', 'CurrentAnnualSales'],
  previous_annual_sales: ['previousAnnualSales', 'PreviousAnnualSales'],
  active_quarters: ['activeQuarters', 'NumberofActiveQuarters'],
  total_orders: ['totalOrders', 'TotalOrders'],
  normal_orders: ['normalOrders', 'NormalOrders'],
  large_orders: ['largeOrders', 'LargeOrders'],
  large_order_sales: ['largeOrderSales', 'LargeOrderSales'],
  small_orders: ['smallOrders', 'SmallOrders'],
  small_order_sales: ['smallOrderSales', 'SmallOrderSales'],
  single_item_orders: ['singleItemOrders', 'SingleItemOrders'],
  single_item_order_sales: ['singleItemOrderSales', 'SingleItemOrderSales'],
  negative_margin_orders: ['negativeMarginOrders', 'NegativeMarginOrders'],
  negative_margin_order_sales: ['negativeMarginOrderSales', 'NegativeMarginOrderSales'],
  low_margin_orders: ['lowMarginOrders', 'LowMarginOrders'],
  low_margin_order_sales: ['lowMarginOrderSales', 'LowMarginOrderSales'],
  low_profit_orders: ['lowProfitOrders', 'LowProfitOrders'],
  low_profit_order_sales: ['lowProfitOrderSales', 'LowProfitOrderSales'],
  gross_profit: ['grossProfit', 'CurrentAnnualGrossProfit$'],
  gross_margin_pct: ['grossMarginRate', 'CurrentAnnualGrossProfit%'],
  previous_gross_profit: ['previousGrossProfit', 'PreviousAnnualGrossProfit$'],
  previous_gross_margin_pct: ['previousGrossMarginRate', 'PreviousAnnualGrossProfit%'],
  product_groups_purchased: ['productGroupsPurchased', 'ProductGroupsPurchased'],
  potential_product_groups: ['potentialProductGroups', 'PotentialTotalProductGroups'],
  num_items_purchased: ['numItemsPurchased', 'NumOfItemsPurchasedLastYear'],
  sales_from_stock: ['salesFromStock', 'SalesFromStock'],
  sales_dropshipped: ['salesDropShipped', 'SalesDropShipped'],
};

export function revenueOrigin(key: RevenueFactKey, raw: RevenueRaw, category: FactOrigin['category']): FactOrigin | undefined {
  if (key === 'average_order_value')
    return {
      table: 'NudgeRevenueTable',
      fields: ['CurrentAnnualSales', 'TotalOrders'],
      category,
      requiredCategories: ['Revenue', 'Operations'],
      calculation: 'CurrentAnnualSales ÷ TotalOrders (rounded for display; unavailable when orders are zero)',
      inputs: { CurrentAnnualSales: raw.currentAnnualSales, TotalOrders: raw.totalOrders },
    };
  const column = COLUMNS[key];
  if (column)
    return { table: 'NudgeRevenueTable', fields: [column[1]], category, inputs: { [column[1]]: raw[column[0]] as number | null } };
  const bands =
    key === 'items_bought_consistently'
      ? (['monthlyA', 'bimonthlyB'] as const)
      : key === 'items_bought_occasionally'
        ? (['quarterlyC', 'semiAnnualD', 'annualN'] as const)
        : null;
  const bandColumns = {
    monthlyA: 'VelocityMonthlyAItems',
    bimonthlyB: 'VelocityBimonthlyBItems',
    quarterlyC: 'VelocityQuarterlyCItems',
    semiAnnualD: 'VelocitySemiAnnuallyDItems',
    annualN: 'VelocityAnnuallyNItems',
  };
  if (bands)
    return {
      table: 'NudgeRevenueTable',
      fields: bands.map((b) => bandColumns[b]),
      category,
      calculation: 'Sum of the available item-count bands',
      inputs: Object.fromEntries(bands.map((b) => [bandColumns[b], raw.velocityItems[b]])),
    };
  if (key === 'consistent_share_of_sales')
    return {
      table: 'NudgeRevenueTable',
      fields: [
        'VelocityMonthlyAItemSales',
        'VelocityBimonthlyBItemSales',
        'VelocityQuarterlyCItemSales',
        'VelocitySemiAnnuallyDItemSales',
        'VelocityAnnuallyNItemSales',
      ],
      category,
      calculation: '(Monthly A sales + Bimonthly B sales) ÷ sum of all sales bands; displayed as a percentage',
      inputs: { ...raw.velocitySales },
    };
  return undefined;
}
