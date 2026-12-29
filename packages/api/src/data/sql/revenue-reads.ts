import sql from 'mssql';
import type { MetricFact, RevenueFact } from '@nudge/shared';
import type { ItemBreadthRow, ProfitabilityRow } from '../data-provider';
import { accountOrderValue, buildAllRevenueFacts } from '../revenue-facts';
import { buildTrendFacts } from '../trend-facts';
import { getMonthlySales } from './period-reads';
import { ORDER_KEY, rawNum, yesNo } from './sql-values';
import type { Scoped, SqlNum } from './sql-values';

export async function getRevenueSummary(scoped: Scoped, custId: number): Promise<RevenueFact[]> {
  // the $ and % columns need bracket-quoting and the rate columns are fractions, the raw month and quarter series are left out
  const r = await (await scoped()).input('custId', sql.Int, custId).query<RevenueRow>(
    `SELECT TOP 1
         CurrentAnnualSales            AS currentAnnualSales,
         PreviousAnnualSales           AS previousAnnualSales,
         NumberofActiveQuarters        AS activeQuarters,
         TotalOrders                   AS totalOrders,
         NormalOrders                  AS normalOrders,
         LargeOrders                   AS largeOrders,
         LargeOrderSales               AS largeOrderSales,
         SmallOrders                   AS smallOrders,
         SmallOrderSales               AS smallOrderSales,
         SingleItemOrders              AS singleItemOrders,
         SingleItemOrderSales          AS singleItemOrderSales,
         NegativeMarginOrders          AS negativeMarginOrders,
         NegativeMarginOrderSales      AS negativeMarginOrderSales,
         LowMarginOrders               AS lowMarginOrders,
         LowMarginOrderSales           AS lowMarginOrderSales,
         LowProfitOrders               AS lowProfitOrders,
         LowProfitOrderSales           AS lowProfitOrderSales,
         [CurrentAnnualGrossProfit$]   AS grossProfit,
         [CurrentAnnualGrossProfit%]   AS grossMarginRate,
         [PreviousAnnualGrossProfit$]  AS previousGrossProfit,
         [PreviousAnnualGrossProfit%]  AS previousGrossMarginRate,
         ProductGroupsPurchased        AS productGroupsPurchased,
         PotentialTotalProductGroups   AS potentialProductGroups,
         NumOfItemsPurchasedLastYear   AS numItemsPurchased,
         SalesFromStock                AS salesFromStock,
         SalesDropShipped              AS salesDropShipped,
         VelocityMonthlyAItems         AS velocityItemsA,
         VelocityBimonthlyBItems       AS velocityItemsB,
         VelocityQuarterlyCItems       AS velocityItemsC,
         VelocitySemiAnnuallyDItems    AS velocityItemsD,
         VelocityAnnuallyNItems        AS velocityItemsN,
         VelocityMonthlyAItemSales     AS velocitySalesA,
         VelocityBimonthlyBItemSales   AS velocitySalesB,
         VelocityQuarterlyCItemSales   AS velocitySalesC,
         VelocitySemiAnnuallyDItemSales AS velocitySalesD,
         VelocityAnnuallyNItemSales    AS velocitySalesN
       FROM dbo.NudgeRevenueTable
       WHERE Entity = @entityId AND SystemCustID = @custId`,
  );
  const row = r.recordset[0];
  if (!row) return [];
  return buildAllRevenueFacts({
    currentAnnualSales: rawNum(row.currentAnnualSales),
    previousAnnualSales: rawNum(row.previousAnnualSales),
    activeQuarters: rawNum(row.activeQuarters),
    totalOrders: rawNum(row.totalOrders),
    // their AverageOrderValue is NormalSales over NormalOrders, the orders in no other band, and zero on any account that has none
    averageOrderValue: accountOrderValue(rawNum(row.currentAnnualSales), rawNum(row.totalOrders)),
    normalOrders: rawNum(row.normalOrders),
    largeOrders: rawNum(row.largeOrders),
    largeOrderSales: rawNum(row.largeOrderSales),
    smallOrders: rawNum(row.smallOrders),
    smallOrderSales: rawNum(row.smallOrderSales),
    singleItemOrders: rawNum(row.singleItemOrders),
    singleItemOrderSales: rawNum(row.singleItemOrderSales),
    negativeMarginOrders: rawNum(row.negativeMarginOrders),
    negativeMarginOrderSales: rawNum(row.negativeMarginOrderSales),
    lowMarginOrders: rawNum(row.lowMarginOrders),
    lowMarginOrderSales: rawNum(row.lowMarginOrderSales),
    lowProfitOrders: rawNum(row.lowProfitOrders),
    lowProfitOrderSales: rawNum(row.lowProfitOrderSales),
    grossProfit: rawNum(row.grossProfit),
    grossMarginRate: rawNum(row.grossMarginRate),
    previousGrossProfit: rawNum(row.previousGrossProfit),
    previousGrossMarginRate: rawNum(row.previousGrossMarginRate),
    productGroupsPurchased: rawNum(row.productGroupsPurchased),
    potentialProductGroups: rawNum(row.potentialProductGroups),
    numItemsPurchased: rawNum(row.numItemsPurchased),
    salesFromStock: rawNum(row.salesFromStock),
    salesDropShipped: rawNum(row.salesDropShipped),
    velocityItems: {
      monthlyA: rawNum(row.velocityItemsA),
      bimonthlyB: rawNum(row.velocityItemsB),
      quarterlyC: rawNum(row.velocityItemsC),
      semiAnnualD: rawNum(row.velocityItemsD),
      annualN: rawNum(row.velocityItemsN),
    },
    velocitySales: {
      monthlyA: rawNum(row.velocitySalesA),
      bimonthlyB: rawNum(row.velocitySalesB),
      quarterlyC: rawNum(row.velocitySalesC),
      semiAnnualD: rawNum(row.velocitySalesD),
      annualN: rawNum(row.velocitySalesN),
    },
  });
}

export async function getTrend(scoped: Scoped, custId: number): Promise<MetricFact[]> {
  // the Change columns hold dollar deltas, so none of them is a percentage
  const r = await (await scoped()).input('custId', sql.Int, custId).query<TrendRow>(
    `SELECT TOP 1
         LastYearSales                 AS lastYearSales,
         PreviousYearSales             AS previousYearSales,
         YearOverYearSalesChange       AS yoySalesChange
       FROM dbo.NudgeTrend
       WHERE Entity = @entityId AND SystemCustID = @custId`,
  );
  const row = r.recordset[0];
  if (!row) return [];
  // their month pair is two trailing windows, so it is taken from the calendar series the period answer uses or the two answers disagree about one month
  const months = await getMonthlySales(scoped, custId);
  const last = months ? months.sales[0] : null;
  const previous = months ? months.sales[1] : null;
  return buildTrendFacts({
    lastYearSales: rawNum(row.lastYearSales),
    previousYearSales: rawNum(row.previousYearSales),
    yoySalesChange: rawNum(row.yoySalesChange),
    lastMonthSales: last,
    previousMonthSales: previous,
    momSalesChange: last !== null && previous !== null ? last - previous : null,
  });
}

export async function getItemBreadth(scoped: Scoped, custId: number): Promise<ItemBreadthRow | null> {
  const r = await (await scoped()).input('custId', sql.Int, custId).query<BreadthRaw>(
    `SELECT d.Prods AS items, d.CustGrp1Avg AS peerAverage, d.CustGrp1Good AS peerGood,
              d.[Above Avg] AS aboveAverage, d.[Above Good] AS aboveGood, c.cust_grp_1 AS cohort
         FROM dbo.SrcCustProdDvsty d
         LEFT JOIN dbo.MainCustLst c ON c.cust_id = d.cust_id AND c.entity_id = d.entity_id
        WHERE d.entity_id = @entityId AND d.cust_id = @custId`,
  );
  const row = r.recordset[0];
  if (!row) return null;
  return {
    items: rawNum(row.items),
    peerAverage: rawNum(row.peerAverage),
    peerGood: rawNum(row.peerGood),
    aboveAverage: yesNo(row.aboveAverage),
    aboveGood: yesNo(row.aboveGood),
    cohort: row.cohort ? String(row.cohort).trim() : null,
  };
}

export async function getProfitability(scoped: Scoped, custId: number): Promise<ProfitabilityRow | null> {
  const r = await (await scoped()).input('custId', sql.Int, custId).query<Record<string, unknown>>(
    `SELECT TOP 1 TotalSales AS totalSales, GrossProfit AS grossProfit, OrderCosts AS orderCosts, SalesCost AS salesCost,
              AdminCost AS adminCost, NetProfit AS netProfit, [NetProfit%Revenues] AS netProfitRate
         FROM dbo.NudgeProfitability
        WHERE Entity = @entityId AND SystemCustID = @custId`,
  );
  const row = r.recordset[0];
  if (!row) return null;
  return {
    totalSales: rawNum(row.totalSales),
    grossProfit: rawNum(row.grossProfit),
    orderCosts: rawNum(row.orderCosts),
    salesCost: rawNum(row.salesCost),
    adminCost: rawNum(row.adminCost),
    netProfit: rawNum(row.netProfit),
    netProfitRate: rawNum(row.netProfitRate),
  };
}

export async function getPreviousYearOrders(
  scoped: Scoped,
  custId: number,
  end?: string | null,
): Promise<{ orders: number | null; sales: number | null } | null> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('end', sql.Date, end ?? null)
    .query<Record<string, unknown>>(
      `WITH a AS (SELECT TOP 1 COALESCE(@end, MaxDate) AS m FROM dbo.SrcMaxDate WHERE entity_id = @entityId)
       SELECT COUNT(DISTINCT ${ORDER_KEY}) AS orders, SUM(h.sales_amt) AS sales
         FROM dbo.MainSlsHist h CROSS JOIN a
        WHERE h.entity_id = @entityId AND h.cust_id = @custId
          AND h.invoice_dt > DATEADD(day, -730, a.m) AND h.invoice_dt <= DATEADD(day, -365, a.m)`,
    );
  const row = r.recordset[0];
  const orders = rawNum(row?.orders);
  return orders ? { orders, sales: rawNum(row?.sales) } : null;
}

interface TrendRow {
  lastYearSales: SqlNum;
  previousYearSales: SqlNum;
  yoySalesChange: SqlNum;
}

interface RevenueRow {
  currentAnnualSales: SqlNum;
  previousAnnualSales: SqlNum;
  activeQuarters: SqlNum;
  totalOrders: SqlNum;
  normalOrders: SqlNum;
  largeOrders: SqlNum;
  largeOrderSales: SqlNum;
  smallOrders: SqlNum;
  smallOrderSales: SqlNum;
  singleItemOrders: SqlNum;
  singleItemOrderSales: SqlNum;
  negativeMarginOrders: SqlNum;
  negativeMarginOrderSales: SqlNum;
  lowMarginOrders: SqlNum;
  lowMarginOrderSales: SqlNum;
  lowProfitOrders: SqlNum;
  lowProfitOrderSales: SqlNum;
  grossProfit: SqlNum;
  grossMarginRate: SqlNum;
  previousGrossProfit: SqlNum;
  previousGrossMarginRate: SqlNum;
  productGroupsPurchased: SqlNum;
  potentialProductGroups: SqlNum;
  numItemsPurchased: SqlNum;
  salesFromStock: SqlNum;
  salesDropShipped: SqlNum;
  velocityItemsA: SqlNum;
  velocityItemsB: SqlNum;
  velocityItemsC: SqlNum;
  velocityItemsD: SqlNum;
  velocityItemsN: SqlNum;
  velocitySalesA: SqlNum;
  velocitySalesB: SqlNum;
  velocitySalesC: SqlNum;
  velocitySalesD: SqlNum;
  velocitySalesN: SqlNum;
}

interface BreadthRaw {
  items: unknown;
  peerAverage: unknown;
  peerGood: unknown;
  aboveAverage: unknown;
  aboveGood: unknown;
  cohort: unknown;
}
