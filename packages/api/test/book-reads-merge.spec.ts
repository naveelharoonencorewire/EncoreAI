import { describe, expect, it } from 'vitest';
import type sql from 'mssql';
import { getPortfolio } from '../src/data/sql/book-reads';
import { getGroupOpportunities } from '../src/data/sql/book-whisper-reads';
import { ID_BATCH } from '../src/data/sql/sql-values';

// the whole-book reads merge what each request returns, and the merge must neither join two things nor reorder a tie by batch

// SQL Server refuses a request with more than this many parameters
const PARAMETER_LIMIT = 2100;

function fake(answers: Record<string, unknown>[][]): { scoped: () => Promise<sql.Request>; inputs: number[] } {
  const inputs: number[] = [];
  let call = 0;
  const scoped = async (): Promise<sql.Request> => {
    // the real scoped request already carries the entity id
    let count = 1;
    const req = {
      input: () => {
        count += 1;
        return req;
      },
      query: async () => {
        inputs.push(count);
        return { recordset: answers[call++] ?? [] };
      },
    };
    return req as unknown as sql.Request;
  };
  return { scoped, inputs };
}

const ids = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);

describe('the whole-book merges', () => {
  it('keeps two items that share a description as two rows', async () => {
    const { scoped } = fake([
      [
        { name: 'LED TROFFER 2X4', code: 'LT-24-40K', rank: 900, currentSales: 900, accounts: 3 },
        { name: 'LED TROFFER 2X4', code: 'LT-24-35K', rank: 400, currentSales: 400, accounts: 2 },
      ],
    ]);
    const rows = await getPortfolio(scoped, ids(10), 'top_items', 10);
    expect(rows.map((r) => [r.code, r.accounts])).toEqual([
      ['LT-24-40K', 3],
      ['LT-24-35K', 2],
    ]);
  });

  it('orders a tie on rank by name whichever batch each account came back in', async () => {
    const { scoped } = fake([
      [{ name: 'Zenith Electric', custId: 5, rank: 1000 }],
      [{ name: 'Able Electric', custId: ID_BATCH + 5, rank: 1000 }],
    ]);
    const rows = await getPortfolio(scoped, ids(ID_BATCH + 10), 'largest', 10);
    expect(rows.map((r) => r.name)).toEqual(['Able Electric', 'Zenith Electric']);
  });

  it('keeps every wallet share request inside the parameter limit, however many groups it names', async () => {
    const { scoped, inputs } = fake([]);
    const categories = Array.from({ length: 150 }, (_, i) => `Group ${i}`);
    await getGroupOpportunities(scoped, ids(4500), categories);
    expect(inputs.length).toBeGreaterThan(2);
    expect(Math.max(...inputs)).toBeLessThanOrEqual(PARAMETER_LIMIT);
  });
});
