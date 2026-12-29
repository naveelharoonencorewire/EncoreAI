import sql from 'mssql';
import type { MarginRiskRow, ModelGapRow, PeerItemRow, PriceMethodRow, UnagreedItemRow } from '../data-provider';
import { nameProducts } from './product-names';
import { ORDER_KEY, rawNum } from './sql-values';
import type { Scoped } from './sql-values';

export async function getPriceMethodMix(scoped: Scoped, custId: number): Promise<PriceMethodRow | null> {
  const r = await (await scoped()).input('custId', sql.Int, custId).query<PriceMixRaw>(
    `SELECT TotSls AS totalSales, NormSls AS normalSales, SPASls AS agreementSales, OvrSls AS overrideSales,
              NormCst AS normalCost, SPACst AS agreementCost, OvrCst AS overrideCost,
              OvrItm AS overrideItems, SPAItm AS agreementItems
         FROM dbo.SrcCustPrcMtd
        WHERE entity_id = @entityId AND cust_id = @custId`,
  );
  const row = r.recordset[0];
  if (!row) return null;
  return {
    totalSales: rawNum(row.totalSales),
    normalSales: rawNum(row.normalSales),
    agreementSales: rawNum(row.agreementSales),
    overrideSales: rawNum(row.overrideSales),
    normalCost: rawNum(row.normalCost),
    agreementCost: rawNum(row.agreementCost),
    overrideCost: rawNum(row.overrideCost),
    overrideItems: rawNum(row.overrideItems),
    agreementItems: rawNum(row.agreementItems),
  };
}

export async function getMarginRisk(scoped: Scoped, custId: number): Promise<MarginRiskRow | null> {
  const r = await (await scoped()).input('custId', sql.Int, custId).query<Record<string, unknown>>(
    `SELECT BelowTriggerSls AS sales, BelowTriggerGM AS profit, GPRate AS rate
         FROM dbo.WebPrcMinMgn
        WHERE entity_id = @entityId AND cust_id = @custId`,
  );
  const row = r.recordset[0];
  if (!row) return null;
  return {
    belowTriggerSales: rawNum(row.sales),
    belowTriggerProfit: rawNum(row.profit),
    profitRate: rawNum(row.rate),
  };
}

// S is agreement, O is override and N is normal, which sums to their own annual split to the penny
export async function getPriceMethodInPeriod(scoped: Scoped, custId: number, days: number): Promise<PriceMethodRow | null> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('days', sql.Int, days)
    .query<Record<string, unknown>>(
      `WITH anchor AS (SELECT MAX(invoice_dt) AS d FROM dbo.MainSlsHist WHERE entity_id = @entityId),
              lines AS (
                SELECT Prc_Md, product_id, sales_amt, cost_amt FROM dbo.MainSlsHist
                 WHERE entity_id = @entityId AND cust_id = @custId
                   AND invoice_dt > DATEADD(day, -@days, (SELECT d FROM anchor))
              )
         SELECT SUM(sales_amt) AS totalSales,
                SUM(CASE WHEN Prc_Md = 'N' THEN sales_amt ELSE 0 END) AS normalSales,
                SUM(CASE WHEN Prc_Md = 'S' THEN sales_amt ELSE 0 END) AS agreementSales,
                SUM(CASE WHEN Prc_Md = 'O' THEN sales_amt ELSE 0 END) AS overrideSales,
                SUM(CASE WHEN Prc_Md = 'N' THEN cost_amt ELSE 0 END) AS normalCost,
                SUM(CASE WHEN Prc_Md = 'S' THEN cost_amt ELSE 0 END) AS agreementCost,
                SUM(CASE WHEN Prc_Md = 'O' THEN cost_amt ELSE 0 END) AS overrideCost,
                COUNT(DISTINCT CASE WHEN Prc_Md = 'S' THEN product_id END) AS agreementItems,
                COUNT(DISTINCT CASE WHEN Prc_Md = 'O' THEN product_id END) AS overrideItems
           FROM lines`,
    );
  const row = r.recordset[0];
  if (!row || rawNum(row.totalSales) === null) return null;
  return {
    totalSales: rawNum(row.totalSales),
    normalSales: rawNum(row.normalSales),
    agreementSales: rawNum(row.agreementSales),
    overrideSales: rawNum(row.overrideSales),
    normalCost: rawNum(row.normalCost),
    agreementCost: rawNum(row.agreementCost),
    overrideCost: rawNum(row.overrideCost),
    agreementItems: rawNum(row.agreementItems),
    overrideItems: rawNum(row.overrideItems),
  };
}

export async function getPeerItemGaps(scoped: Scoped, custId: number, limit: number): Promise<PeerItemRow[]> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('limit', sql.Int, limit)
    .input('minPeers', sql.Int, MIN_PEER_ACCOUNTS)
    .query<Record<string, unknown>>(
      `WITH cohort AS (
           SELECT cust_grp_1 FROM dbo.MainCustLst WHERE entity_id = @entityId AND cust_id = @custId
         ), mine AS (
           SELECT entity_id, product_id, AnnualSales, AnnualGPPct
             FROM dbo.WebCustbySku WHERE entity_id = @entityId AND cust_id = @custId
         ), peers AS (
           SELECT s.product_id, AVG(s.AnnualGPPct) AS peerGp, COUNT(DISTINCT s.cust_id) AS peerAccounts
             FROM dbo.WebCustbySku s
             JOIN dbo.MainCustLst c ON c.cust_id = s.cust_id AND c.entity_id = s.entity_id
            WHERE s.entity_id = @entityId AND s.cust_id <> @custId
              AND s.product_id IN (SELECT product_id FROM mine)
              AND c.cust_grp_1 = (SELECT cust_grp_1 FROM cohort)
            GROUP BY s.product_id
         )
         SELECT TOP (@limit) m.product_id AS productId,
                m.AnnualSales AS sales, m.AnnualGPPct AS ownMargin,
                pe.peerGp AS peerMargin, pe.peerAccounts
           FROM mine m
           JOIN peers pe ON pe.product_id = m.product_id
          WHERE m.entity_id = @entityId AND pe.peerAccounts >= @minPeers
            AND m.AnnualGPPct < pe.peerGp AND m.AnnualSales > 0
          ORDER BY (pe.peerGp - m.AnnualGPPct) * m.AnnualSales DESC, m.product_id
         OPTION (OPTIMIZE FOR UNKNOWN)`,
    );
  // the product list is read for the few rows kept, since joining it above makes the plan many times slower
  const names = await nameProducts(
    scoped,
    r.recordset.map((row) => Number(row.productId)),
  );
  return r.recordset.map((row) => ({
    ...names(Number(row.productId)),
    sales: rawNum(row.sales),
    ownMargin: rawNum(row.ownMargin),
    peerMargin: rawNum(row.peerMargin),
    peerAccounts: rawNum(row.peerAccounts) ?? 0,
  }));
}

export async function getUnagreedItems(scoped: Scoped, custId: number, limit: number): Promise<UnagreedItemRow[]> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('limit', sql.Int, limit)
    .query<Record<string, unknown>>(
      `SELECT TOP (@limit) h.product_id AS productId,
                SUM(h.sales_amt) AS sales, COUNT(DISTINCT ${ORDER_KEY}) AS orders
           FROM dbo.MainSlsHist h
          WHERE h.entity_id = @entityId AND h.cust_id = @custId
            AND h.invoice_dt > DATEADD(day, -361, (SELECT MAX(invoice_dt) FROM dbo.MainSlsHist WHERE entity_id = @entityId))
          GROUP BY h.product_id
         HAVING SUM(CASE WHEN h.Prc_Md = 'S' THEN h.sales_amt ELSE 0 END) = 0 AND SUM(h.sales_amt) > 0
          ORDER BY SUM(h.sales_amt) DESC, h.product_id`,
    );
  const names = await nameProducts(
    scoped,
    r.recordset.map((row) => Number(row.productId)),
  );
  return r.recordset.map((row) => ({
    ...names(Number(row.productId)),
    sales: rawNum(row.sales),
    orders: rawNum(row.orders),
  }));
}

export async function getModelGaps(scoped: Scoped, custId: number, limit: number): Promise<ModelGapRow[]> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('limit', sql.Int, limit)
    .query<Record<string, unknown>>(
      `SELECT TOP (@limit) product_grp_1 AS name, CurrentGP AS currentProfit,
                ModelGP AS modelProfit, SumSls AS sales
           FROM dbo.WebPrcLMLV
          WHERE entity_id = @entityId AND cust_id = @custId
          ORDER BY (ModelGP - CurrentGP) DESC, product_grp_1`,
    );
  return r.recordset.map((row) => ({
    name: String(row.name ?? '').trim(),
    currentProfit: rawNum(row.currentProfit),
    modelProfit: rawNum(row.modelProfit),
    sales: rawNum(row.sales),
  }));
}

// below this a cohort average is close enough to one account's price to identify it, so the row is dropped entirely
const MIN_PEER_ACCOUNTS = 3;

interface PriceMixRaw {
  totalSales: unknown;
  normalSales: unknown;
  agreementSales: unknown;
  overrideSales: unknown;
  normalCost: unknown;
  agreementCost: unknown;
  overrideCost: unknown;
  overrideItems: unknown;
  agreementItems: unknown;
}
