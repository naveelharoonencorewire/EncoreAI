import { sqlConnection } from '../data/sql-connection';

const SQL_SETTINGS = 'NUDGE_SQL_SERVER, NUDGE_SQL_DATABASE, NUDGE_SQL_USER and NUDGE_SQL_PASSWORD';

// the doubles answer from a demo book and a template writer, so a server that lost its settings would serve them to real reps and look like it worked
export function offlineRefusal(env: Record<string, string | undefined> = process.env): string | null {
  if ((env.NUDGE_OFFLINE ?? '').trim() === '1') return null;
  const missing = [...(env.OPENAI_API_KEY ? [] : ['OPENAI_API_KEY']), ...(sqlConnection(env) ? [] : [SQL_SETTINGS])];
  if (missing.length === 0) return null;
  return `missing ${missing.join(', and ')}, so it would answer from the offline doubles. Set NUDGE_OFFLINE=1 to run on them on purpose`;
}
