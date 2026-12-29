import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RevokedSessions } from '../src/auth/revoked-sessions';
import { SessionTokenVerifier } from '../src/auth/session-verifier';
import { DemoUserDirectory } from '../src/auth/user-directory';
import { mintSessionToken } from '../src/auth/session-token';

// signing out used to clear the browser alone, and the token went on working for the rest of its week

const SECRET = 'a-secret-long-enough-for-the-check';

function token(expiresAt = Date.now() + 60_000): string {
  return mintSessionToken(
    { userId: 1, username: 'priya', displayName: 'Priya', roles: ['rep'], entityId: 1001, directory: 'demo', issuedAt: 0, expiresAt },
    SECRET,
  );
}

let dir = '';
let file = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nudge-revoked-'));
  file = join(dir, 'revoked-sessions.json');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('a signed out session', () => {
  it('is refused from the moment it is signed out, and a fresh sign in is not', async () => {
    const verifier = new SessionTokenVerifier(new DemoUserDirectory('nudge'), SECRET, undefined, new RevokedSessions(file));
    const mine = token();
    const other = token(Date.now() + 120_000);
    expect(await verifier.verify(mine)).not.toBeNull();
    expect(verifier.revoke(`Bearer ${mine}`)).toBe(true);
    expect(await verifier.verify(mine)).toBeNull();
    expect(await verifier.verify(`Bearer ${mine}`)).toBeNull();
    expect(await verifier.verify(other)).not.toBeNull();
  });

  it('stays refused after a restart, since the list is read back from its file', async () => {
    const mine = token();
    new SessionTokenVerifier(new DemoUserDirectory('nudge'), SECRET, undefined, new RevokedSessions(file)).revoke(mine);
    const restarted = new SessionTokenVerifier(new DemoUserDirectory('nudge'), SECRET, undefined, new RevokedSessions(file));
    expect(await restarted.verify(mine)).toBeNull();
  });

  it('keeps no credential in the file, only a hash and when it would have expired', () => {
    const mine = token();
    new RevokedSessions(file).revoke(mine, Date.now() + 60_000);
    const written = readFileSync(file, 'utf8');
    expect(written).not.toContain(mine.split('.')[1]);
    expect(written).not.toContain('priya');
  });

  it('forgets a token once it would have expired anyway', () => {
    const held = new RevokedSessions(file);
    let now = 1_000;
    held.now = () => now;
    held.revoke('some-token', 5_000);
    expect(held.has('some-token')).toBe(true);
    now = 5_000;
    expect(held.has('some-token')).toBe(false);
  });

  it('refuses to revoke something that is not a live token of ours', () => {
    const verifier = new SessionTokenVerifier(new DemoUserDirectory('nudge'), SECRET, undefined, new RevokedSessions(file));
    expect(verifier.revoke('not-a-token')).toBe(false);
    expect(verifier.revoke(undefined)).toBe(false);
  });

  it('starts empty on a damaged file rather than failing to boot', () => {
    writeFileSync(file, '{ not json');
    expect(() => new RevokedSessions(file)).not.toThrow();
  });
});
