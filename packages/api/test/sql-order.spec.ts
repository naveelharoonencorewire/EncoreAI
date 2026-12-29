import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type sql from 'mssql';
import { describe, expect, it } from 'vitest';
import { getItems, getItemsInPeriod, getSmallestItems } from '../src/data/sql/item-reads';

const DATA = join(__dirname, '..', 'src', 'data');
const FILES = [
  join(DATA, 'sql-data.provider.ts'),
  ...readdirSync(join(DATA, 'sql'))
    .filter((name) => name.endsWith('.ts'))
    .map((name) => join(DATA, 'sql', name)),
];

// each ORDER BY with what follows it on its line, comment lines left out
function orderClauses(): { file: string; clause: string }[] {
  return FILES.flatMap((path) =>
    readFileSync(path, 'utf8')
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('//'))
      .flatMap((line) => [...line.matchAll(/ORDER BY ([^`\n]*)/g)].map((m) => ({ file: path.split(/[\\/]/).pop() ?? path, clause: m[1] }))),
  );
}

// the clause outside any brackets, ending where a bracket opened before it closes, as one in a window or a CTE does
function outsideBrackets(s: string): string {
  let depth = 0;
  let out = '';
  for (const ch of s) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    else if (depth === 0) out += ch;
    if (depth < 0) break;
  }
  return out;
}

describe('the order of every SQL read', () => {
  it('finds the ORDER BY clauses it checks', () => {
    expect(orderClauses().length).toBeGreaterThan(30);
  });

  it('breaks a tie on the first key, so a capped list or a page is the same rows in the same order every time', () => {
    // a key that is unique on its own, being the row id or the column grouped by
    const unique = new Set(['d.product_grp_1', 'o.cust_id', 'n.Id']);
    const single = orderClauses().filter(({ clause }) => !outsideBrackets(clause).includes(',') && !unique.has(clause.trim()));
    expect(single).toEqual([]);
  });

  it('never names one key twice in an item list, which the server refuses outright', async () => {
    const sent: string[] = [];
    const request = { input: () => request, query: async (text: string) => (sent.push(text), { recordset: [] }) };
    const scoped = async () => request as unknown as sql.Request;
    for (const sort of ['sales', 'units', 'orders'] as const) {
      await getItems(scoped, 1, 10, sort);
      await getSmallestItems(scoped, 1, 10, sort);
      for (const direction of ['top', 'smallest'] as const) await getItemsInPeriod(scoped, 1, 180, 10, sort, direction);
    }
    expect(sent).toHaveLength(12);
    for (const text of sent) {
      const keys = (/ORDER BY ([^`]*)$/.exec(text.trim())?.[1] ?? '').split(',').map((k) => k.replace(/\s+(ASC|DESC)\s*$/i, '').trim());
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('orders the reads that once came back in whatever order the server chose', () => {
    const src = FILES.map((path) => readFileSync(path, 'utf8')).join('\n');
    for (const order of [
      'ORDER BY d.product_grp_1',
      'ORDER BY o.cust_id',
      'ORDER BY n.Id',
      'ORDER BY n.SystemCustID, n.ProductCategory, n.Id',
    ])
      expect(src).toContain(order);
  });
});
