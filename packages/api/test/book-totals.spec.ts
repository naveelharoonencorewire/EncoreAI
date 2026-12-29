import type sql from 'mssql';
import { describe, expect, it } from 'vitest';
import { getPortfolio } from '../src/data/sql/book-reads';
import { ID_BATCH } from '../src/data/sql/sql-values';

interface Sent {
  text: string;
  inputs: Map<string, unknown>;
}

// a request that records what it was given and answers with the rows handed to it
function fake(rows: Record<string, unknown>[]): { scoped: () => Promise<sql.Request>; sent: Sent[] } {
  const sent: Sent[] = [];
  const scoped = async () => {
    const inputs = new Map<string, unknown>();
    const request = {
      input: (name: string, _type: unknown, value: unknown) => (inputs.set(name, value), request),
      query: async (text: string) => (sent.push({ text, inputs }), { recordset: rows }),
    };
    return request as unknown as sql.Request;
  };
  return { scoped, sent };
}

const BOOK = Array.from({ length: ID_BATCH * 2 + 500 }, (_, i) => i + 1);
const item = { name: 'Steel Fitting', custId: null, rank: 5000, currentSales: 5000, accounts: 50, orders: 70 };

describe('a total across a book larger than one id batch', () => {
  for (const view of ['top_items', 'group_items', 'type_mix'] as const) {
    it(`reads ${view} in one request carrying every account, so no line loses the share of a batch whose cut it missed`, async () => {
      const { scoped, sent } = fake([item]);
      const rows = await getPortfolio(scoped, BOOK, view, 10, 'Fittings');
      expect(sent).toHaveLength(1);
      expect(sent[0].text).toContain('OPENJSON(@ids)');
      expect(JSON.parse(String(sent[0].inputs.get('ids')))).toHaveLength(BOOK.length);
      expect(rows).toHaveLength(1);
      expect(rows[0].accounts).toBe(50);
    });
  }

  it('sends each account once, however often the list repeats it', async () => {
    const { scoped, sent } = fake([item]);
    await getPortfolio(scoped, [...BOOK, ...BOOK], 'top_items', 10);
    expect(JSON.parse(String(sent[0].inputs.get('ids')))).toHaveLength(BOOK.length);
  });

  it('still batches a view of one row per account, where each account sits in one batch and a cap per batch is sound', async () => {
    const { scoped, sent } = fake([]);
    await getPortfolio(scoped, BOOK, 'largest', 10);
    expect(sent).toHaveLength(3);
    expect(sent.every(({ text }) => !text.includes('OPENJSON'))).toBe(true);
  });
});
