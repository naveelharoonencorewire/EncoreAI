import type sql from 'mssql';
import type { PortfolioView } from '@nudge/shared';
import type { PortfolioRow } from '../data-provider';
import { rawNum } from './sql-values';
import type { SqlNum } from './sql-values';

interface PortfolioSqlRow {
  name: string | null;
  custId?: number | null;
  code?: string | null;
  rank: SqlNum;
  currentSales: SqlNum;
  previousSales: SqlNum;
  change: SqlNum;
  opportunity: SqlNum;
  accounts: SqlNum;
  orders: SqlNum;
  items: SqlNum;
  lastBought?: Date | null;
  marginNow?: SqlNum;
  marginBefore?: SqlNum;
  grossProfit?: SqlNum;
  grossProfitBefore?: SqlNum;
}

export async function runPortfolio(req: sql.Request, view: SqlPortfolioView, ids: string, limit: number): Promise<PortfolioRow[]> {
  const sqlText = PORTFOLIO_SQL[view](ids, limit);
  const r = await req.query<PortfolioSqlRow>(sqlText);
  return r.recordset.map((row) => ({
    name: (row.name ?? '').trim() || 'Not stated',
    custId: typeof row.custId === 'number' ? row.custId : null,
    ...(row.code ? { code: String(row.code).trim() } : {}),
    rank: rawNum(row.rank) ?? 0,
    currentSales: rawNum(row.currentSales),
    previousSales: rawNum(row.previousSales),
    change: rawNum(row.change),
    opportunity: rawNum(row.opportunity),
    accounts: rawNum(row.accounts),
    orders: rawNum(row.orders),
    items: rawNum(row.items),
    lastBought: row.lastBought ? new Date(row.lastBought).toISOString().slice(0, 10) : null,
    marginNow: rawNum(row.marginNow ?? null),
    marginBefore: rawNum(row.marginBefore ?? null),
    grossProfit: rawNum(row.grossProfit ?? null),
    grossProfitBefore: rawNum(row.grossProfitBefore ?? null),
  }));
}

export type SqlPortfolioView = Exclude<
  PortfolioView,
  | 'orders_up_sales_down'
  | 'one_order'
  | 'group_stopped'
  | 'call_first'
  | 'open_quotes'
  | 'sales_between'
  | 'growth'
  | 'group_opportunity'
  | 'week_plan'
>;

const PORTFOLIO_SQL: Record<SqlPortfolioView, (ids: string, limit: number) => string> = {
  // a fall against a previous year of zero is a new account and no decline, so those are left out of the ranking entirely
  declines: (ids, limit) => `
    SELECT TOP (${limit})
      c.cust_nm                    AS name,
      t.SystemCustID               AS custId,
      t.YearOverYearSalesChange    AS rank,
      t.LastYearSales              AS currentSales,
      t.PreviousYearSales          AS previousSales,
      t.YearOverYearSalesChange    AS change,
      NULL                         AS opportunity,
      NULL                         AS accounts
    FROM dbo.NudgeTrend t
    JOIN dbo.MainCustLst c ON c.cust_id = t.SystemCustID AND c.entity_id = @entityId
    WHERE t.Entity = @entityId AND t.SystemCustID IN (${ids})
      AND t.PreviousYearSales > 0 AND t.YearOverYearSalesChange < 0
    ORDER BY t.YearOverYearSalesChange ASC, t.SystemCustID`,

  opportunity: (ids, limit) => `
    WITH w AS (
      SELECT w.Entity, w.SystemCustID, w.whisp_typ, w.ProductCategory, CAST(w.GoalGrossProfitImpact AS float) AS gp
      FROM dbo.NudgeWhispers w
      WHERE w.Entity = @entityId AND w.SystemCustID IN (${ids})
        AND w.whisp_typ <> 'Quotes'
        AND w.GoalGrossProfitImpact IS NOT NULL
    ), once AS (
      SELECT SystemCustID, MAX(gp) AS gp FROM w
      WHERE Entity = @entityId AND whisp_typ = 'Pricing' AND ProductCategory IS NOT NULL
      GROUP BY SystemCustID, ProductCategory
      UNION ALL
      SELECT SystemCustID, gp FROM w
      WHERE Entity = @entityId AND NOT (whisp_typ = 'Pricing' AND ProductCategory IS NOT NULL)
    )
    SELECT TOP (${limit})
      c.cust_nm AS name,
      c.cust_id AS custId,
      SUM(o.gp) AS rank,
      NULL AS currentSales,
      NULL AS previousSales,
      NULL AS change,
      SUM(o.gp) AS opportunity,
      COUNT(*) AS accounts
    FROM once o
    JOIN dbo.MainCustLst c ON c.cust_id = o.SystemCustID AND c.entity_id = @entityId
    GROUP BY c.cust_id, c.cust_nm
    ORDER BY SUM(o.gp) DESC, c.cust_id`,

  type_mix: (ids, limit) => `
    SELECT TOP (${limit})
      c.cust_grp_1 AS name,
      COUNT(*)     AS rank,
      NULL AS currentSales,
      NULL AS previousSales,
      NULL AS change,
      NULL AS opportunity,
      COUNT(*) AS accounts
    FROM dbo.MainCustLst c
    WHERE c.entity_id = @entityId AND c.cust_id IN (${ids})
    GROUP BY c.cust_grp_1
    ORDER BY COUNT(*) DESC, c.cust_grp_1`,

  // one product group off the year's table, since the category table's sales are two years, its orders invoice lines and its items units
  group_leaders: (ids, limit) => `
    SELECT TOP (${limit})
      COALESCE(NULLIF(LTRIM(RTRIM(c.cust_nm)), N''), d.customer_name) AS name,
      d.cust_id                 AS custId,
      d.PGAnnualSales           AS rank,
      d.PGAnnualSales           AS currentSales,
      NULL AS previousSales,
      NULL AS change,
      NULL AS opportunity,
      NULL AS accounts,
      NULL AS orders,
      d.Items                   AS items
    FROM dbo.WebCustDiv d
    LEFT JOIN dbo.MainCustLst c ON c.entity_id = d.entity_id AND c.cust_id = d.cust_id
    WHERE d.entity_id = @entityId AND d.cust_id IN (${ids})
      AND d.product_grp_1 = @group AND d.PGAnnualSales > 0
    ORDER BY CAST(d.PGAnnualSales AS float) DESC, d.cust_id`,

  top_items: (ids, limit) => `
    SELECT TOP (${limit})
      MAX(i.ItemDescription)                AS name,
      i.ItemCode                            AS code,
      SUM(CAST(i.AnnualSales AS float))     AS rank,
      SUM(CAST(i.AnnualSales AS float))     AS currentSales,
      NULL AS previousSales,
      NULL AS change,
      NULL AS opportunity,
      COUNT(DISTINCT i.SystemCustID)        AS accounts,
      SUM(CAST(i.AnnualInvoices AS float))  AS orders,
      NULL AS items
    FROM dbo.NudgeRevenueItemTable i
    WHERE i.Entity = @entityId AND i.SystemCustID IN (${ids})
      AND i.AnnualSales > 0
    GROUP BY i.ItemCode
    ORDER BY SUM(CAST(i.AnnualSales AS float)) DESC, i.ItemCode`,

  group_gap: (ids, limit) => `
    SELECT TOP (${limit})
      COALESCE(NULLIF(LTRIM(RTRIM(c.cust_nm)), N''), d.customer_name) AS name,
      d.cust_id                 AS custId,
      d.PGAnnualSales           AS rank,
      d.PGAnnualSales           AS currentSales,
      NULL AS previousSales,
      NULL AS change,
      NULL AS opportunity,
      NULL AS accounts,
      NULL AS orders,
      d.Items                   AS items
    FROM dbo.WebCustDiv d
    LEFT JOIN dbo.MainCustLst c ON c.entity_id = d.entity_id AND c.cust_id = d.cust_id
    WHERE d.entity_id = @entityId AND d.cust_id IN (${ids})
      AND d.product_grp_1 = @group AND d.PGAnnualSales > 0
      AND NOT EXISTS (
        SELECT 1 FROM dbo.WebCustDiv g
        WHERE g.entity_id = @entityId AND g.cust_id = d.cust_id AND g.product_grp_1 = @other AND g.PGAnnualSales > 0
      )
    ORDER BY CAST(d.PGAnnualSales AS float) DESC, d.cust_id`,

  margin_down: (ids, limit) => `
    SELECT TOP (${limit})
      c.cust_nm                             AS name,
      n.SystemCustID                        AS custId,
      CAST(n.CurrentAnnualSales AS float) - CAST(n.PreviousAnnualSales AS float) AS rank,
      n.CurrentAnnualSales                  AS currentSales,
      n.PreviousAnnualSales                 AS previousSales,
      NULL AS change,
      NULL AS opportunity,
      NULL AS accounts,
      NULL AS orders,
      NULL AS items,
      n.[CurrentAnnualGrossProfit%]         AS marginNow,
      n.[PreviousAnnualGrossProfit%]        AS marginBefore
    FROM dbo.NudgeRevenueTable n
    JOIN dbo.MainCustLst c ON c.cust_id = n.SystemCustID AND c.entity_id = @entityId
    WHERE n.Entity = @entityId AND n.SystemCustID IN (${ids})
      AND n.PreviousAnnualSales > 0 AND n.CurrentAnnualSales > n.PreviousAnnualSales
      AND n.[CurrentAnnualGrossProfit%] < n.[PreviousAnnualGrossProfit%]
    ORDER BY CAST(n.CurrentAnnualSales AS float) - CAST(n.PreviousAnnualSales AS float) DESC, n.SystemCustID`,

  returns: (ids, limit) => `
    SELECT TOP (${limit})
      c.cust_nm      AS name,
      o.cust_id      AS custId,
      o.ValueRtns    AS rank,
      o.ValueRtns    AS currentSales,
      NULL AS previousSales,
      NULL AS change,
      NULL AS opportunity,
      NULL AS accounts,
      o.NumRtns      AS orders,
      NULL AS items
    FROM dbo.WebOpsRtn o
    JOIN dbo.MainCustLst c ON c.cust_id = o.cust_id AND c.entity_id = @entityId
    WHERE o.entity_id = @entityId AND o.cust_id IN (${ids}) AND CAST(o.ValueRtns AS float) > 0
    ORDER BY CAST(o.ValueRtns AS float) DESC, o.cust_id`,

  stopped: (ids, limit) => `
    DECLARE @cut datetime = (SELECT TOP 1 MaxDate FROM dbo.SrcMaxDate WHERE entity_id = @entityId);
    SELECT TOP (${limit})
      c.cust_nm      AS name,
      x.cust_id      AS custId,
      x.sales        AS rank,
      x.sales        AS currentSales,
      NULL AS previousSales,
      NULL AS change,
      NULL AS opportunity,
      NULL AS accounts,
      NULL AS orders,
      NULL AS items,
      x.lastBought   AS lastBought
    FROM (
      SELECT h.cust_id, MAX(h.invoice_dt) AS lastBought, SUM(h.sales_amt) AS sales
      FROM dbo.MainSlsHist h
      WHERE h.entity_id = @entityId AND h.cust_id IN (${ids})
      GROUP BY h.cust_id
    ) x
    JOIN dbo.MainCustLst c ON c.cust_id = x.cust_id AND c.entity_id = @entityId
    WHERE c.entity_id = @entityId AND x.lastBought < DATEADD(month, -12, @cut) AND x.sales > 0
    ORDER BY x.sales DESC, x.cust_id`,

  largest: (ids, limit) => PORTFOLIO_SQL.assignments(ids, limit),

  // the same summary row the sales ranking reads, ranked on its own gross profit dollars
  largest_gp: (ids, limit) => `
    SELECT TOP (${limit})
      c.cust_nm                          AS name,
      n.SystemCustID                     AS custId,
      n.[CurrentAnnualGrossProfit$]      AS rank,
      n.CurrentAnnualSales               AS currentSales,
      n.PreviousAnnualSales              AS previousSales,
      NULL AS change,
      NULL AS opportunity,
      NULL AS accounts,
      NULL AS orders,
      NULL AS items,
      n.[CurrentAnnualGrossProfit%]      AS marginNow,
      n.[CurrentAnnualGrossProfit$]      AS grossProfit,
      n.[PreviousAnnualGrossProfit$]     AS grossProfitBefore
    FROM dbo.NudgeRevenueTable n
    JOIN dbo.MainCustLst c ON c.cust_id = n.SystemCustID AND c.entity_id = @entityId
    WHERE n.Entity = @entityId AND n.SystemCustID IN (${ids}) AND n.[CurrentAnnualGrossProfit$] IS NOT NULL
    ORDER BY CAST(n.[CurrentAnnualGrossProfit$] AS float) DESC, n.SystemCustID`,

  // an account with nothing in the year would fill the list with zeros, so only those with sales are ranked
  smallest: (ids, limit) => `
    SELECT TOP (${limit})
      c.cust_nm                AS name,
      n.SystemCustID           AS custId,
      n.CurrentAnnualSales     AS rank,
      n.CurrentAnnualSales     AS currentSales,
      n.PreviousAnnualSales    AS previousSales,
      NULL AS change,
      NULL AS opportunity,
      NULL AS accounts,
      n.TotalOrders            AS orders,
      NULL AS items
    FROM dbo.NudgeRevenueTable n
    JOIN dbo.MainCustLst c ON c.cust_id = n.SystemCustID AND c.entity_id = @entityId
    WHERE n.Entity = @entityId AND n.SystemCustID IN (${ids}) AND CAST(n.CurrentAnnualSales AS float) > 0
    ORDER BY CAST(n.CurrentAnnualSales AS float) ASC, n.SystemCustID`,

  assignments: (ids, limit) => `
    SELECT TOP (${limit})
      c.cust_nm                AS name,
      n.SystemCustID           AS custId,
      n.CurrentAnnualSales     AS rank,
      n.CurrentAnnualSales     AS currentSales,
      n.PreviousAnnualSales    AS previousSales,
      NULL AS change,
      NULL AS opportunity,
      NULL AS accounts,
      n.TotalOrders            AS orders,
      NULL AS items
    FROM dbo.NudgeRevenueTable n
    JOIN dbo.MainCustLst c ON c.cust_id = n.SystemCustID AND c.entity_id = @entityId
    WHERE n.Entity = @entityId AND n.SystemCustID IN (${ids})
    ORDER BY CAST(n.CurrentAnnualSales AS float) DESC, n.SystemCustID`,

  // popular means how many of the rep's accounts buy it, not what earns the most, or the list comes back as five items with one buyer each
  group_items: (ids, limit) => `
    SELECT TOP (${limit})
      MAX(i.ItemDescription)                AS name,
      i.ItemCode                            AS code,
      COUNT(DISTINCT i.SystemCustID)        AS rank,
      SUM(CAST(i.AnnualSales AS float))     AS currentSales,
      NULL AS previousSales,
      NULL AS change,
      NULL AS opportunity,
      COUNT(DISTINCT i.SystemCustID)        AS accounts,
      SUM(CAST(i.AnnualInvoices AS float))  AS orders,
      NULL AS items
    FROM dbo.NudgeRevenueItemTable i
    WHERE i.Entity = @entityId AND i.SystemCustID IN (${ids})
      AND i.ProductCategory = @group AND i.AnnualSales > 0
    GROUP BY i.ItemCode
    ORDER BY COUNT(DISTINCT i.SystemCustID) DESC, SUM(CAST(i.AnnualSales AS float)) DESC, i.ItemCode`,
};

export const AGGREGATED: PortfolioView[] = ['type_mix', 'group_items', 'top_items'];
