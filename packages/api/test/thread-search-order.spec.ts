import { describe, expect, it } from 'vitest';
import { SqlServerThreadRepository } from '../src/conversation/sqlserver-thread.repository';
import type { AppSqlPool } from '../src/data/app-sql-pool';

// every query the repository sends, with no database behind it
function capturing(): { repo: SqlServerThreadRepository; sent: string[] } {
  const sent: string[] = [];
  const request = {
    input: () => request,
    query: async (text: string) => {
      sent.push(text);
      return { recordset: [] };
    },
  };
  const pool = { connect: async () => ({ request: () => request }) } as unknown as AppSqlPool;
  return { repo: new SqlServerThreadRepository(pool), sent };
}

// the outer ORDER BY with its table alias and the id tiebreak taken off, so the list and the search compare on the order itself
function orderOf(text: string): string {
  const tail = text.slice(text.lastIndexOf('ORDER BY') + 'ORDER BY'.length).split(/\bOFFSET\b/)[0];
  return tail
    .replace(/\bt\./g, '')
    .replace(/,\s*ThreadId\s*$/, '')
    .trim();
}

describe('the SQL Server conversation search', () => {
  it('orders matches by their last message, as the conversation list does', async () => {
    const { repo, sent } = capturing();
    const owner = { userId: 'u', tenantId: '1' };
    await repo.listForUser(owner);
    await repo.search(owner, ['pump'], 0, 20);
    const [list, search] = sent;
    expect(orderOf(list)).toBe('COALESCE(LastMessageAt, StartedAt) DESC');
    expect(orderOf(search)).toBe(orderOf(list));
  });
});
