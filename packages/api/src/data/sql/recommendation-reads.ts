import sql from 'mssql';
import type { ManufacturerItemRow, PeerGroupItemRow } from '../data-provider';
import { bindIds, ID_BATCH, rawNum } from './sql-values';
import type { Scoped } from './sql-values';

export async function getPeerGroupItems(scoped: Scoped, custId: number, group: string, limit: number): Promise<PeerGroupItemRow[]> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('group', sql.NVarChar(200), group)
    .input('limit', sql.Int, limit)
    .query<Record<string, unknown>>(
      `WITH cohort AS (
           SELECT cust_grp_1 FROM dbo.MainCustLst WHERE entity_id = @entityId AND cust_id = @custId
         ), peers AS (
           SELECT i.ItemCode AS code, MAX(i.ItemDescription) AS description,
                  COUNT(DISTINCT i.SystemCustID) AS accounts, SUM(CAST(i.AnnualSales AS float)) AS sales
             FROM dbo.NudgeRevenueItemTable i
             JOIN dbo.MainCustLst c ON c.cust_id = i.SystemCustID AND c.entity_id = i.Entity
            WHERE i.Entity = @entityId AND i.ProductCategory = @group AND i.AnnualSales > 0 AND i.SystemCustID <> @custId
              AND c.cust_grp_1 = (SELECT cust_grp_1 FROM cohort)
            GROUP BY i.ItemCode
         )
         SELECT TOP (@limit) p.code, p.description, p.accounts,
                CASE WHEN EXISTS (
                  SELECT 1 FROM dbo.NudgeRevenueItemTable m
                   WHERE m.Entity = @entityId AND m.SystemCustID = @custId AND m.ItemCode = p.code AND m.AnnualSales > 0
                ) THEN 1 ELSE 0 END AS theyBuy
           FROM peers p
          ORDER BY p.accounts DESC, p.sales DESC, p.code
         OPTION (RECOMPILE)`,
    );
  return r.recordset
    .map((row) => ({
      code: String(row.code ?? '').trim(),
      description: String(row.description ?? '').trim() || null,
      accounts: rawNum(row.accounts) ?? 0,
      theyBuy: Number(row.theyBuy) === 1,
    }))
    .filter((row) => row.code);
}

export async function getGroupItemCodes(scoped: Scoped, custIds: number[] | null, group: string): Promise<ManufacturerItemRow[]> {
  const merged = new Map<string, { sales: number; accounts: number }>();
  const batches: (number[] | null)[] = custIds === null ? [null] : [];
  if (custIds !== null) for (let start = 0; start < custIds.length; start += ID_BATCH) batches.push(custIds.slice(start, start + ID_BATCH));
  for (const batch of batches) {
    const req = (await scoped()).input('group', sql.NVarChar(200), group);
    const ids = bindIds(req, 'p', batch ?? []);
    const scopeLine = batch === null ? '' : `AND i.SystemCustID IN (${ids.join(',')})`;
    // no TOP here, since a cap taken per batch before the codes are summed into makers would drop a maker spread thin across many codes
    const r = await req.query<{ code: string | null; sales: number | null; accounts: number | null }>(`
        SELECT
          i.ItemCode                        AS code,
          SUM(CAST(i.AnnualSales AS float)) AS sales,
          COUNT(DISTINCT i.SystemCustID)    AS accounts
        FROM dbo.NudgeRevenueItemTable i
        WHERE i.Entity = @entityId AND i.ProductCategory = @group AND i.AnnualSales > 0 ${scopeLine}
        GROUP BY i.ItemCode
        ORDER BY SUM(CAST(i.AnnualSales AS float)) DESC, i.ItemCode`);
    for (const row of r.recordset) {
      const code = (row.code ?? '').trim();
      if (!code) continue;
      const seen = merged.get(code) ?? { sales: 0, accounts: 0 };
      seen.sales += rawNum(row.sales) ?? 0;
      seen.accounts += rawNum(row.accounts) ?? 0;
      merged.set(code, seen);
    }
  }
  return [...merged.entries()]
    .map(([code, v]) => ({ code, sales: v.sales, accounts: v.accounts }))
    .sort((a, b) => (b.sales ?? 0) - (a.sales ?? 0) || a.code.localeCompare(b.code));
}

export async function getAccountItemCodes(scoped: Scoped, custId: number): Promise<ManufacturerItemRow[]> {
  const r = await (await scoped()).input('custId', sql.Int, custId).query<{ code: string | null; sales: number | null }>(
    `SELECT i.ItemCode AS code, SUM(CAST(i.AnnualSales AS float)) AS sales
           FROM dbo.NudgeRevenueItemTable i
          WHERE i.Entity = @entityId AND i.SystemCustID = @custId AND i.AnnualSales > 0
          GROUP BY i.ItemCode
          ORDER BY SUM(CAST(i.AnnualSales AS float)) DESC, i.ItemCode`,
  );
  return r.recordset
    .map((row) => ({ code: (row.code ?? '').trim(), sales: rawNum(row.sales), accounts: 1 }))
    .filter((row) => row.code.length > 0);
}
