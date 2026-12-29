import sql from 'mssql';
import { needsGroup, REGULAR_MONTHS } from '@nudge/shared';
import type { PortfolioGroup, PortfolioView } from '@nudge/shared';
import type { GroupLeaders, OrderCountRow, PortfolioRow, QuietRow, WindowSalesRow } from '../data-provider';
import { AGGREGATED, runPortfolio } from './portfolio-sql';
import { bindIdList, bindIds, ID_BATCH, isoDay, ORDER_KEY, rawNum } from './sql-values';
import type { Scoped, SqlNum } from './sql-values';

// a tie on rank goes the same way whichever batch each row came back in
function tieOrder(a: PortfolioRow, b: PortfolioRow): number {
  const by = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
  return by(a.code ?? '', b.code ?? '') || by(a.name, b.name) || (a.custId ?? 0) - (b.custId ?? 0);
}

export async function getPortfolio(
  scoped: Scoped,
  custIds: number[],
  view: PortfolioView,
  limit: number,
  group?: string,
  skip = 0,
  other?: string,
): Promise<PortfolioRow[]> {
  if (custIds.length === 0) return [];
  if (needsGroup(view) && !group) return [];
  if (
    view === 'orders_up_sales_down' ||
    view === 'one_order' ||
    view === 'group_stopped' ||
    view === 'call_first' ||
    view === 'open_quotes' ||
    view === 'sales_between' ||
    view === 'growth' ||
    view === 'group_opportunity' ||
    view === 'week_plan'
  )
    return [];
  const merged = new Map<string, PortfolioRow>();
  const reach = limit + skip;
  // a total across accounts is read in one request, since capping each batch drops a line's share wherever it misses that batch's cut
  const whole = AGGREGATED.includes(view);
  const step = whole ? custIds.length : ID_BATCH;
  for (let start = 0; start < custIds.length; start += step) {
    const batch = custIds.slice(start, start + step);
    const req = (await scoped())
      .input('limit', sql.Int, reach)
      .input('group', sql.NVarChar(200), group ?? '')
      .input('other', sql.NVarChar(200), other ?? '');
    const ids = whole ? bindIdList(req, 'ids', batch) : bindIds(req, 'p', batch).join(',');
    for (const row of await runPortfolio(req, view, ids, reach)) {
      // kept by id, since names repeat inside a distributor and keying on the name would keep only one of them
      const key = row.custId != null ? `#${row.custId}` : row.code ? `@${row.code}` : row.name;
      const seen = merged.get(key);
      // a type or an item named twice adds up, where an account appears once and does not
      if (seen && AGGREGATED.includes(view)) {
        seen.accounts = (seen.accounts ?? 0) + (row.accounts ?? 0);
        seen.rank += row.rank;
        if (row.currentSales !== null) seen.currentSales = (seen.currentSales ?? 0) + row.currentSales;
        if (row.orders != null) seen.orders = (seen.orders ?? 0) + row.orders;
      } else if (!seen) merged.set(key, row);
    }
  }
  const rows = [...merged.values()];
  rows.sort((a, b) => (view === 'declines' || view === 'smallest' ? a.rank - b.rank : b.rank - a.rank) || tieOrder(a, b));
  return rows.slice(skip, reach);
}

// popular means how many of the rep's accounts buy it, read in one request across the groups so an item's buyers are counted once
export async function getGroupItems(
  scoped: Scoped,
  custIds: number[],
  groups: string[],
  limit: number,
  skip: number,
): Promise<PortfolioRow[]> {
  if (custIds.length === 0 || groups.length === 0) return [];
  const reach = limit + skip;
  const req = (await scoped()).input('limit', sql.Int, reach);
  const ids = bindIdList(req, 'ids', custIds);
  const names = groups.map((g, i) => {
    req.input(`g${i}`, sql.NVarChar(200), g);
    return `@g${i}`;
  });
  const r = await req.query<{ name: string | null; buyers: SqlNum; sales: SqlNum; orders: SqlNum }>(`
      SELECT TOP (@limit)
        MAX(i.ItemDescription) AS name, COUNT(DISTINCT i.SystemCustID) AS buyers,
        SUM(CAST(i.AnnualSales AS float)) AS sales, SUM(CAST(i.AnnualInvoices AS float)) AS orders
      FROM dbo.NudgeRevenueItemTable i
      WHERE i.Entity = @entityId AND i.SystemCustID IN (${ids})
        AND i.ProductCategory IN (${names.join(',')}) AND i.AnnualSales > 0
      GROUP BY i.ItemCode
      ORDER BY COUNT(DISTINCT i.SystemCustID) DESC, SUM(CAST(i.AnnualSales AS float)) DESC, i.ItemCode`);
  return r.recordset.slice(skip, reach).map((row) => {
    const buyers = rawNum(row.buyers) ?? 0;
    return {
      name: (row.name ?? '').trim() || 'Not stated',
      custId: null,
      rank: buyers,
      currentSales: rawNum(row.sales),
      previousSales: null,
      change: null,
      opportunity: null,
      accounts: buyers,
      orders: rawNum(row.orders),
      items: null,
    };
  });
}

// one word can reach dozens of groups, so each account is summed across them in the database and counted once
export async function getGroupLeaders(
  scoped: Scoped,
  custIds: number[],
  groups: string[],
  limit: number,
  skip: number,
): Promise<GroupLeaders> {
  if (custIds.length === 0 || groups.length === 0) return { rows: [], accounts: 0 };
  const rows: PortfolioRow[] = [];
  let accounts = 0;
  const reach = limit + skip;
  // the group names share the request's parameter limit with the ids
  const step = Math.max(1, ID_BATCH - groups.length);
  for (let start = 0; start < custIds.length; start += step) {
    const req = (await scoped()).input('limit', sql.Int, reach);
    const ids = bindIds(req, 'p', custIds.slice(start, start + step));
    const names = groups.map((g, i) => {
      req.input(`g${i}`, sql.NVarChar(200), g);
      return `@g${i}`;
    });
    const r = await req.query<{ name: string | null; custId: number; sales: SqlNum; items: SqlNum; buyers: SqlNum }>(`
        SELECT TOP (@limit)
          MAX(COALESCE(NULLIF(LTRIM(RTRIM(c.cust_nm)), N''), d.customer_name)) AS name, d.cust_id AS custId,
          SUM(CAST(d.PGAnnualSales AS float)) AS sales, SUM(CAST(d.Items AS float)) AS items,
          COUNT(*) OVER () AS buyers
        FROM dbo.WebCustDiv d
        LEFT JOIN dbo.MainCustLst c ON c.entity_id = d.entity_id AND c.cust_id = d.cust_id
        WHERE d.entity_id = @entityId AND d.cust_id IN (${ids.join(',')})
          AND d.product_grp_1 IN (${names.join(',')}) AND d.PGAnnualSales > 0
        GROUP BY d.cust_id
        ORDER BY SUM(CAST(d.PGAnnualSales AS float)) DESC, d.cust_id`);
    accounts += rawNum(r.recordset[0]?.buyers) ?? 0;
    for (const row of r.recordset) {
      const sales = rawNum(row.sales) ?? 0;
      rows.push({
        name: (row.name ?? '').trim() || 'Not stated',
        custId: row.custId,
        rank: sales,
        currentSales: sales,
        previousSales: null,
        change: null,
        opportunity: null,
        accounts: null,
        orders: null,
        items: rawNum(row.items),
      });
    }
  }
  rows.sort((x, y) => y.rank - x.rank || tieOrder(x, y));
  const page = rows.slice(skip, reach);
  const before = await groupYearBefore(
    scoped,
    page.map((r) => r.custId).filter((id): id is number => typeof id === 'number'),
    groups,
  );
  return {
    rows: page.map((r) => ({ ...r, previousSales: typeof r.custId === 'number' ? (before.get(r.custId) ?? null) : null })),
    accounts,
  };
}

// the year before is read across every group the word reaches, a group bought then and not now included, so a fall in it is never understated
async function groupYearBefore(scoped: Scoped, custIds: number[], groups: string[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (custIds.length === 0 || groups.length === 0) return out;
  const req = await scoped();
  const ids = bindIds(req, 'b', custIds);
  const names = groups.map((g, i) => {
    req.input(`y${i}`, sql.NVarChar(200), g);
    return `@y${i}`;
  });
  const r = await req.query<{ custId: number; before: SqlNum }>(`
      SELECT t.cust_id AS custId, SUM(CAST(t.PreviousYear AS float)) AS before
      FROM dbo.WebTndProd t
      WHERE t.entity_id = @entityId AND t.cust_id IN (${ids.join(',')}) AND t.product_grp_1 IN (${names.join(',')})
      GROUP BY t.cust_id`);
  for (const row of r.recordset) {
    const v = rawNum(row.before);
    if (v !== null) out.set(row.custId, v);
  }
  return out;
}

export async function getGroupStops(scoped: Scoped, custIds: number[], limit: number, skip: number): Promise<PortfolioRow[]> {
  if (custIds.length === 0) return [];
  const candidates: Array<{ custId: number; group: string; before: number }> = [];
  for (let start = 0; start < custIds.length; start += ID_BATCH) {
    const req = await scoped();
    const ids = bindIds(req, 'p', custIds.slice(start, start + ID_BATCH));
    const r = await req.query<{ custId: number; grp: string | null; before: unknown }>(`
        SELECT TOP (${STOP_CHECK_MAX}) t.cust_id AS custId, t.product_grp_1 AS grp, t.PreviousYear AS before
        FROM dbo.WebTndProd t
        WHERE t.entity_id = @entityId AND t.cust_id IN (${ids.join(',')}) AND t.PreviousYear > 0 AND ISNULL(t.CurrentYear, 0) <= 0
        ORDER BY CAST(t.PreviousYear AS float) DESC, t.cust_id, t.product_grp_1`);
    for (const row of r.recordset) {
      const before = rawNum(row.before);
      const group = String(row.grp ?? '').trim();
      if (before !== null && group) candidates.push({ custId: row.custId, group, before });
    }
  }
  candidates.sort((a, b) => b.before - a.before);
  const kept: Array<{ custId: number; group: string; before: number; lastBought: string | null }> = [];
  const seen = new Set<number>();
  const want = skip + limit;
  for (let at = 0; at < Math.min(candidates.length, STOP_CHECK_MAX) && kept.length < want; at += STOP_CHECK_BATCH) {
    const slice = candidates.slice(at, at + STOP_CHECK_BATCH).filter((c) => !seen.has(c.custId));
    if (slice.length === 0) continue;
    const req = await scoped();
    const ids = bindIds(req, 'c', [...new Set(slice.map((c) => c.custId))]);
    const r = await req.query<{ custId: number; grp: string | null; months: unknown; lastBought: Date | null }>(`
        DECLARE @cut datetime = (SELECT TOP 1 MaxDate FROM dbo.SrcMaxDate WHERE entity_id = @entityId);
        SELECT h.cust_id AS custId, p.product_grp_1 AS grp,
               COUNT(DISTINCT CASE WHEN h.sales_amt > 0 THEN DATEDIFF(month, h.invoice_dt, @cut) END) AS months,
               MAX(CASE WHEN h.sales_amt > 0 THEN h.invoice_dt END) AS lastBought
        FROM dbo.MainSlsHist h
        JOIN dbo.MainProdLst p ON p.product_id = h.product_id AND p.entity_id = h.entity_id
        WHERE h.entity_id = @entityId AND h.cust_id IN (${ids.join(',')})
          AND h.invoice_dt > DATEADD(month, -24, @cut) AND h.invoice_dt <= DATEADD(month, -12, @cut)
        GROUP BY h.cust_id, p.product_grp_1`);
    const regular = new Map(r.recordset.map((row) => [`${row.custId}|${String(row.grp ?? '').trim()}`, row]));
    for (const c of slice) {
      if (seen.has(c.custId) || kept.length >= want) continue;
      const row = regular.get(`${c.custId}|${c.group}`);
      if (!row || (rawNum(row.months) ?? 0) < REGULAR_MONTHS) continue;
      seen.add(c.custId);
      kept.push({ ...c, lastBought: row.lastBought ? new Date(row.lastBought).toISOString().slice(0, 10) : null });
    }
  }
  const page = kept.slice(skip, want);
  if (page.length === 0) return [];
  const req = await scoped();
  const ids = bindIds(
    req,
    'n',
    page.map((k) => k.custId),
  );
  const names = await req.query<{ custId: number; name: string | null }>(
    `SELECT cust_id AS custId, cust_nm AS name FROM dbo.MainCustLst WHERE entity_id = @entityId AND cust_id IN (${ids.join(',')})`,
  );
  const nameOf = new Map(names.recordset.map((n) => [n.custId, String(n.name ?? '').trim()]));
  return page.map((k) => ({
    name: nameOf.get(k.custId) || 'Not stated',
    custId: k.custId,
    rank: k.before,
    currentSales: 0,
    previousSales: k.before,
    change: null,
    opportunity: null,
    accounts: null,
    lastBought: k.lastBought,
    group: k.group,
  }));
}

export async function listPortfolioGroups(scoped: Scoped, custIds: number[]): Promise<PortfolioGroup[]> {
  if (custIds.length === 0) return [];
  const merged = new Map<string, number>();
  for (let start = 0; start < custIds.length; start += ID_BATCH) {
    const batch = custIds.slice(start, start + ID_BATCH);
    const req = await scoped();
    const ids = bindIds(req, 'p', batch);
    // the category table's sales column is two years and would count an account that stopped
    const r = await req.query<{ name: string | null; accounts: number }>(`
        SELECT d.product_grp_1 AS name, COUNT(DISTINCT d.cust_id) AS accounts
        FROM dbo.WebCustDiv d
        WHERE d.entity_id = @entityId AND d.cust_id IN (${ids.join(',')}) AND d.PGAnnualSales > 0
        GROUP BY d.product_grp_1
        ORDER BY d.product_grp_1`);
    for (const row of r.recordset) {
      const name = (row.name ?? '').trim();
      if (name) merged.set(name, (merged.get(name) ?? 0) + (rawNum(row.accounts) ?? 0));
    }
  }
  return [...merged.entries()].map(([name, accounts]) => ({ name, accounts }));
}

export async function listEntityGroups(scoped: Scoped): Promise<PortfolioGroup[]> {
  const r = await (
    await scoped()
  ).query<{ name: string | null; accounts: number }>(`
      SELECT p.ProductCategory AS name, COUNT(DISTINCT p.SystemCustID) AS accounts
      FROM dbo.NudgeRevenueProductCategoryTable p
      WHERE p.Entity = @entityId AND p.LastYearSales > 0
      GROUP BY p.ProductCategory`);
  return r.recordset
    .map((row) => ({ name: (row.name ?? '').trim(), accounts: rawNum(row.accounts) ?? 0 }))
    .filter((g) => g.name.length > 0);
}

export async function getOrderCounts(scoped: Scoped): Promise<OrderCountRow[]> {
  const r = await (
    await scoped()
  ).query<Record<string, unknown>>(
    `WITH a AS (SELECT TOP 1 MaxDate AS m FROM dbo.SrcMaxDate WHERE entity_id = @entityId),
            o AS (
              SELECT h.cust_id, MAX(h.invoice_dt) AS d, SUM(h.sales_amt) AS value,
                     MAX(CASE WHEN h.invoice_dt > DATEADD(day, -365, a.m) THEN 1 ELSE 0 END) AS isNow
                FROM dbo.MainSlsHist h CROSS JOIN a
               WHERE h.entity_id = @entityId AND h.invoice_dt > DATEADD(day, -730, a.m)
               GROUP BY h.cust_id, h.invoice_nbr, CAST(h.invoice_dt AS date)
            )
       SELECT o.cust_id AS custId, c.cust_nm AS name,
              SUM(o.isNow) AS ordersNow, SUM(1 - o.isNow) AS ordersBefore, COUNT(*) AS orders24,
              SUM(CASE WHEN o.isNow = 1 THEN o.value ELSE 0 END) AS salesNow,
              SUM(CASE WHEN o.isNow = 0 THEN o.value ELSE 0 END) AS salesBefore,
              MAX(o.d) AS lastDay, MAX(o.value) AS largestOrder
         FROM o JOIN dbo.MainCustLst c ON c.cust_id = o.cust_id AND c.entity_id = @entityId
        GROUP BY o.cust_id, c.cust_nm
        ORDER BY o.cust_id`,
  );
  return r.recordset.map((row) => ({
    custId: Number(row.custId),
    name: String(row.name ?? '').trim(),
    ordersNow: rawNum(row.ordersNow) ?? 0,
    ordersBefore: rawNum(row.ordersBefore) ?? 0,
    orders24: rawNum(row.orders24) ?? 0,
    salesNow: rawNum(row.salesNow) ?? 0,
    salesBefore: rawNum(row.salesBefore) ?? 0,
    lastDay: isoDay(row.lastDay),
    largestOrder: rawNum(row.largestOrder),
  }));
}

export async function getSalesBetween(scoped: Scoped, from: string, to: string): Promise<WindowSalesRow[]> {
  const r = await (
    await scoped()
  )
    .input('from', sql.Date, from)
    .input('to', sql.Date, to)
    .query<Record<string, unknown>>(
      `WITH w AS (
           SELECT h.cust_id, SUM(h.sales_amt) AS sales, COUNT(DISTINCT ${ORDER_KEY}) AS orders, MAX(h.invoice_dt) AS lastDay
             FROM dbo.MainSlsHist h
            WHERE h.entity_id = @entityId AND h.invoice_dt >= @from AND h.invoice_dt < DATEADD(day, 1, @to)
            GROUP BY h.cust_id
         )
         SELECT w.cust_id AS custId, c.cust_nm AS name, w.sales, w.orders, w.lastDay
           FROM w JOIN dbo.MainCustLst c ON c.cust_id = w.cust_id AND c.entity_id = @entityId`,
    );
  return r.recordset.map((row) => ({
    custId: Number(row.custId),
    name: String(row.name ?? '').trim(),
    sales: rawNum(row.sales) ?? 0,
    orders: rawNum(row.orders) ?? 0,
    lastDay: isoDay(row.lastDay),
  }));
}

// net sales of nothing or less in the span and sales the 365 days before, as their platform counts, since 12 months across a 29 February hold a day more
export async function getQuietBetween(scoped: Scoped, from: string, to: string): Promise<QuietRow[]> {
  const r = await (
    await scoped()
  )
    .input('from', sql.Date, from)
    .input('to', sql.Date, to)
    .query<Record<string, unknown>>(
      `WITH q AS (
           SELECT h.cust_id,
                  SUM(h.sales_amt) AS onRecord,
                  SUM(CASE WHEN h.invoice_dt >= @from THEN h.sales_amt ELSE 0 END) AS inSpan,
                  SUM(CASE WHEN h.invoice_dt >= DATEADD(day, -365, @from) AND h.invoice_dt < @from THEN h.sales_amt ELSE 0 END) AS before,
                  MAX(CASE WHEN h.sales_amt > 0 THEN h.invoice_dt END) AS lastDay
             FROM dbo.MainSlsHist h
            WHERE h.entity_id = @entityId AND h.invoice_dt >= DATEADD(day, -365, @from) AND h.invoice_dt < DATEADD(day, 1, @to)
            GROUP BY h.cust_id
           HAVING SUM(CASE WHEN h.invoice_dt >= @from THEN h.sales_amt ELSE 0 END) <= 0
         )
         SELECT q.cust_id AS custId, c.cust_nm AS name, q.onRecord, q.inSpan, q.before, q.lastDay
           FROM q JOIN dbo.MainCustLst c ON c.cust_id = q.cust_id AND c.entity_id = @entityId`,
    );
  return r.recordset.map((row) => ({
    custId: Number(row.custId),
    name: String(row.name ?? '').trim(),
    onRecord: rawNum(row.onRecord) ?? 0,
    inSpan: rawNum(row.inSpan) ?? 0,
    before: rawNum(row.before) ?? 0,
    lastDay: isoDay(row.lastDay),
  }));
}

const STOP_CHECK_BATCH = 40;

const STOP_CHECK_MAX = 400;
