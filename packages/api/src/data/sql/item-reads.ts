import sql from 'mssql';
import type { AccountItem, ItemSort } from '@nudge/shared';
import type { FrequentItemRow, ItemRankDirection, LapsedItemRow, PeriodItemRow } from '../data-provider';
import { buildItem, ITEM_SORT_COLUMN } from '../item-facts';
import { nameProducts } from './product-names';
import { isoDay, ORDER_KEY, rawNum } from './sql-values';
import type { Scoped, SqlNum } from './sql-values';

export async function getItems(
  scoped: Scoped,
  custId: number,
  limit: number,
  sort: ItemSort,
  groups: readonly string[] | null = null,
): Promise<AccountItem[]> {
  // the ORDER BY comes from a fixed whitelist and never from the input, so there is no injection surface
  const orderCol = ITEM_SORT_COLUMN[sort];
  // a tie on a count goes to the larger sales, never the smaller, so a short list never fills with credits and zero sales lines, and sales is never named twice
  const tie = sort === 'sales' ? '' : 'AnnualSales DESC, ';
  const req = (await scoped()).input('custId', sql.Int, custId).input('limit', sql.Int, limit);
  const names = (groups ?? []).slice(0, 200);
  names.forEach((g, i) => req.input(`g${i}`, sql.NVarChar(200), g));
  const inGroups =
    groups === null ? '' : names.length > 0 ? ` AND ProductCategory IN (${names.map((_, i) => `@g${i}`).join(',')})` : ' AND 1 = 0';
  const r = await req.query<ItemRow>(
    `SELECT TOP (@limit)
           ProductCategory   AS productCategory,
           ItemCode          AS itemCode,
           ItemDescription   AS itemDescription,
           AnnualSales       AS annualSales,
           AnnualQty         AS annualQty,
           AnnualInvoices    AS annualInvoices,
           [AnnualGP%]       AS annualGpRate
         FROM dbo.NudgeRevenueItemTable
         WHERE Entity = @entityId AND SystemCustID = @custId${inGroups}
         ORDER BY ${orderCol} DESC, ${tie}ItemCode, ProductCategory`,
  );
  return r.recordset.map((row) => toItem(row));
}

export async function getSmallestItems(scoped: Scoped, custId: number, limit: number, sort: ItemSort): Promise<AccountItem[]> {
  const orderCol = ITEM_SORT_COLUMN[sort];
  const tie = sort === 'sales' ? '' : 'AnnualSales DESC, ';
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('limit', sql.Int, limit)
    .query<ItemRow>(
      `SELECT TOP (@limit)
           ProductCategory   AS productCategory,
           ItemCode          AS itemCode,
           ItemDescription   AS itemDescription,
           AnnualSales       AS annualSales,
           AnnualQty         AS annualQty,
           AnnualInvoices    AS annualInvoices,
           [AnnualGP%]       AS annualGpRate
         FROM dbo.NudgeRevenueItemTable
         WHERE Entity = @entityId AND SystemCustID = @custId AND ${orderCol} > 0
         ORDER BY ${orderCol} ASC, ${tie}ItemCode, ProductCategory`,
    );
  return r.recordset.map((row) => toItem(row));
}

function toItem(row: ItemRow): AccountItem {
  return buildItem({
    productCategory: row.productCategory ?? null,
    itemCode: row.itemCode ?? null,
    itemDescription: row.itemDescription ?? null,
    annualSales: rawNum(row.annualSales),
    annualQty: rawNum(row.annualQty),
    annualInvoices: rawNum(row.annualInvoices),
    annualGpRate: rawNum(row.annualGpRate),
  });
}

export async function getFrequentItems(scoped: Scoped, custId: number, limit: number): Promise<FrequentItemRow[]> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('limit', sql.Int, limit)
    .query<FrequentRaw>(
      `SELECT TOP (@limit) f.entity_product_id AS code, p.product_grp_1 AS grp,
                f.AnnualInvoices AS orders, f.AnnualSales AS sales
           FROM dbo.WebCustFreq f
           LEFT JOIN dbo.MainProdLst p ON p.product_id = f.product_id AND p.entity_id = f.entity_id
          WHERE f.entity_id = @entityId AND f.cust_id = @custId
          ORDER BY f.AnnualInvoices DESC, f.AnnualSales DESC, f.entity_product_id`,
    );
  return r.recordset.map((row) => ({
    code: String(row.code ?? '').trim(),
    group: row.grp ? String(row.grp).trim() : null,
    orders: rawNum(row.orders),
    sales: rawNum(row.sales),
  }));
}

export async function getItemsInPeriod(
  scoped: Scoped,
  custId: number,
  days: number,
  limit: number,
  sort: ItemSort,
  direction: ItemRankDirection,
): Promise<PeriodItemRow[]> {
  // the ranking expression and the direction come from fixed lists, so nothing typed reaches the SQL
  const ranked = PERIOD_ITEM_RANK[sort];
  const tie = sort === 'sales' ? '' : 'SUM(h.sales_amt) DESC, ';
  const order = direction === 'top' ? 'DESC' : 'ASC';
  const bought = direction === 'top' ? '' : `HAVING ${ranked} > 0`;
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('days', sql.Int, days)
    .input('limit', sql.Int, limit)
    .query<Record<string, unknown>>(
      `DECLARE @d datetime = (SELECT MAX(invoice_dt) FROM dbo.MainSlsHist WHERE entity_id = @entityId);
         SELECT TOP (@limit) h.product_id AS productId,
                SUM(h.sales_amt) AS sales, SUM(h.bill_qty) AS units, COUNT(DISTINCT ${ORDER_KEY}) AS orders
           FROM dbo.MainSlsHist h
          WHERE h.entity_id = @entityId AND h.cust_id = @custId
            AND h.invoice_dt > DATEADD(day, -@days, @d)
          GROUP BY h.product_id
          ${bought}
          ORDER BY ${ranked} ${order}, ${tie}h.product_id
         OPTION (RECOMPILE)`,
    );
  const names = await nameProducts(
    scoped,
    r.recordset.map((row) => Number(row.productId)),
  );
  return r.recordset.map((row) => ({
    ...names(Number(row.productId)),
    sales: rawNum(row.sales),
    units: rawNum(row.units),
    orders: rawNum(row.orders),
  }));
}

export async function getItemsBetween(scoped: Scoped, custId: number, from: string, to: string, limit: number): Promise<PeriodItemRow[]> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('from', sql.Date, from)
    .input('to', sql.Date, to)
    .input('limit', sql.Int, limit)
    .query<Record<string, unknown>>(
      `SELECT TOP (@limit) h.product_id AS productId,
                SUM(h.sales_amt) AS sales, SUM(h.bill_qty) AS units, COUNT(DISTINCT ${ORDER_KEY}) AS orders
           FROM dbo.MainSlsHist h
          WHERE h.entity_id = @entityId AND h.cust_id = @custId AND h.invoice_dt >= @from AND h.invoice_dt < DATEADD(day, 1, @to)
          GROUP BY h.product_id
         HAVING SUM(h.sales_amt) > 0
          ORDER BY SUM(h.sales_amt) DESC, h.product_id`,
    );
  const names = await nameProducts(
    scoped,
    r.recordset.map((row) => Number(row.productId)),
  );
  return r.recordset.map((row) => ({
    ...names(Number(row.productId)),
    sales: rawNum(row.sales),
    units: rawNum(row.units),
    orders: rawNum(row.orders),
  }));
}

export async function getLapsedItems(
  scoped: Scoped,
  custId: number,
  limit: number,
  groups: string[] | null = null,
): Promise<LapsedItemRow[]> {
  const req = (await scoped()).input('custId', sql.Int, custId).input('limit', sql.Int, limit);
  const inGroups = (groups ?? []).map((g, i) => {
    req.input(`lg${i}`, sql.NVarChar(200), g);
    return `@lg${i}`;
  });
  // the group a product is filed under is the one its name is read from, so the narrowed list and its labels agree
  const narrowed =
    inGroups.length > 0
      ? `AND b.product_id IN (SELECT product_id FROM dbo.MainProdLst WHERE entity_id = @entityId AND product_grp_1 IN (${inGroups.join(',')}))`
      : '';
  // the anchor is held in a variable and the plan made for each account, as a plan cached for one account can take ten times longer on another
  const r = await req.query<Record<string, unknown>>(
    `DECLARE @d datetime = (SELECT MAX(invoice_dt) FROM dbo.MainSlsHist WHERE entity_id = @entityId);
         WITH recent AS (
                SELECT DISTINCT product_id FROM dbo.MainSlsHist
                 WHERE entity_id = @entityId AND cust_id = @custId
                   AND invoice_dt > DATEADD(day, -181, @d)
              ),
              before AS (
                SELECT entity_id, product_id, SUM(sales_amt) AS sales, MAX(invoice_dt) AS last_seen
                  FROM dbo.MainSlsHist
                 WHERE entity_id = @entityId AND cust_id = @custId
                   AND invoice_dt > DATEADD(day, -545, @d)
                   AND invoice_dt <= DATEADD(day, -181, @d)
                 GROUP BY entity_id, product_id
              )
         SELECT TOP (@limit) b.product_id AS productId,
                b.sales AS wasWorth, b.last_seen AS lastBought, @d AS anchorDt
           FROM before b
          WHERE b.entity_id = @entityId AND b.product_id NOT IN (SELECT product_id FROM recent) AND b.sales > 0 ${narrowed}
          ORDER BY b.sales DESC, b.product_id
         OPTION (RECOMPILE)`,
  );
  const names = await nameProducts(
    scoped,
    r.recordset.map((row) => Number(row.productId)),
  );
  return r.recordset.map((row) => ({
    ...names(Number(row.productId)),
    wasWorth: rawNum(row.wasWorth),
    lastBought: isoDay(row.lastBought),
    anchor: isoDay(row.anchorDt),
  }));
}

interface ItemRow {
  productCategory: string | null;
  itemCode: string | null;
  itemDescription: string | null;
  annualSales: SqlNum;
  annualQty: SqlNum;
  annualInvoices: SqlNum;
  annualGpRate: SqlNum;
}

interface FrequentRaw {
  code: string | null;
  grp: string | null;
  orders: unknown;
  sales: unknown;
}

const PERIOD_ITEM_RANK: Record<ItemSort, string> = {
  sales: 'SUM(h.sales_amt)',
  units: 'SUM(h.bill_qty)',
  orders: `COUNT(DISTINCT ${ORDER_KEY})`,
};
