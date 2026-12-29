import { bindIds, UNLISTED_GROUP } from './sql-values';
import type { Scoped } from './sql-values';

export async function nameProducts(scoped: Scoped, ids: number[]): Promise<(id: number) => { code: string; group: string | null }> {
  const wanted = [...new Set(ids.filter((n) => Number.isFinite(n)))];
  const names = new Map<number, { code: string; group: string | null }>();
  const read = async (table: 'MainProdLst' | 'WebCustbySku', of: number[]): Promise<void> => {
    if (of.length === 0) return;
    const req = await scoped();
    const params = bindIds(req, 'p', of);
    const p = await req.query<Record<string, unknown>>(
      `SELECT product_id AS id, MAX(entity_product_id) AS code, MAX(product_grp_1) AS grp FROM dbo.${table}
          WHERE entity_id = @entityId AND product_id IN (${params.join(', ')}) AND entity_product_id IS NOT NULL
          GROUP BY product_id`,
    );
    for (const row of p.recordset)
      names.set(Number(row.id), { code: String(row.code ?? '').trim(), group: row.grp ? String(row.grp).trim() : null });
  };
  await read('MainProdLst', wanted);
  await read(
    'WebCustbySku',
    wanted.filter((id) => !names.has(id)),
  );
  return (id) => names.get(id) ?? { code: `#${id}`, group: UNLISTED_GROUP };
}
