import { describe, expect, it } from 'vitest';
import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from '../src/common/health.controller';
import { GroundingMonitor } from '../src/common/grounding.monitor';
import { TradeFigureMonitor } from '../src/common/trade-figures.monitor';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { SqlServerThreadRepository } from '../src/conversation/sqlserver-thread.repository';
import type { AppSqlPool } from '../src/data/app-sql-pool';

// a database whose tables are all there, with or without the two columns the stop and edit script adds
function database(columns: number): { repo: SqlServerThreadRepository; sent: string[] } {
  const sent: string[] = [];
  const request = {
    input: () => request,
    query: async (text: string) => {
      sent.push(text);
      return { recordset: [{ n: text.includes('sys.columns') ? columns : 1 }] };
    },
  };
  const pool = { connect: async () => ({ request: () => request }) } as unknown as AppSqlPool;
  return { repo: new SqlServerThreadRepository(pool), sent };
}

const health = (threads?: SqlServerThreadRepository | InMemoryThreadRepository) =>
  new HealthController(new MockDataProvider(), new GroundingMonitor(), new TradeFigureMonitor(false), threads);

describe('readiness on a database without the stop and edit columns', () => {
  it('answers 503 and names the conversation store', async () => {
    const error = await health(database(0).repo)
      .ready()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getResponse()).toMatchObject({ ready: false, checks: { data: 'ok', threads: 'failed' } });
  });

  it('says which script to run', async () => {
    await expect(database(0).repo.verify()).rejects.toThrow(/006_typed_turn_revisions\.sql/);
  });

  it('is ready once the columns are there, and stops asking after that', async () => {
    const { repo, sent } = database(2);
    expect(await health(repo).ready()).toEqual({ ready: true, checks: { data: 'ok', threads: 'ok' } });
    const asked = sent.length;
    await health(repo).ready();
    expect(sent.length).toBe(asked);
  });

  it('leaves a store with nothing to check out of the checks', async () => {
    expect(await health(new InMemoryThreadRepository()).ready()).toEqual({ ready: true, checks: { data: 'ok' } });
  });
});
