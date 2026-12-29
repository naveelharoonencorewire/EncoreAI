import sql from 'mssql';
import type { MetricFact } from '@nudge/shared';
import { formatDate } from '../history-facts';
import { buildReturnsFacts } from '../returns-facts';
import type { ReturnsDetail } from '../returns-facts';
import { rawNum } from './sql-values';
import type { Scoped, SqlNum } from './sql-values';

export async function getReturns(scoped: Scoped, custId: number, days?: number | null): Promise<MetricFact[]> {
  if (days) {
    const w = await (
      await scoped()
    )
      .input('custId', sql.Int, custId)
      .input('days', sql.Int, days)
      .query<{ numReturns: SqlNum; valueReturns: SqlNum; recordedOverall: SqlNum }>(
        `SELECT COUNT(*) AS numReturns, -SUM(sales_amt) AS valueReturns,
             (SELECT TOP 1 NumRtns FROM dbo.WebOpsRtn WHERE entity_id = @entityId AND cust_id = @custId) AS recordedOverall
           FROM dbo.WebCustRtn
           WHERE entity_id = @entityId AND cust_id = @custId
             AND invoice_dt > DATEADD(DAY, -@days, (SELECT MaxDate FROM dbo.SrcMaxDate WHERE entity_id = @entityId))`,
      );
    const row = w.recordset[0];
    return buildReturnsFacts({
      numReturns: rawNum(row?.numReturns) ?? 0,
      valueReturns: rawNum(row?.valueReturns) ?? 0,
      recordedOverall: rawNum(row?.recordedOverall),
    });
  }
  const r = await (await scoped()).input('custId', sql.Int, custId).query<{ numReturns: SqlNum; valueReturns: SqlNum }>(
    `SELECT TOP 1 NumRtns AS numReturns, ValueRtns AS valueReturns
       FROM dbo.WebOpsRtn WHERE entity_id = @entityId AND cust_id = @custId`,
  );
  const row = r.recordset[0];
  if (!row) return [];
  return buildReturnsFacts({ numReturns: rawNum(row.numReturns), valueReturns: rawNum(row.valueReturns) });
}

export async function getReturnsDetail(scoped: Scoped, custId: number, days?: number | null): Promise<ReturnsDetail> {
  const req = (await scoped()).input('custId', sql.Int, custId);
  const window = days ? 'AND r.invoice_dt > DATEADD(DAY, -@days, (SELECT MaxDate FROM dbo.SrcMaxDate WHERE entity_id = @entityId))' : '';
  if (days) req.input('days', sql.Int, days);
  const r = await req.query<{
    productId: number;
    name: string | null;
    groupName: string | null;
    cnt: SqlNum;
    val: SqlNum;
    last: Date | null;
  }>(
    `SELECT r.product_id AS productId,
              MAX(p.product_nm) AS name,
              MAX(r.product_grp_1) AS groupName,
              COUNT(*) AS cnt,
              -SUM(r.sales_amt) AS val,
              MAX(r.invoice_dt) AS last
       FROM dbo.WebCustRtn AS r
       LEFT JOIN dbo.MainProdLst AS p ON p.product_id = r.product_id AND p.entity_id = r.entity_id
       WHERE r.entity_id = @entityId AND r.cust_id = @custId ${window}
       GROUP BY r.product_id
       ORDER BY COUNT(*) DESC, -SUM(r.sales_amt) DESC, r.product_id`,
  );
  const rows = r.recordset;
  const lastReturn = rows.reduce<Date | null>((newest, row) => {
    if (!row.last) return newest;
    return !newest || row.last > newest ? row.last : newest;
  }, null);
  return {
    lastReturn: lastReturn ? formatDate(lastReturn) : null,
    products: rows.map((row) => ({
      productId: row.productId,
      name: row.name ?? row.groupName ?? `item ${row.productId}`,
      group: row.groupName,
      count: rawNum(row.cnt) ?? 0,
      value: rawNum(row.val) ?? 0,
    })),
  };
}
