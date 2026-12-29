import { beforeEach, describe, expect, it, vi } from 'vitest';
import sql from 'mssql';
import { SqlServerThreadRepository } from '../src/conversation/sqlserver-thread.repository';
import type { SavedTurn } from '../src/conversation/thread.repository';
import type { AppSqlPool } from '../src/data/app-sql-pool';

// every statement the repository sends, transactions included, with no database behind it
const db = vi.hoisted(() => ({ sent: [] as string[], rows: (_text: string): unknown[] => [] }));

vi.mock('mssql', () => {
  class Request {
    input(): this {
      return this;
    }
    async query(text: string): Promise<{ recordset: unknown[] }> {
      db.sent.push(text);
      return { recordset: db.rows(text) };
    }
  }
  class Transaction {
    async begin(): Promise<void> {}
    async commit(): Promise<void> {}
    async rollback(): Promise<void> {}
  }
  const type = (): string => 'type';
  return { default: { Request, Transaction, UniqueIdentifier: 'id', NVarChar: type, MAX: -1, DateTime2: 'at', Int: 'int', Bit: 'bit' } };
});

const owner = { tenantId: '1', userId: 'dana' };
const repo = new SqlServerThreadRepository({ connect: async () => ({ request: () => new sql.Request() }) } as unknown as AppSqlPool);
const message = (id: string, role: 'user' | 'assistant') => ({
  id,
  role,
  text: 'Hello',
  answer: null,
  outcome: null,
  dataAsOf: null,
  at: new Date().toISOString(),
});
const turn: SavedTurn = { user: message('u2', 'user'), assistant: message('a2', 'assistant'), beforeState: '{}', afterState: '{}' };

beforeEach(() => {
  db.sent.length = 0;
  db.rows = (text) => (text.includes('UPDLOCK') ? [{ ThreadId: 't' }] : []);
});

describe('the SQL Server thread store saving a typed turn', () => {
  it('deletes the checkpoints of the other messages in the thread, so a thread keeps one', async () => {
    await repo.commitTurn('t', owner, turn);
    const cleared = db.sent.find((text) => text.includes('DELETE p FROM') && text.includes('before-state'));
    expect(cleared).toMatch(/WHERE m\.ThreadId = @threadId AND p\.PartType IN \(N'state', N'before-state'\)/);
    expect(cleared).not.toMatch(/m\.MessageId = @userId/);
  });

  it('finds a saved question by its id among its owner threads only', async () => {
    db.rows = (text) => (text.includes('SELECT m.ThreadId, m.SupersededBy') ? [{ ThreadId: 'T1', SupersededBy: 'U3' }] : []);
    expect(await repo.locate('u2', owner)).toEqual({ threadId: 'T1', superseded: true });
    expect(db.sent.at(-1)).toMatch(/WHERE m\.MessageId = @messageId AND t\.UserId = @userId AND t\.TenantId = @tenantId/);
    db.rows = () => [];
    expect(await repo.locate('u2', owner)).toBeNull();
  });

  it('edits the latest question when the database returns its id in capitals', async () => {
    const asked = '6f9619ff-8b86-4011-b42d-00c04fc964ff';
    const row = (MessageId: string, Role: string) => ({ MessageId, Role, Channel: 'text', WrittenText: 'Hello', CreatedAt: new Date() });
    db.rows = (text) =>
      text.includes('UPDLOCK')
        ? [{ ThreadId: 't' }]
        : text.includes('SupersededBy IS NULL ORDER BY Seq')
          ? [row(asked.toUpperCase(), 'rep'), row('A0000000-0000-4000-8000-000000000000', 'nudge')]
          : [];
    await expect(repo.commitTurn('t', owner, { ...turn, replaceUserId: asked })).resolves.toBeUndefined();
    expect(db.sent.some((text) => text.includes('SET SupersededBy = @newId'))).toBe(true);
  });
});
