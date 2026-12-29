export interface SqlConnection {
  server: string;
  database: string;
  user: string;
  password: string;
  // false checks the server's certificate against the container's trust store; true encrypts without knowing who is at the other end
  trustServerCertificate: boolean;
}

export function sqlConnection(env: Record<string, string | undefined> = process.env): SqlConnection | null {
  const server = env.NUDGE_SQL_SERVER;
  const database = env.NUDGE_SQL_DATABASE;
  const user = env.NUDGE_SQL_USER;
  const password = env.NUDGE_SQL_PASSWORD;
  if (!server || !database || !user || !password) return null;
  // trusted unless told otherwise, since a server presenting a self-signed certificate would refuse every read the day this flipped
  const said = (env.NUDGE_SQL_TRUST_SERVER_CERT ?? '').trim().toLowerCase();
  return { server, database, user, password, trustServerCertificate: !(said === 'false' || said === '0' || said === 'no') };
}
