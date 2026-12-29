import sql from 'mssql';
import { LADDER_WINDOWS } from '@nudge/shared';
import type {
  BookMonth,
  BookTrend,
  BookTrendLine,
  LadderSplit,
  LadderWindow,
  PeriodLadder,
  PeriodLadderRow,
  QuarterSales,
} from '@nudge/shared';
import type { AccountDaysRow, MonthlyGroupRow, MonthlyRow, PeriodOrdersRow } from '../data-provider';
import { nameProducts } from './product-names';
import { ORDER_KEY, rawNum, UNLISTED_GROUP } from './sql-values';
import type { Scoped } from './sql-values';

// the last full month's end goes into a variable, since a date joined in as a row is unknown when the plan is made and a big book reads several times slower
const LAST_DAY = `DECLARE @m datetime = (SELECT TOP 1 MaxDate FROM dbo.SrcMaxDate WHERE entity_id = @entityId);
       DECLARE @d date = CASE WHEN @m = EOMONTH(@m) THEN EOMONTH(@m) ELSE EOMONTH(@m, -1) END;`;

export async function getQuarterlySales(scoped: Scoped, custId: number): Promise<QuarterSales[]> {
  const r = await (await scoped()).input('custId', sql.Int, custId).query<Record<string, unknown>>(
    `WITH a AS (SELECT TOP 1 MaxDate AS m FROM dbo.SrcMaxDate WHERE entity_id = @entityId),
              e AS (SELECT CASE WHEN a.m = EOMONTH(a.m) THEN EOMONTH(a.m) ELSE EOMONTH(a.m, -1) END AS d FROM a),
              q AS (SELECT CASE WHEN MONTH(d) % 3 = 0 THEN d ELSE EOMONTH(d, -(MONTH(d) % 3)) END AS qEnd FROM e)
         SELECT DATEDIFF(quarter, h.invoice_dt, q.qEnd) AS bucket, CONVERT(char(10), q.qEnd, 120) AS qEnd, SUM(h.sales_amt) AS sales
           FROM dbo.MainSlsHist h CROSS JOIN q
          WHERE h.entity_id = @entityId AND h.cust_id = @custId
            AND h.invoice_dt >= DATEADD(day, 1, EOMONTH(q.qEnd, -24)) AND h.invoice_dt < DATEADD(day, 1, q.qEnd)
          GROUP BY DATEDIFF(quarter, h.invoice_dt, q.qEnd), q.qEnd`,
  );
  const last = String(r.recordset[0]?.qEnd ?? '').trim();
  if (!last) return [];
  return [7, 6, 5, 4, 3, 2, 1, 0].map((back) => {
    const [y, m] = last.split('-').map(Number);
    const end = new Date(Date.UTC(y, m - back * 3, 0)).toISOString().slice(0, 10);
    const hit = r.recordset.find((row) => Number(row.bucket) === back);
    return { end, sales: hit ? (rawNum(hit.sales) ?? 0) : 0 };
  });
}

// a whole book is millions of lines, so they are summed by product before the product list is joined, and the month is read in the same pass
export async function getBookTrend(scoped: Scoped, custIds: number[]): Promise<BookTrend> {
  const ids = custIds.filter((n) => Number.isInteger(n));
  const year = (async () =>
    (await scoped()).query<Record<string, unknown>>(
      `${LAST_DAY}
       DECLARE @cur date = DATEADD(day, -364, @d), @prev date = DATEADD(day, -729, @d);
       WITH s AS (
              SELECT h.product_id, MAX(h.entity_id) AS entity_id,
                     SUM(CASE WHEN h.invoice_dt >= @cur THEN h.sales_amt ELSE 0 END) AS cur,
                     SUM(CASE WHEN h.invoice_dt < @cur THEN h.sales_amt ELSE 0 END) AS prev
                FROM dbo.MainSlsHist h
               WHERE h.entity_id = @entityId AND h.cust_id IN (${ids.length > 0 ? ids.join(',') : 'NULL'})
                 AND h.invoice_dt >= @prev AND h.invoice_dt < DATEADD(day, 1, @d)
               GROUP BY h.product_id),
            g AS (
              SELECT CASE WHEN GROUPING(p.product_grp_1) = 1 THEN 'total' WHEN GROUPING(p.entity_product_id) = 1 THEN 'group' ELSE 'item' END AS lvl,
                     p.product_grp_1 AS grp, p.entity_product_id AS code, MAX(s.entity_id) AS entity_id,
                     SUM(s.cur) AS cur, SUM(s.prev) AS prev
                FROM s
                LEFT JOIN dbo.MainProdLst p ON p.product_id = s.product_id AND p.entity_id = s.entity_id
               GROUP BY GROUPING SETS ((), (p.product_grp_1), (p.product_grp_1, p.entity_product_id)))
       SELECT t.lvl, t.grp, t.code, t.cur, t.prev, CONVERT(char(10), @d, 120) AS onDay
         FROM (SELECT g.*, ROW_NUMBER() OVER (PARTITION BY g.lvl ORDER BY ABS(g.cur - g.prev) DESC, g.grp, g.code) AS rn FROM g) t
        WHERE t.entity_id = @entityId AND (t.lvl = 'total' OR (t.rn <= 6 AND (t.lvl = 'group' OR t.code IS NOT NULL)))
        ORDER BY t.lvl, t.rn`,
    ))();
  const [r, month] = await Promise.all([year, getBookMonth(scoped, ids)]);
  const rows = r.recordset;
  const total = rows.find((row) => row.lvl === 'total') ?? {};
  const line = (row: Record<string, unknown>, item: boolean): BookTrendLine => ({
    name: item ? String(row.code ?? '') : String(row.grp ?? UNLISTED_GROUP),
    group: item ? (row.grp == null ? null : String(row.grp)) : null,
    current: rawNum(row.cur) ?? 0,
    previous: rawNum(row.prev) ?? 0,
  });
  return {
    on: total.onDay ? String(total.onDay).trim() : rows[0]?.onDay ? String(rows[0].onDay).trim() : null,
    current: rawNum(total.cur) ?? 0,
    previous: rawNum(total.prev) ?? 0,
    groups: rows.filter((row) => row.lvl === 'group').map((row) => line(row, false)),
    items: rows.filter((row) => row.lvl === 'item').map((row) => line(row, true)),
    month,
  };
}

// bucket 0 is the last complete month, 1 the month before and 12 the same month a year earlier
async function getBookMonth(scoped: Scoped, ids: number[]): Promise<BookMonth | null> {
  const r = await (
    await scoped()
  ).query<Record<string, unknown>>(
    `${LAST_DAY}
       WITH b AS (
              SELECT h.sales_amt, ${ORDER_KEY} AS orderKey,
                     CASE WHEN h.invoice_dt >= DATEADD(day, 1, EOMONTH(@d, -1)) THEN 0
                          WHEN h.invoice_dt >= DATEADD(day, 1, EOMONTH(@d, -2)) THEN 1 ELSE 12 END AS bucket
                FROM dbo.MainSlsHist h
               WHERE h.entity_id = @entityId AND h.cust_id IN (${ids.length > 0 ? ids.join(',') : 'NULL'})
                 AND ((h.invoice_dt >= DATEADD(day, 1, EOMONTH(@d, -2)) AND h.invoice_dt < DATEADD(day, 1, @d))
                   OR (h.invoice_dt >= DATEADD(day, 1, EOMONTH(@d, -13)) AND h.invoice_dt < DATEADD(day, 1, EOMONTH(@d, -12)))))
       SELECT b.bucket, SUM(b.sales_amt) AS sales, COUNT(DISTINCT b.orderKey) AS orders, CONVERT(char(10), @d, 120) AS onDay
         FROM b
        GROUP BY b.bucket`,
  );
  const end = String(r.recordset[0]?.onDay ?? '').trim();
  if (!end) return null;
  const at = (bucket: number) => {
    const hit = r.recordset.find((row) => Number(row.bucket) === bucket);
    return { sales: hit ? (rawNum(hit.sales) ?? 0) : 0, orders: hit ? (rawNum(hit.orders) ?? 0) : 0 };
  };
  return { end, now: at(0), before: at(1), lastYear: at(12) };
}

export async function getPeriodLadder(scoped: Scoped, custIds: number[], itemCodes: string[] | null): Promise<PeriodLadder> {
  const ids = custIds.filter((n) => Number.isInteger(n));
  const req = await scoped();
  const codes = (itemCodes ?? []).slice(0, 20);
  codes.forEach((c, i) => req.input(`c${i}`, sql.NVarChar(255), c));
  const byItem = codes.length > 0;
  const items = `JOIN dbo.MainProdLst pl ON pl.product_id = h.product_id AND pl.entity_id = h.entity_id AND pl.entity_product_id IN (${codes.map((_, i) => `@c${i}`).join(', ')})`;
  const text = `${ladderOrders(ids, byItem ? 'pl.entity_product_id' : null, byItem ? items : '')}
       SELECT CONVERT(char(10), @d, 120) AS onDay${byItem ? ', o.k AS itemCode' : ''},
              ${LADDER_SUMS}
         FROM o
        ${byItem ? 'GROUP BY o.k' : 'HAVING @d IS NOT NULL'}`;
  const r = await req.query<Record<string, unknown>>(text);
  const on = r.recordset[0] ? String(r.recordset[0].onDay ?? '').trim() || null : null;
  const rows = r.recordset.map((row) => ({
    itemCode: byItem ? String(row.itemCode ?? '') : null,
    figures: ladderFigures(row),
  }));
  return { on, rows };
}

export async function getPeriodLadderBy(
  scoped: Scoped,
  custIds: number[],
  by: LadderSplit,
  rankBy: LadderWindow,
  limit: number,
): Promise<PeriodLadder> {
  const ids = custIds.filter((n) => Number.isInteger(n));
  const req = await scoped();
  req.input('n', sql.Int, limit);
  const split = by === 'group' ? 'p.product_grp_1' : 'h.product_id';
  const rank = LADDER_WINDOWS.includes(rankBy) ? rankBy : 'two_years';
  const products = (on: string) =>
    by === 'group' ? `LEFT JOIN dbo.MainProdLst p ON p.product_id = ${on}.product_id AND p.entity_id = @entityId` : '';
  const key = (on: string) => (by === 'group' ? 'p.product_grp_1' : `${on}.product_id`);
  // the top keys are ranked off sales summed by product first, so orders are only counted on the lines of the few that are shown
  const top = `r AS (
              SELECT h.product_id, SUM(CASE WHEN h.invoice_dt >= @${rank} THEN h.sales_amt ELSE 0 END) AS sales
                FROM dbo.MainSlsHist h
               WHERE h.entity_id = @entityId AND ${LADDER_LINES(ids)}
               GROUP BY h.product_id),
            t AS (
              SELECT TOP (@n) ${key('r')} AS k
                FROM r
                ${products('r')}
               GROUP BY ${key('r')}
               ORDER BY SUM(r.sales) DESC, ${key('r')}),`;
  const text = `${ladderOrders(ids, split, products('h'), top, `AND EXISTS (SELECT ${split} INTERSECT SELECT t.k FROM t)`)}
       SELECT TOP (@n) CONVERT(char(10), @d, 120) AS onDay, o.k,
              ${LADDER_SUMS}
         FROM o
        GROUP BY o.k
        ORDER BY ${rank}_sales DESC, o.k`;
  const r = await req.query<Record<string, unknown>>(text);
  const names =
    by === 'item'
      ? await nameProducts(
          scoped,
          r.recordset.map((row) => Number(row.k)),
        )
      : null;
  const on = r.recordset[0] ? String(r.recordset[0].onDay ?? '').trim() || null : null;
  const rows = r.recordset.map((row) => {
    const item = names ? names(Number(row.k)) : null;
    return {
      itemCode: item ? item.code : null,
      name: item ? `${item.group ?? UNLISTED_GROUP} (${item.code})` : String(row.k ?? '').trim() || UNLISTED_GROUP,
      figures: ladderFigures(row),
    };
  });
  return { on, rows };
}

// sales, units and orders for every ladder window over the orders, the same columns in the ladder and in its split
const LADDER_SUMS = LADDER_WINDOWS.map(
  (w) => `SUM(CASE WHEN o.dt >= @${w} THEN o.sales ELSE 0 END) AS ${w}_sales,
              SUM(CASE WHEN o.dt >= @${w} THEN o.units ELSE 0 END) AS ${w}_units,
              COUNT(CASE WHEN o.dt >= @${w} THEN 1 END) AS ${w}_orders`,
).join(',\n');

const LADDER_DAYS = `${LAST_DAY}
       DECLARE @month date = DATEADD(day, 1, EOMONTH(@d, -1)), @quarter date = DATEADD(day, 1, EOMONTH(@d, -3)),
               @six_months date = DATEADD(day, 1, EOMONTH(@d, -6)), @ytd date = DATEFROMPARTS(YEAR(@d), 1, 1),
               @year date = DATEADD(day, -364, @d), @two_years date = DATEADD(day, -729, @d);`;

// one row per order and split, so each window counts orders plainly where six distinct counts of a built key read a big book far slower
function ladderOrders(ids: number[], split: string | null, join: string, before = '', only = ''): string {
  return `${LADDER_DAYS}
       WITH ${before}
            o AS (
              SELECT ${split ? `${split} AS k, ` : ''}MAX(h.invoice_dt) AS dt, SUM(h.sales_amt) AS sales, SUM(h.bill_qty) AS units
                FROM dbo.MainSlsHist h
                ${join}
               WHERE h.entity_id = @entityId AND ${LADDER_LINES(ids)} ${only}
               GROUP BY ${split ? `${split}, ` : ''}${ORDER_KEY})`;
}

const LADDER_LINES = (ids: number[]): string =>
  `h.cust_id IN (${ids.length > 0 ? ids.join(',') : 'NULL'}) AND h.invoice_dt >= @two_years AND h.invoice_dt < DATEADD(day, 1, @d)`;

function ladderFigures(row: Record<string, unknown>): PeriodLadderRow['figures'] {
  return Object.fromEntries(
    LADDER_WINDOWS.map((w) => [
      w,
      { sales: rawNum(row[`${w}_sales`]) ?? 0, units: rawNum(row[`${w}_units`]) ?? 0, orders: rawNum(row[`${w}_orders`]) ?? 0 },
    ]),
  ) as PeriodLadderRow['figures'];
}

// their monthly columns are trailing thirty day windows, so the series is summed off the ledger by calendar month with bucket zero the last complete one
export async function getMonthlySales(scoped: Scoped, custId: number): Promise<MonthlyRow | null> {
  const r = await (await scoped()).input('custId', sql.Int, custId).query<Record<string, unknown>>(
    `${CALENDAR_SERIES}
       SELECT DATEDIFF(month, h.invoice_dt, z.zeroEnd) AS bucket, SUM(h.sales_amt) AS sales, SUM(h.cost_amt) AS costs
         FROM dbo.MainSlsHist h CROSS JOIN z
        WHERE h.entity_id = @entityId AND h.cust_id = @custId
          AND h.invoice_dt >= z.seriesStart AND h.invoice_dt < DATEADD(day, 1, z.zeroEnd)
        GROUP BY DATEDIFF(month, h.invoice_dt, z.zeroEnd)`,
  );
  if (r.recordset.length === 0) return null;
  return { sales: calendarSeries(r.recordset, 'sales'), costs: calendarSeries(r.recordset, 'costs') };
}

export async function getMonthlyByGroup(scoped: Scoped, custId: number): Promise<MonthlyGroupRow[]> {
  const r = await (await scoped()).input('custId', sql.Int, custId).query<Record<string, unknown>>(
    `${CALENDAR_SERIES}
       SELECT p.product_grp_1 AS name, DATEDIFF(month, h.invoice_dt, z.zeroEnd) AS bucket, SUM(h.sales_amt) AS sales, SUM(h.cost_amt) AS costs
         FROM dbo.MainSlsHist h
         LEFT JOIN dbo.MainProdLst p ON p.product_id = h.product_id AND p.entity_id = h.entity_id
         CROSS JOIN z
        WHERE h.entity_id = @entityId AND h.cust_id = @custId
          AND h.invoice_dt >= z.seriesStart AND h.invoice_dt < DATEADD(day, 1, z.zeroEnd)
        GROUP BY p.product_grp_1, DATEDIFF(month, h.invoice_dt, z.zeroEnd)
       OPTION (RECOMPILE)`,
  );
  const byName = new Map<string, Record<string, unknown>[]>();
  for (const row of r.recordset) {
    // a product on their invoices with no row in their product list still sold, so it is kept under its own name and stays in the total
    const name = String(row.name ?? '').trim() || UNLISTED_GROUP;
    byName.set(name, [...(byName.get(name) ?? []), row]);
  }
  return [...byName.entries()].map(([name, rows]) => ({
    name,
    sales: calendarSeries(rows, 'sales'),
    costs: calendarSeries(rows, 'costs'),
  }));
}

export async function getOrdersInPeriod(scoped: Scoped, custId: number, days: number): Promise<PeriodOrdersRow | null> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('days', sql.Int, days)
    .query<Record<string, unknown>>(
      `DECLARE @d datetime = (SELECT MAX(invoice_dt) FROM dbo.MainSlsHist WHERE entity_id = @entityId);
         WITH lines AS (
                SELECT invoice_nbr, invoice_dt, product_id, sales_amt, cost_amt FROM dbo.MainSlsHist
                 WHERE entity_id = @entityId AND cust_id = @custId
                   AND invoice_dt > DATEADD(day, -@days, @d)
              ),
              per_order AS (
                SELECT invoice_nbr,
                       COUNT(DISTINCT product_id) AS items,
                       SUM(sales_amt) AS sales,
                       SUM(cost_amt) AS cost
                  FROM lines GROUP BY invoice_nbr, invoice_dt
              )
         SELECT COUNT(*) AS orders,
                SUM(sales) AS sales,
                SUM(cost) AS cost,
                SUM(CASE WHEN items = 1 THEN 1 ELSE 0 END) AS singleItemOrders,
                SUM(CASE WHEN sales < cost THEN 1 ELSE 0 END) AS lossMakingOrders
           FROM per_order
         OPTION (RECOMPILE)`,
    );
  const row = r.recordset[0];
  if (!row || rawNum(row.orders) === null) return null;
  const orders = rawNum(row.orders);
  const sales = rawNum(row.sales);
  const cost = rawNum(row.cost);
  return {
    orders,
    sales,
    cost,
    grossProfit: sales !== null && cost !== null ? sales - cost : null,
    averageOrderValue: sales !== null && orders ? sales / orders : null,
    singleItemOrders: rawNum(row.singleItemOrders),
    lossMakingOrders: rawNum(row.lossMakingOrders),
  };
}

export async function getAccountSalesBetween(scoped: Scoped, custId: number, from: string, to: string): Promise<AccountDaysRow> {
  const r = await (
    await scoped()
  )
    .input('custId', sql.Int, custId)
    .input('from', sql.Date, from)
    .input('to', sql.Date, to)
    .query<Record<string, unknown>>(
      `SELECT
           (SELECT SUM(h.sales_amt) FROM dbo.MainSlsHist h
             WHERE h.entity_id = @entityId AND h.cust_id = @custId AND h.invoice_dt >= @from AND h.invoice_dt < DATEADD(day, 1, @to)) AS sales,
           (SELECT COUNT(DISTINCT ${ORDER_KEY}) FROM dbo.MainSlsHist h
             WHERE h.entity_id = @entityId AND h.cust_id = @custId AND h.invoice_dt >= @from AND h.invoice_dt < DATEADD(day, 1, @to)) AS orders,
           (SELECT MIN(invoice_dt) FROM dbo.MainSlsHist WHERE entity_id = @entityId) AS heldFrom,
           (SELECT MAX(invoice_dt) FROM dbo.MainSlsHist WHERE entity_id = @entityId) AS heldTo`,
    );
  const row = r.recordset[0] ?? {};
  const day = (v: unknown): string | null => (v instanceof Date ? v.toISOString().slice(0, 10) : v ? String(v).slice(0, 10) : null);
  return { sales: rawNum(row.sales) ?? 0, orders: rawNum(row.orders) ?? 0, heldFrom: day(row.heldFrom), heldTo: day(row.heldTo) };
}

const MONTH_INDEXES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

// bucket zero ends on the last day of the last month their data covers in full, the same rule the month labels are computed by
const CALENDAR_SERIES = `WITH a AS (SELECT TOP 1 MaxDate AS m FROM dbo.SrcMaxDate WHERE entity_id = @entityId),
     z AS (SELECT CASE WHEN a.m = EOMONTH(a.m) THEN EOMONTH(a.m) ELSE EOMONTH(a.m, -1) END AS zeroEnd,
                  DATEADD(day, 1, EOMONTH(a.m, CASE WHEN a.m = EOMONTH(a.m) THEN -12 ELSE -13 END)) AS seriesStart
             FROM a)`;

function calendarSeries(rows: Record<string, unknown>[], col: 'sales' | 'costs'): (number | null)[] {
  return MONTH_INDEXES.map((i) => {
    const hit = rows.find((row) => Number(row.bucket) === i);
    return hit ? (rawNum(hit[col]) ?? 0) : 0;
  });
}
