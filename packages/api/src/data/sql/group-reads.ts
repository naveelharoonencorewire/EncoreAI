import sql from 'mssql';
import { GROUP_SALES_LABEL } from '@nudge/shared';
import type { ProductGroup } from '@nudge/shared';
import type { GroupPerformanceRow } from '../data-provider';
import { metricDisplay, metricValue } from '../metric-format';
import { rawNum, UNLISTED_GROUP } from './sql-values';
import type { Scoped, SqlNum } from './sql-values';

export async function getProductGroups(scoped: Scoped, custId: number): Promise<ProductGroup[]> {
  const r = await (await scoped()).input('custId', sql.Int, custId).query<ProductGroupRow>(
    `SELECT pc.ProductCategory  AS name,
              pc.LastYearSales    AS spend,
              pc.TargetAnnualSales AS target,
              c.NumBuyCust AS buyers, c.MaxOfNumBuyCust AS buyersOf, c.cust_grp_1 AS customerType, c.ModelSls AS model
       FROM dbo.NudgeRevenueProductCategoryTable pc
       LEFT JOIN dbo.ChannelRev201 c ON c.entity_id = @entityId AND c.cust_id = @custId AND c.product_grp_1 = pc.ProductCategory
       WHERE pc.Entity = @entityId AND pc.SystemCustID = @custId
       ORDER BY pc.LastYearSales DESC, pc.ProductCategory ASC`,
  );
  return r.recordset
    .filter((row) => (row.name ?? '').trim() !== '')
    .map((row) => {
      const target = rawNum(row.target);
      const spend = rawNum(row.spend) ?? 0;
      const buyers = rawNum(row.buyers);
      const of = rawNum(row.buyersOf);
      const model = rawNum(row.model);
      const type = row.customerType ? String(row.customerType).trim().toLowerCase() : '';
      return {
        name: String(row.name).trim(),
        peers: buyers !== null && of !== null && of > 0 && type && model !== null && model > 0 ? { buyers, of, customerType: type } : null,
        // two years of their sales times the type's share, the figure the 201 whisper text states
        model:
          model !== null && model > 0
            ? {
                key: 'group_model_sales',
                label: 'At their type share, over two years',
                value: metricValue('money', model),
                display: metricDisplay('money', model),
              }
            : null,
        buying: spend > 0,
        sales:
          spend > 0
            ? { key: 'group_sales', label: GROUP_SALES_LABEL, value: metricValue('money', spend), display: metricDisplay('money', spend) }
            : null,
        target:
          target !== null && target > 0
            ? {
                key: 'group_target',
                label: 'Annual target',
                value: metricValue('money', target),
                display: metricDisplay('money', target),
              }
            : null,
      };
    });
}

// a group bought last year and none this year has a WebTndProd row and no WebCustDiv row, so it is added from there or the steepest declines never show
export async function getGroupPerformance(scoped: Scoped, custId: number): Promise<GroupPerformanceRow[]> {
  const r = await (await scoped()).input('custId', sql.Int, custId).query<GroupPerfRaw>(
    `SELECT d.product_grp_1 AS name,
              d.PGAnnualSales AS sales,
              d.PGAnnualCosts AS costs,
              d.PGAnnualGP    AS grossProfit,
              d.Items         AS items,
              t.CurrentYear   AS currentYear,
              t.PreviousYear  AS previousYear
         FROM dbo.WebCustDiv d
         LEFT JOIN dbo.WebTndProd t
           ON t.entity_id = d.entity_id AND t.cust_id = d.cust_id AND t.product_grp_1 = d.product_grp_1
        WHERE d.entity_id = @entityId AND d.cust_id = @custId
       UNION ALL
       SELECT t.product_grp_1, 0, NULL, NULL, NULL, t.CurrentYear, t.PreviousYear
         FROM dbo.WebTndProd t
        WHERE t.entity_id = @entityId AND t.cust_id = @custId AND t.PreviousYear > 0
          AND NOT EXISTS (SELECT 1 FROM dbo.WebCustDiv d WHERE d.entity_id = t.entity_id AND d.cust_id = t.cust_id AND d.product_grp_1 = t.product_grp_1)
        ORDER BY sales DESC, name
       OPTION (OPTIMIZE FOR UNKNOWN)`,
  );
  return r.recordset
    .filter((row) => (row.name ?? '').trim() !== '')
    .map((row) => ({
      name: String(row.name).trim(),
      sales: rawNum(row.sales),
      costs: rawNum(row.costs),
      grossProfit: rawNum(row.grossProfit),
      items: rawNum(row.items),
      currentYear: rawNum(row.currentYear),
      previousYear: rawNum(row.previousYear),
    }));
}

export async function getGroupPerformanceInPeriod(scoped: Scoped, custId: number, days: number): Promise<GroupPerformanceRow[]> {
  // past a year the window and the same window a year earlier overlap, and the overlap counts only as now, so last year comes out short
  if (!Number.isInteger(days) || days < 1 || days > 365)
    throw new RangeError(`group performance window of ${days} days is outside 1 to 365`);
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('days', sql.Int, days)
    .query<Record<string, unknown>>(
      `WITH anchor AS (SELECT MAX(invoice_dt) AS d FROM dbo.MainSlsHist WHERE entity_id = @entityId),
              lines AS (
                SELECT p.product_grp_1 AS grp, h.product_id, h.sales_amt, h.cost_amt,
                       CASE WHEN h.invoice_dt > DATEADD(day, -@days, (SELECT d FROM anchor)) THEN 1 ELSE 0 END AS is_now
                  FROM dbo.MainSlsHist h
                  LEFT JOIN dbo.MainProdLst p ON p.product_id = h.product_id AND p.entity_id = h.entity_id
                 WHERE h.entity_id = @entityId AND h.cust_id = @custId
                   AND (p.product_id IS NULL OR p.product_grp_1 IS NOT NULL)
                   AND h.invoice_dt > DATEADD(day, -(@days + 365), (SELECT d FROM anchor))
                   AND (h.invoice_dt > DATEADD(day, -@days, (SELECT d FROM anchor))
                        OR h.invoice_dt <= DATEADD(day, -365, (SELECT d FROM anchor)))
              )
         SELECT grp AS name,
                SUM(CASE WHEN is_now = 1 THEN sales_amt ELSE 0 END) AS sales,
                SUM(CASE WHEN is_now = 1 THEN cost_amt ELSE 0 END) AS costs,
                COUNT(DISTINCT CASE WHEN is_now = 1 THEN product_id END) AS items,
                SUM(CASE WHEN is_now = 0 THEN sales_amt ELSE 0 END) AS previousYear,
                SUM(CASE WHEN is_now = 0 THEN cost_amt ELSE 0 END) AS previousCosts
           FROM lines
          GROUP BY grp
          ORDER BY SUM(CASE WHEN is_now = 1 THEN sales_amt ELSE 0 END) DESC, grp`,
    );
  return r.recordset.map((row) => {
    const sales = rawNum(row.sales);
    const costs = rawNum(row.costs);
    return {
      name: String(row.name ?? '').trim() || UNLISTED_GROUP,
      sales,
      costs,
      grossProfit: sales !== null && costs !== null ? sales - costs : null,
      items: rawNum(row.items),
      currentYear: sales,
      previousYear: rawNum(row.previousYear),
      previousCosts: rawNum(row.previousCosts),
    };
  });
}

// the days named against the same days a year before, so a calendar period is answered off the ledger, without the annual or two year tables
export async function getGroupPerformanceBetween(scoped: Scoped, custId: number, from: string, to: string): Promise<GroupPerformanceRow[]> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('from', sql.Date, from)
    .input('to', sql.Date, to)
    .query<Record<string, unknown>>(
      `WITH lines AS (
                SELECT p.product_grp_1 AS grp, h.product_id, h.sales_amt, h.cost_amt,
                       CASE WHEN h.invoice_dt >= @from THEN 1 ELSE 0 END AS is_now
                  FROM dbo.MainSlsHist h
                  LEFT JOIN dbo.MainProdLst p ON p.product_id = h.product_id AND p.entity_id = h.entity_id
                 WHERE h.entity_id = @entityId AND h.cust_id = @custId
                   AND (p.product_id IS NULL OR p.product_grp_1 IS NOT NULL)
                   AND ((h.invoice_dt >= @from AND h.invoice_dt < DATEADD(day, 1, @to))
                        OR (h.invoice_dt >= DATEADD(year, -1, @from) AND h.invoice_dt < DATEADD(day, 1, DATEADD(year, -1, @to))))
              )
         SELECT grp AS name,
                SUM(CASE WHEN is_now = 1 THEN sales_amt ELSE 0 END) AS sales,
                SUM(CASE WHEN is_now = 1 THEN cost_amt ELSE 0 END) AS costs,
                COUNT(DISTINCT CASE WHEN is_now = 1 THEN product_id END) AS items,
                SUM(CASE WHEN is_now = 0 THEN sales_amt ELSE 0 END) AS previousYear,
                SUM(CASE WHEN is_now = 0 THEN cost_amt ELSE 0 END) AS previousCosts
           FROM lines
          GROUP BY grp
          ORDER BY SUM(CASE WHEN is_now = 1 THEN sales_amt ELSE 0 END) DESC, grp`,
    );
  return r.recordset.map((row) => {
    const sales = rawNum(row.sales);
    const costs = rawNum(row.costs);
    return {
      name: String(row.name ?? '').trim() || UNLISTED_GROUP,
      sales,
      costs,
      grossProfit: sales !== null && costs !== null ? sales - costs : null,
      items: rawNum(row.items),
      currentYear: sales,
      previousYear: rawNum(row.previousYear),
      previousCosts: rawNum(row.previousCosts),
    };
  });
}

interface ProductGroupRow {
  name: string | null;
  spend: SqlNum;
  target: SqlNum;
  buyers: SqlNum;
  buyersOf: SqlNum;
  customerType: string | null;
  model: SqlNum;
}

interface GroupPerfRaw {
  name: string | null;
  sales: unknown;
  costs: unknown;
  grossProfit: unknown;
  items: unknown;
  currentYear: unknown;
  previousYear: unknown;
}
