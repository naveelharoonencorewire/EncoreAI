import { describe, it, expect, vi, afterEach } from 'vitest';
import { SqlDataProvider } from '../src/data/sql-data.provider';

// their load moves the day the data ends while the API runs, and the period reads anchor on it in SQL, so a held anchor labels new figures with an old month

function provider(answers: Array<Date | null>): { data: SqlDataProvider; reads: () => number } {
  let reads = 0;
  const pool = {
    connected: true,
    request: () => ({
      input() {
        return this;
      },
      async query() {
        reads += 1;
        const next = answers.length > 1 ? answers.shift() : answers[0];
        return { recordset: next ? [{ MaxDate: next }] : [] };
      },
    }),
  };
  const data = new SqlDataProvider({ server: 's', database: 'd', user: 'u', password: 'p', entityId: 1004 });
  (data as unknown as { pool: unknown }).pool = pool;
  return { data, reads: () => reads };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the day their data ends follows their load', () => {
  it('holds the date for a few minutes, then reads it again', async () => {
    vi.useFakeTimers({ now: new Date('2026-10-26T09:00:00Z') });
    const { data, reads } = provider([new Date('2026-08-31T00:00:00Z'), new Date('2026-09-30T00:00:00Z')]);
    expect(await data.getCoverageDate()).toBe('2026-08-31');
    expect(await data.getAsOf()).toBe('August 2026');
    expect(reads()).toBe(1);
    vi.setSystemTime(new Date('2026-10-26T09:11:00Z'));
    expect(await data.getCoverageDate()).toBe('2026-09-30');
    expect(await data.getAsOf()).toBe('September 2026');
  });

  it('does not keep a missing date for long', async () => {
    vi.useFakeTimers({ now: new Date('2026-10-26T09:00:00Z') });
    const { data } = provider([null, new Date('2026-09-30T00:00:00Z')]);
    expect(await data.getCoverageDate()).toBeNull();
    vi.setSystemTime(new Date('2026-10-26T09:02:00Z'));
    expect(await data.getCoverageDate()).toBe('2026-09-30');
  });
});
