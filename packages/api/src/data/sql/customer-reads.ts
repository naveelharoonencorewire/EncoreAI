import sql from 'mssql';
import type { CustomerRecord, CustomerSearchPage } from '../data-provider';
import { customerSearchTerms } from '../customer-search';
import { bindIds, bindIdList, ID_BATCH } from './sql-values';
import type { Scoped } from './sql-values';

interface CustomerRow {
  cust_id: number;
  cust_nm: string | null;
  cust_grp_1: string | null;
  entity_cust_id: string | null;
}

function customer(row: CustomerRow): CustomerRecord {
  return {
    custId: row.cust_id,
    name: row.cust_nm ?? '',
    customerType: row.cust_grp_1,
    accountNumber: row.entity_cust_id === null ? null : String(row.entity_cust_id).trim() || null,
    aliases: aliasesFor(row.cust_nm),
  };
}

function literalLike(value: string): string {
  return [...value].map((c) => ('~%_[]'.includes(c) ? `~${c}` : c)).join('');
}

export async function searchCustomers(
  scoped: Scoped,
  custIds: number[],
  query: string,
  offset: number,
  limit: number,
): Promise<CustomerSearchPage> {
  if (custIds.length === 0) return { customers: [], hasMore: false };
  const req = await scoped();
  // one bound JSON list holds a large territory without batches or the parameter limit
  const ids = bindIdList(req, 'ids', custIds);
  req.input('offset', sql.Int, offset).input('take', sql.Int, limit + 1);
  const name = "COALESCE(c.cust_nm, N'') COLLATE Latin1_General_100_CI_AI";
  const number = "COALESCE(c.entity_cust_id, N'') COLLATE Latin1_General_100_CI_AI";
  const where = customerSearchTerms(query)
    .map((term, i) => {
      req.input(`term${i}`, sql.NVarChar(250), `%${literalLike(term)}%`);
      return `AND (${name} LIKE @term${i} ESCAPE N'~' OR ${number} LIKE @term${i} ESCAPE N'~')`;
    })
    .join('\n');
  let rank = '';
  if (query) {
    req.input('exact', sql.NVarChar(120), query).input('prefix', sql.NVarChar(250), `${literalLike(query)}%`);
    rank = `CASE WHEN ${number} = @exact THEN 0 WHEN ${name} = @exact THEN 1
                 WHEN ${number} LIKE @prefix ESCAPE N'~' THEN 2
                 WHEN ${name} LIKE @prefix ESCAPE N'~' THEN 3 ELSE 4 END,`;
  }
  const rows = await req.query<CustomerRow>(
    `SELECT c.cust_id, c.cust_nm, c.cust_grp_1, c.entity_cust_id
       FROM dbo.MainCustLst c
      WHERE c.entity_id = @entityId AND c.cust_id IN (${ids})
      ${where}
      ORDER BY ${rank} ${name}, ${number}, c.cust_id
      OFFSET @offset ROWS FETCH NEXT @take ROWS ONLY`,
  );
  return { customers: rows.recordset.slice(0, limit).map(customer), hasMore: rows.recordset.length > limit };
}

export async function listCustomers(scoped: Scoped, custIds: number[]): Promise<CustomerRecord[]> {
  if (custIds.length === 0) return [];
  const out: CustomerRecord[] = [];
  for (let start = 0; start < custIds.length; start += ID_BATCH) {
    const batch = custIds.slice(start, start + ID_BATCH);
    const req = await scoped();
    const params = bindIds(req, 'c', batch);
    const r = await req.query<CustomerRow>(
      `SELECT cust_id, cust_nm, cust_grp_1, entity_cust_id
         FROM dbo.MainCustLst
         WHERE entity_id = @entityId AND cust_id IN (${params.join(',')})`,
    );
    out.push(...r.recordset.map(customer));
  }
  return out;
}

// nameless ones exist, where a throw would take down every question a rep with a wide book asks
export function aliasesFor(name: string | null): string[] {
  const full = (name ?? '').trim();
  // a slash joins two names, as EMCOR/NEW ENGLAND, where the first is what a rep calls it, though A/C SUPPLY is one word
  const word = full.split(/\s+/)[0];
  const part = word.split('/')[0];
  const first = part.length >= 3 ? part : word;
  return first && first.toLowerCase() !== full.toLowerCase() ? [first] : [];
}
