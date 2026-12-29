import sql from 'mssql';

export interface AppSqlConfig {
  server: string;
  database: string;
  user: string;
  password: string;
  tenantId: string;
  trustServerCertificate?: boolean;
}

// kept separate from the read-only provider so a bug cannot become a data incident
export class AppSqlPool {
  private pool: sql.ConnectionPool | null = null;
  private connecting: Promise<sql.ConnectionPool> | null = null;

  constructor(readonly cfg: AppSqlConfig) {}

  get tenantId(): string {
    return this.cfg.tenantId;
  }

  async connect(): Promise<sql.ConnectionPool> {
    if (this.pool?.connected) return this.pool;
    if (this.connecting) return this.connecting;
    // one in-flight handshake shared, or two writes on a cold pool each open a connection and orphan all but the last
    this.connecting = this.open().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async open(): Promise<sql.ConnectionPool> {
    this.pool = await new sql.ConnectionPool({
      server: this.cfg.server,
      database: this.cfg.database,
      user: this.cfg.user,
      password: this.cfg.password,
      options: {
        encrypt: true,
        trustServerCertificate: this.cfg.trustServerCertificate ?? true,
      },
      pool: { max: 4, min: 1, idleTimeoutMillis: 30_000 },
      requestTimeout: 20_000,
      connectionTimeout: 5_000,
    }).connect();
    return this.pool;
  }

  async close(): Promise<void> {
    await this.pool?.close();
    this.pool = null;
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }
}
