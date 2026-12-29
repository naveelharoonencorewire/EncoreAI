import sql from 'mssql';

// a request already bound to the entity by the provider's one scoped helper, so a query module is handed requests and never reaches the connection
export type Scoped = () => Promise<sql.Request>;

// SQL Server takes at most 2,100 parameters in one request, and the entity binding needs one of them
export const ID_BATCH = 2000;

// their order is an invoice number on a day, since numbers repeat across days and TotalOrders counts them that way
export const ORDER_KEY = "CONCAT(h.invoice_nbr, '|', CONVERT(char(10), h.invoice_dt, 120))";

export const UNLISTED_GROUP = 'Items not in their product list';

export type SqlNum = number | string | null;

// DECIMAL comes back as a string in some drivers
export function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.round(n) : null;
}

// like num but unrounded, so a 0.115 margin fraction survives to be shown as 11.5%
export function rawNum(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function bindIds(req: sql.Request, prefix: string, ids: readonly number[]): string[] {
  return ids.map((id, i) => {
    req.input(`${prefix}${i}`, sql.Int, id);
    return `@${prefix}${i}`;
  });
}

// the whole list in one parameter, for a read that has to total across every account at once and cannot batch
export function bindIdList(req: sql.Request, name: string, ids: readonly number[]): string {
  req.input(name, sql.NVarChar(sql.MAX), JSON.stringify([...new Set(ids)]));
  return `SELECT CAST(value AS int) FROM OPENJSON(@${name})`;
}

export function isoDay(v: unknown): string | null {
  return v instanceof Date ? v.toISOString().slice(0, 10) : null;
}

export function yesNo(v: unknown): boolean | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().toUpperCase();
  return s === 'Y' ? true : s === 'N' ? false : null;
}
