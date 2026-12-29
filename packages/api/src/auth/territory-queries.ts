import sql from 'mssql';
import type { UserEntity, WhisperCategory } from '@nudge/shared';
import { categoriesFromFlags } from './feed-flags';
import type { FeedFlagRow } from './feed-flags';

export interface TerritoryFacts {
  custIds: number[];
  assigned: number;
  categories: WhisperCategory[];
  unanswered: number[];
  // sign-in checks the flag and this is read on every refresh, so deactivating someone ends their session inside the scope window
  active: boolean;
}

// only accounts with an answer layer behind them, an assigned account with no Nudge row resolves and then has nothing to say
export async function accountsFor(pool: sql.ConnectionPool, entityId: number, userId: number): Promise<number[]> {
  const r = await pool
    .request()
    .input('entityId', sql.Int, entityId)
    .input('userId', sql.BigInt, userId)
    .query<{ cust_id: number }>(
      `SELECT uc.cust_id
         FROM dbo.MainUserCust uc
         JOIN dbo.NudgeRevenueTable n
           ON n.SystemCustID = uc.cust_id AND n.Entity = @entityId
        WHERE uc.entity_id = @entityId AND uc.user_id = @userId`,
    );
  return r.recordset.map((row) => Number(row.cust_id));
}

export async function unansweredFor(pool: sql.ConnectionPool, entityId: number, userId: number): Promise<number[]> {
  const r = await pool
    .request()
    .input('entityId', sql.Int, entityId)
    .input('userId', sql.BigInt, userId)
    .query<{ cust_id: number }>(
      `SELECT uc.cust_id
         FROM dbo.MainUserCust uc
         LEFT JOIN dbo.NudgeRevenueTable n
           ON n.SystemCustID = uc.cust_id AND n.Entity = @entityId
        WHERE uc.entity_id = @entityId AND uc.user_id = @userId AND n.SystemCustID IS NULL`,
    );
  return r.recordset.map((row) => Number(row.cust_id));
}

// the distributors this person holds answerable accounts at, largest first, since signing someone in to an empty dataset is worse than refusing them
export async function entitiesFor(pool: sql.ConnectionPool, userId: number): Promise<UserEntity[]> {
  const r = await pool
    .request()
    .input('userId', sql.BigInt, userId)
    .query<{ id: number; name: string | null; accounts: number }>(
      `SELECT uc.entity_id AS id, MAX(e.entity_nm) AS name, COUNT(*) AS accounts
         FROM dbo.MainUserCust uc
         JOIN dbo.NudgeRevenueTable n
           ON n.SystemCustID = uc.cust_id AND n.Entity = uc.entity_id
         LEFT JOIN dbo.MainEntLst e ON e.entity_id = uc.entity_id
        WHERE uc.user_id = @userId AND uc.entity_id > 0
        GROUP BY uc.entity_id
        ORDER BY COUNT(*) DESC`,
    );
  return r.recordset.map((row) => ({
    id: Number(row.id),
    name: (row.name ?? '').trim() || `Entity ${row.id}`,
    accounts: Number(row.accounts),
  }));
}

export async function assignedCountFor(pool: sql.ConnectionPool, entityId: number, userId: number): Promise<number> {
  const r = await pool
    .request()
    .input('entityId', sql.Int, entityId)
    .input('userId', sql.BigInt, userId)
    .query<{ n: number }>('SELECT COUNT(*) AS n FROM dbo.MainUserCust WHERE entity_id = @entityId AND user_id = @userId');
  return Number(r.recordset[0]?.n ?? 0);
}

interface UserRecord {
  categories: WhisperCategory[];
  active: boolean;
}

// the user's own category switches and active flag, never their credential, and the password column is not named here or anywhere else
export async function userRecordFor(pool: sql.ConnectionPool, userId: number): Promise<UserRecord> {
  const r = await pool
    .request()
    .input('userId', sql.BigInt, userId)
    .query<FeedFlagRow & { active_ind: boolean | number | null }>(
      `SELECT rev_feed, ops_feed, prc_feed, trend_feed, invent_feed, active_ind
         FROM dbo.MainUsers WHERE TRY_CAST(user_id AS bigint) = @userId`,
    );
  const row = r.recordset[0] ?? null;
  return { categories: categoriesFromFlags(row), active: row !== null && isOn(row.active_ind) };
}

// the driver hands a bit back as a boolean and an int as a number, and the column has been both
function isOn(value: boolean | number | null): boolean {
  return value === true || Number(value) === 1;
}

export async function territoryFor(pool: sql.ConnectionPool, entityId: number, userId: number): Promise<TerritoryFacts> {
  const [custIds, assigned, record, unanswered] = await Promise.all([
    accountsFor(pool, entityId, userId),
    assignedCountFor(pool, entityId, userId),
    userRecordFor(pool, userId),
    unansweredFor(pool, entityId, userId),
  ]);
  return { custIds, assigned, categories: record.categories, unanswered, active: record.active };
}
