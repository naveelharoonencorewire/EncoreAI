import type sql from 'mssql';
import { describe, expect, it } from 'vitest';
import { getBookTrend, getPeriodLadder, getPeriodLadderBy } from '../src/data/sql/period-reads';

// a whole book is millions of ledger lines, so the year is summed by product before the product list is joined and the month is read alongside it

function gated(): { sent: string[]; open: () => void; scoped: () => Promise<sql.Request> } {
  const sent: string[] = [];
  let open = (): void => undefined;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const request = {
    input: () => request,
    query: async (text: string) => {
      sent.push(text);
      await gate;
      return { recordset: [] };
    },
  };
  return { sent, open: () => open(), scoped: async () => request as unknown as sql.Request };
}

describe('the whole-book trend read', () => {
  it('sends the month read before the year read has answered', async () => {
    const { sent, open, scoped } = gated();
    const read = getBookTrend(scoped, [1, 2, 3]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).toHaveLength(2);
    open();
    await read;
  });

  it('sums the ledger by product before the product list is joined', async () => {
    const { sent, open, scoped } = gated();
    open();
    await getBookTrend(scoped, [1, 2, 3]);
    const year = sent.find((text) => text.includes('GROUPING SETS')) ?? '';
    expect(year).toMatch(/GROUP BY h\.product_id\)/);
    expect(year).toMatch(/FROM s\s+LEFT JOIN dbo\.MainProdLst p ON p\.product_id = s\.product_id/);
    expect(year).not.toMatch(/FROM dbo\.MainSlsHist h CROSS JOIN w\s+LEFT JOIN dbo\.MainProdLst/);
  });

  // a date range joined in as a row is unknown to the plan, which reads a big book several times slower
  it('reads the ledger against dates held in variables, in both the year and the month', async () => {
    const { sent, open, scoped } = gated();
    open();
    await getBookTrend(scoped, [1, 2, 3]);
    expect(sent).toHaveLength(2);
    for (const text of sent) {
      expect(text).toMatch(/DECLARE @d date/);
      expect(text).not.toMatch(/CROSS JOIN/);
      expect(text).toMatch(/FROM dbo\.MainSlsHist h\s+WHERE/);
    }
  });
});

describe('the whole-book ladder reads', () => {
  it('sums the ledger by order once and counts orders plainly in every window', async () => {
    const { sent, open, scoped } = gated();
    open();
    await getPeriodLadder(scoped, [1, 2, 3], null);
    await getPeriodLadder(scoped, [1, 2, 3], ['A1']);
    expect(sent).toHaveLength(2);
    for (const text of sent) {
      expect(text).not.toMatch(/COUNT\(DISTINCT/);
      expect(text).toMatch(/GROUP BY (pl\.entity_product_id, )?CONCAT\(h\.invoice_nbr/);
      expect(text).toMatch(/COUNT\(CASE WHEN o\.dt >= @month THEN 1 END\) AS month_orders/);
      expect(text).toMatch(/WHERE h\.entity_id = @entityId AND h\.cust_id IN \(1,2,3\)/);
    }
  });

  it('ranks the split off sales by product before counting orders on the top keys alone', async () => {
    for (const by of ['group', 'item'] as const) {
      const { sent, open, scoped } = gated();
      open();
      await getPeriodLadderBy(scoped, [1, 2, 3], by, 'year', 5);
      const ladder = sent[0];
      expect(ladder).not.toMatch(/COUNT\(DISTINCT/);
      expect(ladder).toMatch(
        /r AS \(\s+SELECT h\.product_id, SUM\(CASE WHEN h\.invoice_dt >= @year THEN h\.sales_amt ELSE 0 END\) AS sales/,
      );
      expect(ladder).toMatch(/SELECT TOP \(@n\) \S+ AS k\s+FROM r/);
      // the text is built outside the query call, which the entity-scoping guard can't read, so both ledger reads are checked here
      expect(ladder.match(/WHERE h\.entity_id = @entityId AND h\.cust_id IN \(1,2,3\)/g)).toHaveLength(2);
      // a null group or product is a key like any other, which a plain IN would drop
      expect(ladder).toMatch(/EXISTS \(SELECT \S+ INTERSECT SELECT t\.k FROM t\)/);
    }
  });
});
