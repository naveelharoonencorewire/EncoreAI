import { describe, it, expect } from 'vitest';
import type sql from 'mssql';
import { mintSessionToken } from '../src/auth/session-token';
import type { SessionClaims } from '../src/auth/session-token';
import { SessionTokenVerifier, SCOPE_TTL_MS } from '../src/auth/session-verifier';
import { SqlUserDirectory } from '../src/auth/sql-user-directory';
import { territoryFor } from '../src/auth/territory-queries';

// if only sign-in checks the active flag, deactivating a rep leaves their token good until it expires

const SECRET = 'a-secret-long-enough-for-the-check';

const claims = (over: Partial<SessionClaims> = {}): SessionClaims => ({
  userId: 42,
  username: 'rep@example.test',
  displayName: 'A Rep',
  roles: ['rep'],
  directory: 'sql',
  entityId: 1002,
  issuedAt: 1_000,
  expiresAt: 2_000_000,
  ...over,
});

type Recordset = { recordset: unknown[] };
type FakeRequest = { input: () => FakeRequest; query: (text: string) => Promise<Recordset> };

// a pool that answers each territory read from one user row, so the assignments stay put while the flag moves
class FakePool {
  connected = true;
  userRow: Record<string, unknown> | null = {
    rev_feed: true,
    ops_feed: true,
    prc_feed: true,
    trend_feed: true,
    invent_feed: true,
    active_ind: 1,
  };
  request(): FakeRequest {
    const req: FakeRequest = {
      input: () => req,
      query: async (text: string) => {
        if (text.includes('FROM dbo.MainUsers')) return { recordset: this.userRow ? [this.userRow] : [] };
        if (text.includes('COUNT(*)')) return { recordset: [{ n: 2 }] };
        if (text.includes('IS NULL')) return { recordset: [] };
        return { recordset: [{ cust_id: 7 }, { cust_id: 9 }] };
      },
    };
    return req;
  }
  async close(): Promise<void> {}
}

const asPool = (p: FakePool): sql.ConnectionPool => p as unknown as sql.ConnectionPool;

describe('the territory read carries the active flag', () => {
  it('reports an active row as active', async () => {
    const facts = await territoryFor(asPool(new FakePool()), 1002, 42);
    expect(facts.active).toBe(true);
    expect(facts.custIds).toEqual([7, 9]);
  });

  it('reports a deactivated row as inactive with the assignments intact', async () => {
    const pool = new FakePool();
    pool.userRow = { ...pool.userRow, active_ind: 0 };
    const facts = await territoryFor(asPool(pool), 1002, 42);
    expect(facts.active).toBe(false);
    expect(facts.custIds).toEqual([7, 9]);
  });

  it('reads a bit column the way the driver returns it', async () => {
    const pool = new FakePool();
    pool.userRow = { ...pool.userRow, active_ind: false };
    expect((await territoryFor(asPool(pool), 1002, 42)).active).toBe(false);
    pool.userRow = { ...pool.userRow, active_ind: true };
    expect((await territoryFor(asPool(pool), 1002, 42)).active).toBe(true);
  });

  it('treats a missing user row as inactive', async () => {
    const pool = new FakePool();
    pool.userRow = null;
    expect((await territoryFor(asPool(pool), 1002, 42)).active).toBe(false);
  });
});

describe('a signed session stops working when the user is deactivated', () => {
  const user = { userId: 42, username: 'rep@example.test', displayName: 'A Rep', roles: ['rep'], directory: 'sql' };
  const cfg = { server: '', database: '', user: '', password: '' };

  it('refuses a scope for an inactive user even though their book is unchanged', async () => {
    const pool = new FakePool();
    const dir = new SqlUserDirectory(cfg, asPool(pool));
    expect((await dir.scopeFor(user, 1002))?.custIds).toEqual([7, 9]);
    pool.userRow = { ...pool.userRow, active_ind: 0 };
    expect(await dir.scopeFor(user, 1002)).toBeNull();
  });

  it('is refused on the next refresh after the scope cache ages out', async () => {
    const pool = new FakePool();
    const v = new SessionTokenVerifier(new SqlUserDirectory(cfg, asPool(pool)), SECRET);
    let clock = 1_500;
    v.now = () => clock;
    const token = mintSessionToken(claims(), SECRET);
    expect(await v.verify(token)).not.toBeNull();
    pool.userRow = { ...pool.userRow, active_ind: 0 };
    // still served from the cache inside the window, which is the five minutes the README promises
    expect(await v.verify(token)).not.toBeNull();
    clock += SCOPE_TTL_MS + 1;
    expect(await v.verify(token)).toBeNull();
  });
});
