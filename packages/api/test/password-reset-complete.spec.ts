import { afterEach, describe, expect, it, vi } from 'vitest';
import type sql from 'mssql';
import { PASSWORD_RESET_INVALID, PASSWORD_RESET_UNAVAILABLE } from '@nudge/shared';
import { makeResetToken, PASSWORD_RESET_TTL_MS, resetClaims, resetOrigin, verifyResetToken } from '../src/auth/password-reset-token';
import { credentialTag, verifyPassword } from '../src/auth/password';
import { PasswordResetService } from '../src/auth/password-reset.service';
import { SqlUserDirectory } from '../src/auth/sql-user-directory';
import { SessionTokenVerifier, SCOPE_TTL_MS } from '../src/auth/session-verifier';
import { mintSessionToken } from '../src/auth/session-token';

const SECRET = 'a-long-fixture-reset-secret';
const ORIGIN = 'https://nudge.example.test';
const BEFORE = 'An old password';
const AFTER = 'A new password 42!';
const user = { user_id: 42, user_nm: 'Test Rep', username: 'rep@example.test', password: BEFORE as string | null };
const cfg = { server: 'unused', database: 'unused', user: 'unused', password: 'unused' };
const config = { secret: SECRET, publicUrl: ORIGIN, apiKey: 'test-key', templateId: 'd-00000000000000000000000000000042' };

function setup() {
  const row = { ...user };
  let active = true;
  const updates: { text: string; values: Map<string, unknown> }[] = [];
  const pool = {
    connected: true,
    close: vi.fn(),
    request() {
      const values = new Map<string, unknown>();
      return {
        input(name: string, _type: unknown, value: unknown) {
          values.set(name, value);
          return this;
        },
        async query(text: string) {
          if (text.startsWith('UPDATE')) {
            updates.push({ text, values });
            if (!active || values.get('userId') !== row.user_id || values.get('previousPassword') !== row.password)
              return { rowsAffected: [0] };
            row.password = values.get('password') as string;
            return { rowsAffected: [1] };
          }
          return { recordset: active ? [{ ...row }] : [] };
        },
      };
    },
  };
  const directory = new SqlUserDirectory(cfg, pool as unknown as sql.ConnectionPool);
  const forgetUser = vi.fn();
  const service = new PasswordResetService(directory, config, { forgetUser });
  const token = makeResetToken(42, row.password, SECRET, ORIGIN);
  const complete = (over: Record<string, unknown> = {}) => service.complete({ token, newPassword: AFTER, confirmPassword: AFTER, ...over });
  return {
    row,
    directory,
    service,
    token,
    complete,
    updates,
    forgetUser,
    deactivate: () => {
      active = false;
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('password reset tokens', () => {
  it('expires after fifteen minutes, rejects edits and is bound to the password, secret and web origin', () => {
    const token = makeResetToken(42, BEFORE, SECRET, ORIGIN, 1000);
    expect(resetClaims(token, ORIGIN, 1000)?.userId).toBe(42);
    expect(verifyResetToken(token, BEFORE, SECRET, ORIGIN, 1001)).toBe(true);
    expect(verifyResetToken(token, BEFORE, SECRET, ORIGIN, 1000 + PASSWORD_RESET_TTL_MS)).toBe(false);
    expect(verifyResetToken(token, AFTER, SECRET, ORIGIN, 1001)).toBe(false);
    expect(verifyResetToken(token, BEFORE, 'different-secret', ORIGIN, 1001)).toBe(false);
    expect(verifyResetToken(token, BEFORE, SECRET, 'https://other.example.test', 1001)).toBe(false);
    const [payload, mac] = token.split('.');
    const edited = Buffer.from(JSON.stringify({ ...resetClaims(token, ORIGIN, 1000), userId: 99 })).toString('base64url');
    expect(verifyResetToken(`${edited}.${mac}`, BEFORE, SECRET, ORIGIN, 1001)).toBe(false);
    expect(verifyResetToken(`${payload}.invalid`, BEFORE, SECRET, ORIGIN, 1001)).toBe(false);
    expect(makeResetToken(42, BEFORE, SECRET, ORIGIN, 1000)).not.toBe(token);
  });

  it.each([undefined, null, {}, '', 'broken', 'a.b.c', 'x'.repeat(2049), 'a.!'])('refuses malformed tokens: %j', (token) => {
    expect(resetClaims(token, ORIGIN)).toBeNull();
  });

  it.each([
    undefined,
    '',
    'http://nudge.example.test',
    'javascript:alert(1)',
    'capacitor://localhost',
    'https://rep:secret@example.test',
    'https://nudge.example.test/?next=elsewhere',
    'https://nudge.example.test/#fragment',
    'https://nudge.example.test/path',
  ])('refuses unsafe or ambiguous public origins: %s', (origin) => {
    expect(resetOrigin(origin)).toBeNull();
  });

  it('allows HTTPS and HTTP loopback for local development', () => {
    expect(resetOrigin(ORIGIN)).toBe(ORIGIN);
    expect(resetOrigin('http://localhost:4004')).toBe('http://localhost:4004');
    expect(resetOrigin('http://127.0.0.1:4004')).toBe('http://127.0.0.1:4004');
    expect(credentialTag(null, SECRET)).not.toBe(credentialTag('', SECRET));
  });
});

describe('completing a password reset', () => {
  it('checks a link without consuming it and writes a Django-compatible hash once', async () => {
    const { service, token, complete, row, updates, forgetUser } = setup();
    await service.check(token);
    await service.check(token);
    expect(updates).toHaveLength(0);
    await complete();
    expect(row.password).toMatch(/^argon2\$argon2id\$/);
    expect(await verifyPassword(row.password, AFTER)).toBe(true);
    expect(await verifyPassword(row.password, BEFORE)).toBe(false);
    expect(updates).toHaveLength(1);
    expect(updates[0].text).toContain('user_id = @userId AND active_ind = 1');
    expect(updates[0].text).toContain('is_pass_changed = 1');
    expect(updates[0].text).toContain('CONVERT(varbinary(510)');
    expect(updates[0].text).not.toContain(AFTER);
    expect(updates[0].values.get('previousPassword')).toBe(BEFORE);
    expect(forgetUser).toHaveBeenCalledWith(42, 'sql');
    await expect(service.check(token)).rejects.toThrow(PASSWORD_RESET_INVALID);
    await expect(complete()).rejects.toThrow(PASSWORD_RESET_INVALID);
    expect(updates).toHaveLength(1);
  });

  it('allows exactly one of two concurrent completions to update the credential', async () => {
    const { complete, updates } = setup();
    const outcomes = await Promise.allSettled([complete(), complete()]);
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter((result) => result.status === 'rejected')).toHaveLength(1);
    expect(updates.filter((update) => update.values.get('previousPassword') === BEFORE).length).toBeGreaterThan(0);
  });

  it('keeps a link usable after a validation error', async () => {
    const { complete, service, token, updates } = setup();
    await expect(complete({ confirmPassword: 'different' })).rejects.toThrow('do not match');
    await expect(complete({ newPassword: '', confirmPassword: '' })).rejects.toThrow('at least 6');
    await expect(complete({ newPassword: 'short', confirmPassword: 'short' })).rejects.toThrow('at least 6');
    await expect(complete({ newPassword: BEFORE, confirmPassword: BEFORE })).rejects.toThrow('different');
    expect(updates).toHaveLength(0);
    await service.check(token);
    await complete();
  });

  it.each(['six123', 'A'.repeat(160)])(
    'accepts the existing login minimum and passwords beyond 128 characters (%#. case)',
    async (password) => {
      const { complete, row } = setup();
      await complete({ newPassword: password, confirmPassword: password });
      expect(await verifyPassword(row.password, password)).toBe(true);
    },
  );

  it('rejects deactivated accounts, expired links, changed credentials and forged links without updating', async () => {
    const first = setup();
    first.deactivate();
    await expect(first.complete()).rejects.toThrow(PASSWORD_RESET_INVALID);
    expect(first.updates).toHaveLength(0);
    const second = setup();
    second.row.password = 'Changed elsewhere';
    await expect(second.complete()).rejects.toThrow(PASSWORD_RESET_INVALID);
    const third = setup();
    await expect(third.complete({ token: makeResetToken(42, BEFORE, SECRET, ORIGIN, Date.now() - PASSWORD_RESET_TTL_MS) })).rejects.toThrow(
      PASSWORD_RESET_INVALID,
    );
    await expect(third.complete({ token: 'forged.token' })).rejects.toThrow(PASSWORD_RESET_INVALID);
    expect(third.updates).toHaveLength(0);
  });

  it('reports write failures and leaves the existing password intact', async () => {
    const { directory, complete, row } = setup();
    vi.spyOn(directory, 'resetPassword').mockRejectedValue(new Error('private database details'));
    await expect(complete()).rejects.toThrow(PASSWORD_RESET_UNAVAILABLE);
    expect(row.password).toBe(BEFORE);
  });

  it('does not query the directory when the public URL or signing secret is missing', async () => {
    const { directory, token } = setup();
    const query = vi.spyOn(directory, 'passwordResetUser');
    await expect(new PasswordResetService(directory, { ...config, publicUrl: '' }).check(token)).rejects.toThrow(
      PASSWORD_RESET_UNAVAILABLE,
    );
    await expect(new PasswordResetService(directory, { ...config, secret: '' }).check(token)).rejects.toThrow(PASSWORD_RESET_UNAVAILABLE);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('sessions after a password reset', () => {
  it('binds real SQL sign-ins and scope refreshes to the current stored credential', async () => {
    let password = BEFORE;
    const query = vi.fn(async (text: string) => {
      if (text.includes('SELECT rev_feed')) return { recordset: [{ active_ind: 1, rev_feed: 1 }] };
      if (text.includes('AS n FROM')) return { recordset: [{ n: 1 }] };
      if (text.includes('LEFT JOIN dbo.NudgeRevenueTable')) return { recordset: [] };
      if (text.includes('FROM dbo.MainUserCust')) return { recordset: [{ cust_id: 7 }] };
      return { recordset: [{ ...user, password, role: 'R' }] };
    });
    const pool = { connected: true, request: () => ({ input: vi.fn().mockReturnThis(), query }) };
    const directory = new SqlUserDirectory(cfg, pool as unknown as sql.ConnectionPool, SECRET);
    const signedIn = (await directory.authenticate(user.username, BEFORE))!;
    expect(signedIn.credential).toBe(credentialTag(BEFORE, SECRET));
    expect(JSON.stringify(signedIn)).not.toContain(BEFORE);
    expect(await directory.scopeFor(signedIn, 1004)).toMatchObject({ custIds: [7] });
    password = AFTER;
    query.mockClear();
    expect(await directory.scopeFor(signedIn, 1004)).toBeNull();
    expect(query).toHaveBeenCalledTimes(1);
    expect(await directory.scopeFor({ ...signedIn, credential: undefined }, 1004)).toBeNull();
    expect(await directory.scopeFor({ ...signedIn, credential: credentialTag(AFTER, SECRET) }, 1004)).not.toBeNull();
  });

  it('separates old/new credential caches and rejects old credentials after reset or scope expiry', async () => {
    let current = credentialTag(BEFORE, SECRET);
    const scope = { tenantId: '1004', userId: '42', displayName: 'Test Rep', roles: ['rep'], custIds: [7], allowedCategories: [] };
    const directory = {
      name: 'sql',
      authenticate: async () => null,
      scopeFor: async (user: { credential?: string }) => (user.credential === current ? scope : null),
    };
    const verifier = new SessionTokenVerifier(directory, SECRET);
    let now = Date.now();
    verifier.now = () => now;
    const claims = {
      userId: 42,
      username: 'rep@example.test',
      displayName: 'Test Rep',
      roles: ['rep'],
      directory: 'sql',
      entityId: 1004,
      issuedAt: now,
      expiresAt: now + 86400000,
      credential: current,
    };
    const old = mintSessionToken(claims, SECRET);
    expect(await verifier.verify(old)).not.toBeNull();
    current = credentialTag(AFTER, SECRET);
    const fresh = mintSessionToken({ ...claims, credential: current }, SECRET);
    expect(await verifier.verify(fresh)).not.toBeNull();
    verifier.forgetUser(42, 'sql');
    expect(await verifier.verify(old)).toBeNull();
    expect(await verifier.verify(fresh)).not.toBeNull();
    const legacy = mintSessionToken({ ...claims, credential: undefined }, SECRET);
    expect(await verifier.verify(legacy)).toBeNull();
    now += SCOPE_TTL_MS + 1;
    expect(await verifier.verify(old)).toBeNull();
  });
});
