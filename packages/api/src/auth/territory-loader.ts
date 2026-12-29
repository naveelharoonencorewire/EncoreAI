import sql from 'mssql';
import type { WhisperCategory } from '@nudge/shared';
import { applyRealTerritory, DEMO_CATEGORY_LIMIT, DEMO_REP_MAPPING } from './permission';
import { narrowest } from './feed-flags';
import { accountsFor, territoryFor } from './territory-queries';

export interface TerritoryLoadConfig {
  server: string;
  database: string;
  user: string;
  password: string;
  entityId: number;
  trustServerCertificate?: boolean;
}

export interface TerritoryLoadResult {
  login: string;
  repUserId: number;
  accounts: number;
  // every account assigned to them, where accounts is only those with an answer layer behind them
  assigned: number;
  categories: WhisperCategory[];
}

export async function loadRealTerritories(cfg: TerritoryLoadConfig): Promise<TerritoryLoadResult[]> {
  const pool = await new sql.ConnectionPool({
    server: cfg.server,
    database: cfg.database,
    user: cfg.user,
    password: cfg.password,
    options: { encrypt: true, trustServerCertificate: cfg.trustServerCertificate ?? true },
    pool: { max: 1, min: 0, idleTimeoutMillis: 5_000 },
    connectionTimeout: 5_000,
    requestTimeout: 20_000,
  }).connect();

  const results: TerritoryLoadResult[] = [];
  try {
    // the demo reps belong to one entity, so another entity needs its own before any login can be filled
    const fallback = await repsIn(pool, cfg.entityId);
    for (const [login, preferred] of Object.entries(DEMO_REP_MAPPING)) {
      const repUserId = (await accountsFor(pool, cfg.entityId, preferred)).length > 0 ? preferred : pickRep(fallback, login);
      if (repUserId === null) continue;
      const facts = await territoryFor(pool, cfg.entityId, repUserId);
      const categories = narrowest(facts.categories, DEMO_CATEGORY_LIMIT[login]);
      if (applyRealTerritory(login, facts.custIds, cfg.entityId, categories, facts.assigned, facts.unanswered)) {
        results.push({ login, repUserId, accounts: facts.custIds.length, assigned: facts.assigned, categories });
      }
    }
  } finally {
    await pool.close();
  }
  return results;
}

async function repsIn(pool: sql.ConnectionPool, entityId: number): Promise<number[]> {
  const r = await pool
    .request()
    .input('entityId', sql.Int, entityId)
    .query<{ user_id: number }>(
      `SELECT uc.user_id
         FROM dbo.MainUserCust uc
        WHERE uc.entity_id = @entityId
        GROUP BY uc.user_id
        ORDER BY COUNT(*) ASC`,
    );
  return r.recordset.map((row) => Number(row.user_id));
}

function pickRep(reps: number[], login: string): number | null {
  if (reps.length === 0) return null;
  return login === 'dana' ? reps[reps.length - 1] : reps[0];
}
