import sql from 'mssql';
import type { AccountItem, InvoiceRef, ItemRef } from '@nudge/shared';
import { buildHistoryRow, buildInvoiceLine, formatDate } from '../history-facts';
import { ORDER_KEY, rawNum } from './sql-values';
import type { Scoped, SqlNum } from './sql-values';
import type { ItemTotalMatch, ItemTotalRow } from '../data-provider';

export async function getItemHistory(scoped: Scoped, custId: number, itemCode: string, limit: number): Promise<AccountItem[]> {
  // the "#internal number" an answer shows for a product missing from their list is the ledger's own id, so it is read as that and not as a code
  const internal = /^#(\d+)$/.exec(itemCode.trim());
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('itemCode', sql.NVarChar(255), itemCode.trim())
    .input('internalId', sql.Int, internal ? Number(internal[1]) : null)
    .input('limit', sql.Int, limit)
    .query<HistorySqlRow>(
      `WITH listed AS (
           SELECT product_id FROM dbo.MainProdLst WHERE entity_id = @entityId AND entity_product_id = @itemCode
         ), bought AS (
           SELECT TOP 1 product_id FROM dbo.MainSlsHist
            WHERE entity_id = @entityId AND cust_id = @custId AND product_id IN (SELECT product_id FROM listed)
         ), ids AS (
           SELECT product_id FROM listed
           UNION
           SELECT product_id FROM dbo.WebCustbySku
            WHERE entity_id = @entityId AND cust_id = @custId AND entity_product_id = @itemCode AND NOT EXISTS (SELECT 1 FROM bought)
           UNION
           SELECT @internalId WHERE @internalId IS NOT NULL
         )
         SELECT TOP (@limit)
           sh.invoice_dt   AS invoiceDate,
           sh.invoice_nbr  AS invoiceNumber,
           sh.bill_qty     AS qty,
           sh.sales_amt    AS sales
         FROM dbo.MainSlsHist sh
         WHERE sh.entity_id = @entityId AND sh.cust_id = @custId AND sh.product_id IN (SELECT product_id FROM ids)
         ORDER BY sh.invoice_dt DESC, sh.invoice_nbr DESC, sh.sales_amt DESC, sh.bill_qty DESC
         OPTION (RECOMPILE)`,
    );
  return r.recordset.map((row) =>
    buildHistoryRow({
      date: row.invoiceDate,
      invoiceNumber: row.invoiceNumber ?? null,
      qty: rawNum(row.qty),
      sales: rawNum(row.sales),
    }),
  );
}

export async function getInvoiceLines(scoped: Scoped, custId: number, invoiceNumber: string): Promise<AccountItem[]> {
  // scoped to the caller's cust_id so an invoice from another account never resolves, and to its latest date since a number can come back with other lines
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('invoiceNumber', sql.NVarChar(255), invoiceNumber)
    .query<InvoiceLineSqlRow>(
      `SELECT
           pl.entity_product_id AS itemCode,
           pl.product_grp_1     AS category,
           sh.bill_qty          AS qty,
           sh.sales_amt         AS sales
         FROM dbo.MainSlsHist sh
         LEFT JOIN dbo.MainProdLst pl
           ON pl.product_id = sh.product_id AND pl.entity_id = sh.entity_id
         WHERE sh.entity_id = @entityId AND sh.cust_id = @custId AND sh.invoice_nbr = @invoiceNumber
           AND sh.invoice_dt = (SELECT MAX(x.invoice_dt) FROM dbo.MainSlsHist x
                                WHERE x.entity_id = @entityId AND x.cust_id = @custId AND x.invoice_nbr = @invoiceNumber)
         ORDER BY sh.sales_amt DESC, pl.entity_product_id, sh.bill_qty`,
    );
  return r.recordset.map((row) =>
    buildInvoiceLine({
      itemCode: row.itemCode ?? null,
      category: row.category ?? null,
      qty: rawNum(row.qty),
      sales: rawNum(row.sales),
    }),
  );
}

export async function findItemCategories(scoped: Scoped, custId: number, query: string): Promise<string[]> {
  // matched at category level, since product_nm holds the item code and the category is the only speakable handle
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('q', sql.NVarChar(200), `%${query.trim()}%`)
    .query<{ category: string | null }>(
      `SELECT ProductCategory AS category, SUM(AnnualSales) AS sales
         FROM dbo.NudgeRevenueItemTable
         WHERE Entity = @entityId AND SystemCustID = @custId AND ProductCategory LIKE @q
         GROUP BY ProductCategory
         ORDER BY sales DESC, ProductCategory`,
    );
  return r.recordset.map((row) => row.category).filter((c): c is string => Boolean(c));
}

// each match is a fixed clause, and the typed value only ever reaches the query as a parameter
const ITEM_TOTAL_WHERE: Record<ItemTotalMatch, string> = {
  code: 'ItemCode = @value',
  prefix: "ItemCode LIKE @value ESCAPE '\\'",
  category: 'ProductCategory = @value',
};

export async function getItemTotals(
  scoped: Scoped,
  custId: number,
  match: ItemTotalMatch,
  value: string,
  limit: number,
): Promise<ItemTotalRow> {
  const v = value.trim();
  // a LIKE wildcard the rep typed is matched as itself
  const bound = match === 'prefix' ? `${v.replace(/[\\%_[]/g, '\\$&')}%` : v;
  // the window totals are taken over every matching row before TOP keeps the largest few
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('value', sql.NVarChar(255), bound)
    .input('limit', sql.Int, limit)
    .query<ItemTotalSqlRow>(
      `SELECT TOP (@limit)
           ProductCategory   AS productCategory,
           ItemCode          AS itemCode,
           ItemDescription   AS itemDescription,
           AnnualSales       AS annualSales,
           AnnualQty         AS annualQty,
           AnnualInvoices    AS annualInvoices,
           [AnnualGP%]       AS annualGpRate,
           COUNT(*) OVER ()          AS codes,
           SUM(AnnualSales) OVER ()  AS totalSales,
           SUM(AnnualQty) OVER ()    AS totalUnits
         FROM dbo.NudgeRevenueItemTable
         WHERE Entity = @entityId AND SystemCustID = @custId AND ${ITEM_TOTAL_WHERE[match]}
         ORDER BY AnnualSales DESC, ItemCode, ProductCategory`,
    );
  const first = r.recordset[0];
  return {
    codes: first ? (rawNum(first.codes) ?? 0) : 0,
    sales: first ? rawNum(first.totalSales) : null,
    units: first ? rawNum(first.totalUnits) : null,
    items: r.recordset.map((row) => ({
      productCategory: row.productCategory ?? null,
      itemCode: row.itemCode ?? null,
      itemDescription: row.itemDescription ?? null,
      annualSales: rawNum(row.annualSales),
      annualQty: rawNum(row.annualQty),
      annualInvoices: rawNum(row.annualInvoices),
      annualGpRate: rawNum(row.annualGpRate),
    })),
  };
}

// the ledger's lines matched through the product list, whose product_grp_1 is the category the item table files a code under
const LEDGER_TOTAL_WHERE: Record<ItemTotalMatch, string> = {
  code: 'p.entity_product_id = @value',
  prefix: "p.entity_product_id LIKE @value ESCAPE '\\'",
  category: 'p.product_grp_1 = @value',
};

export async function getItemTotalsBetween(
  scoped: Scoped,
  custId: number,
  match: ItemTotalMatch,
  value: string,
  from: string,
  to: string,
  limit: number,
): Promise<ItemTotalRow> {
  const v = value.trim();
  const bound = match === 'prefix' ? `${v.replace(/[\\%_[]/g, '\\$&')}%` : v;
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('value', sql.NVarChar(255), bound)
    .input('from', sql.Date, from)
    .input('to', sql.Date, to)
    .input('limit', sql.Int, limit)
    .query<ItemTotalSqlRow>(
      `WITH lines AS (
           SELECT p.entity_product_id AS itemCode, p.product_grp_1 AS productCategory, h.sales_amt, h.cost_amt, h.bill_qty, ${ORDER_KEY} AS orderKey
             FROM dbo.MainSlsHist h
             JOIN dbo.MainProdLst p ON p.product_id = h.product_id AND p.entity_id = h.entity_id
            WHERE h.entity_id = @entityId AND h.cust_id = @custId
              AND h.invoice_dt >= @from AND h.invoice_dt < DATEADD(day, 1, @to)
              AND ${LEDGER_TOTAL_WHERE[match]}
         ), codes AS (
           SELECT itemCode, MAX(productCategory) AS productCategory, SUM(sales_amt) AS sales, SUM(cost_amt) AS cost,
                  SUM(bill_qty) AS qty, COUNT(DISTINCT orderKey) AS orders
             FROM lines
            GROUP BY itemCode
         )
         SELECT TOP (@limit)
           productCategory,
           itemCode,
           itemCode AS itemDescription,
           sales  AS annualSales,
           qty    AS annualQty,
           orders AS annualInvoices,
           CASE WHEN sales > 0 THEN (sales - cost) / sales END AS annualGpRate,
           COUNT(*) OVER ()   AS codes,
           SUM(sales) OVER () AS totalSales,
           SUM(qty) OVER ()   AS totalUnits
         FROM codes
         ORDER BY sales DESC, itemCode`,
    );
  const first = r.recordset[0];
  return {
    codes: first ? (rawNum(first.codes) ?? 0) : 0,
    sales: first ? rawNum(first.totalSales) : null,
    units: first ? rawNum(first.totalUnits) : null,
    items: r.recordset.map((row) => ({
      productCategory: row.productCategory ?? null,
      itemCode: row.itemCode ?? null,
      itemDescription: row.itemDescription ?? null,
      annualSales: rawNum(row.annualSales),
      annualQty: rawNum(row.annualQty),
      annualInvoices: rawNum(row.annualInvoices),
      annualGpRate: rawNum(row.annualGpRate),
    })),
  };
}

export async function getItemCategoryNames(scoped: Scoped, custId: number): Promise<string[]> {
  const r = await (await scoped()).input('custId', sql.Int, custId).query<{ category: string | null }>(
    `SELECT ProductCategory AS category, SUM(AnnualSales) AS sales
       FROM dbo.NudgeRevenueItemTable
       WHERE Entity = @entityId AND SystemCustID = @custId AND ProductCategory IS NOT NULL
       GROUP BY ProductCategory
       ORDER BY sales DESC, ProductCategory`,
  );
  return r.recordset.map((row) => (row.category ?? '').trim()).filter((c) => c.length > 0);
}

export async function getCategoryHistory(scoped: Scoped, custId: number, category: string, limit: number): Promise<AccountItem[]> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('category', sql.NVarChar(200), category)
    .input('limit', sql.Int, limit)
    .query<HistorySqlRow>(
      `SELECT TOP (@limit)
           sh.invoice_dt   AS invoiceDate,
           sh.invoice_nbr  AS invoiceNumber,
           sh.bill_qty     AS qty,
           sh.sales_amt    AS sales
         FROM dbo.MainSlsHist sh
         JOIN dbo.MainProdLst pl
           ON pl.product_id = sh.product_id AND pl.entity_id = sh.entity_id
         WHERE sh.entity_id = @entityId AND sh.cust_id = @custId AND pl.product_grp_1 = @category
         ORDER BY sh.invoice_dt DESC, sh.invoice_nbr DESC, sh.sales_amt DESC, sh.bill_qty DESC
         OPTION (RECOMPILE)`,
    );
  return r.recordset.map((row) =>
    buildHistoryRow({
      date: row.invoiceDate,
      invoiceNumber: row.invoiceNumber ?? null,
      qty: rawNum(row.qty),
      sales: rawNum(row.sales),
    }),
  );
}

export async function getCategoryItems(scoped: Scoped, custId: number, category: string, limit: number): Promise<ItemRef[]> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('category', sql.NVarChar(200), category)
    .input('limit', sql.Int, limit)
    .query<{ itemCode: string | null; category: string | null }>(
      `SELECT TOP (@limit) ItemCode AS itemCode, ProductCategory AS category
         FROM dbo.NudgeRevenueItemTable
         WHERE Entity = @entityId AND SystemCustID = @custId AND ProductCategory = @category
         ORDER BY AnnualSales DESC, ItemCode`,
    );
  return r.recordset
    .filter((row) => row.itemCode)
    .map((row) => ({
      code: row.itemCode as string,
      name: row.category ?? category,
      label: `${row.category ?? category} (${row.itemCode})`,
    }));
}

export async function getRecentInvoices(scoped: Scoped, custId: number, limit: number): Promise<InvoiceRef[]> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('limit', sql.Int, limit)
    .query<{ invoiceNumber: string | null; invoiceDate: Date | string | null }>(
      `SELECT TOP (@limit)
           invoice_nbr        AS invoiceNumber,
           MAX(invoice_dt)    AS invoiceDate
         FROM dbo.MainSlsHist
         WHERE entity_id = @entityId AND cust_id = @custId
         GROUP BY invoice_nbr
         ORDER BY MAX(invoice_dt) DESC, invoice_nbr DESC`,
    );
  return r.recordset
    .filter((row) => row.invoiceNumber)
    .map((row) => ({
      invoiceNumber: row.invoiceNumber as string,
      date: formatDate(row.invoiceDate),
    }));
}

interface HistorySqlRow {
  invoiceDate: Date | string | null;
  invoiceNumber: string | null;
  qty: SqlNum;
  sales: SqlNum;
}

interface ItemTotalSqlRow {
  productCategory: string | null;
  itemCode: string | null;
  itemDescription: string | null;
  annualSales: SqlNum;
  annualQty: SqlNum;
  annualInvoices: SqlNum;
  annualGpRate: SqlNum;
  codes: SqlNum;
  totalSales: SqlNum;
  totalUnits: SqlNum;
}

interface InvoiceLineSqlRow {
  itemCode: string | null;
  category: string | null;
  qty: SqlNum;
  sales: SqlNum;
}
