import { describe, it, expect } from 'vitest';
import { SqlDataProvider } from '../src/data/sql-data.provider';

// a stalled or dropped read runs once more before the rep is told the data can't be reached, since the same read a moment later takes a second or two

class FakeRequest {
  parameters: Record<string, { name: string; value: unknown }> = {};
  constructor(private readonly answer: () => Promise<{ recordset: unknown[] }>) {}
  input(name: string, _type: unknown, value: unknown): this {
    this.parameters[name] = { name, value };
    return this;
  }
  query(): Promise<{ recordset: unknown[] }> {
    return this.answer();
  }
}

function failing(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}

function provider(outcomes: Array<Error | { recordset: unknown[] }>): { data: SqlDataProvider; asked: FakeRequest[] } {
  const asked: FakeRequest[] = [];
  const pool = {
    connected: true,
    request: () => {
      const r = new FakeRequest(async () => {
        const next = outcomes.shift();
        if (!next) throw new Error('asked more often than expected');
        if (next instanceof Error) throw next;
        return next;
      });
      asked.push(r);
      return r;
    },
  };
  const data = new SqlDataProvider({ server: 's', database: 'd', user: 'u', password: 'p', entityId: 1022 });
  (data as unknown as { pool: unknown }).pool = pool;
  return { data, asked };
}

const ROW = { recordset: [{ items: 12, peerAverage: 5, peerGood: 9, aboveAverage: 'Y', aboveGood: 'Y', cohort: 'Installer' }] };

describe('a read that stalls or loses its connection runs once more', () => {
  it('answers from the second try after a timeout, with the same entity and parameters', async () => {
    const { data, asked } = provider([failing('ETIMEOUT'), ROW]);
    expect((await data.getItemBreadth(191228))?.items).toBe(12);
    expect(asked).toHaveLength(2);
    expect(asked[1].parameters.entityId?.value).toBe(1022);
    expect(asked[1].parameters.custId?.value).toBe(191228);
  });

  it('runs once more after a dropped connection', async () => {
    const { data, asked } = provider([failing('ECONNRESET'), ROW]);
    expect((await data.getItemBreadth(191228))?.items).toBe(12);
    expect(asked).toHaveLength(2);
  });

  it('gives up after the second failure rather than trying again and again', async () => {
    const { data, asked } = provider([failing('ETIMEOUT'), failing('ETIMEOUT')]);
    await expect(data.getItemBreadth(191228)).rejects.toMatchObject({ code: 'ETIMEOUT' });
    expect(asked).toHaveLength(2);
  });

  it('never runs again a read the server refused', async () => {
    const { data, asked } = provider([failing('EREQUEST')]);
    await expect(data.getItemBreadth(191228)).rejects.toMatchObject({ code: 'EREQUEST' });
    expect(asked).toHaveLength(1);
  });
});
