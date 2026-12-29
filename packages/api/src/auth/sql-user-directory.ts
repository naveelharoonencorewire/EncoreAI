import sql from 'mssql';
import type { PermissionScope, UserEntity } from '@nudge/shared';
import { credentialTag, verifyPassword } from './password';
import { entitiesFor, territoryFor } from './territory-queries';
import { SQL_DIRECTORY, vouchedBy } from './user-directory';
import type { DirectoryUser, UserDirectory } from './user-directory';

export interface SqlDirectoryConfig {
  server: string;
  database: string;
  user: string;
  password: string;
  trustServerCertificate?: boolean;
}

interface UserRow {
  user_id: string | number;
  user_nm: string | null;
  username: string;
  role: string | null;
  password: string | null;
}

export interface PasswordResetRecipient {
  user_id: string | number;
  user_nm: string | null;
  username: string;
  password: string | null;
}

// the existing user table owns credentials, and only a reset with a valid token writes its password
export class SqlUserDirectory implements UserDirectory {
  readonly name = SQL_DIRECTORY;
  private pool: sql.ConnectionPool | null = null;
  private connecting: Promise<sql.ConnectionPool> | null = null;

  constructor(
    private readonly cfg: SqlDirectoryConfig,
    pool: sql.ConnectionPool | null = null,
    private readonly credentialSecret?: string,
  ) {
    this.pool = pool;
  }

  async authenticate(username: string, password: string): Promise<DirectoryUser | null> {
    const name = username.trim();
    if (name.length === 0 || password.length === 0) return null;
    const pool = await this.connect();
    const r = await pool
      .request()
      .input('username', sql.VarChar(100), name)
      .query<UserRow>(
        `SELECT TOP 1 user_id, user_nm, username, role, password
           FROM dbo.MainUsers
          WHERE username = @username AND active_ind = 1`,
      );
    const row = r.recordset[0];
    if (!row) return null;
    const ok = await verifyPassword(row.password, password);
    if (!ok) return null;
    const credential = this.credentialSecret ? credentialTag(row.password, this.credentialSecret) : undefined;
    return {
      userId: Number(row.user_id),
      username: row.username,
      displayName: (row.user_nm ?? '').trim() || row.username,
      roles: rolesFor(row.role),
      directory: this.name,
      ...(credential ? { credential } : {}),
    };
  }

  async entitiesFor(user: DirectoryUser): Promise<UserEntity[]> {
    if (!vouchedBy(user, this.name)) return [];
    return entitiesFor(await this.connect(), user.userId);
  }

  async passwordResetRecipient(email: string): Promise<PasswordResetRecipient | null> {
    const pool = await this.connect();
    const result = await pool
      .request()
      .input('email', sql.VarChar(254), email)
      .query<PasswordResetRecipient>(
        `SELECT TOP 1 user_id, user_nm, username, password
           FROM dbo.MainUsers
          WHERE username = @email AND active_ind = 1`,
      );
    return result.recordset[0] ?? null;
  }

  async passwordResetUser(userId: number): Promise<PasswordResetRecipient | null> {
    const result = await (
      await this.connect()
    )
      .request()
      .input('userId', sql.BigInt, userId)
      .query<PasswordResetRecipient>(
        `SELECT TOP 1 user_id, user_nm, username, password
           FROM dbo.MainUsers
          WHERE user_id = @userId AND active_ind = 1`,
      );
    return result.recordset[0] ?? null;
  }

  async resetPassword(userId: number, previousPassword: string | null, password: string): Promise<boolean> {
    const result = await (
      await this.connect()
    )
      .request()
      .input('userId', sql.BigInt, userId)
      .input('previousPassword', sql.NVarChar(255), previousPassword)
      .input('password', sql.NVarChar(255), password)
      .query(
        `UPDATE dbo.MainUsers
            SET password = @password, is_pass_changed = 1
          WHERE user_id = @userId AND active_ind = 1
            AND ((password IS NULL AND @previousPassword IS NULL)
              OR CONVERT(varbinary(510), CONVERT(nvarchar(255), password)) = CONVERT(varbinary(510), @previousPassword))`,
      );
    // compares the exact bytes, since the collation may ignore case or trailing spaces
    return result.rowsAffected[0] === 1;
  }

  async scopeFor(user: DirectoryUser, entityId: number): Promise<PermissionScope | null> {
    // a demo login carrying the same number as a real row would otherwise be handed that person's whole book
    if (!vouchedBy(user, this.name)) return null;
    if (!Number.isInteger(entityId) || entityId <= 0) return null;
    if (this.credentialSecret) {
      const current = await this.passwordResetUser(user.userId);
      if (!current || user.credential !== credentialTag(current.password, this.credentialSecret)) return null;
    }
    const pool = await this.connect();
    const facts = await territoryFor(pool, entityId, user.userId);
    // checked on every refresh as well as at sign-in, or a deactivated rep keeps a working token until it expires
    if (!facts.active) return null;
    if (facts.custIds.length === 0) return null;
    return {
      tenantId: String(entityId),
      userId: String(user.userId),
      displayName: user.displayName,
      roles: user.roles,
      custIds: facts.custIds,
      allowedCategories: facts.categories,
      assignedCount: facts.assigned,
      unansweredCustIds: facts.unanswered,
    };
  }

  async close(): Promise<void> {
    await this.pool?.close();
    this.pool = null;
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  private async connect(): Promise<sql.ConnectionPool> {
    if (this.pool?.connected) return this.pool;
    if (this.connecting) return this.connecting;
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
      options: { encrypt: true, trustServerCertificate: this.cfg.trustServerCertificate ?? true },
      // small on purpose, since sign-in is rare and the answer pool should not lose connections to it
      pool: { max: 2, min: 0, idleTimeoutMillis: 30_000 },
      connectionTimeout: 5_000,
      requestTimeout: 20_000,
    }).connect();
    return this.pool;
  }
}

// the role column holds a single letter, so an unknown letter stays a plain rep
export function rolesFor(role: string | null): string[] {
  const letter = (role ?? '').trim().toUpperCase();
  if (letter === 'A') return ['rep', 'admin'];
  if (letter === 'S') return ['rep', 'support'];
  return ['rep'];
}
