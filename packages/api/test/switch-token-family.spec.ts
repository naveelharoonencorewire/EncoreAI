import { describe, it, expect } from 'vitest';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PermissionScope, UserEntity } from '@nudge/shared';
import { AuthController } from '../src/auth/auth.controller';
import { EntitySwitchPolicy } from '../src/auth/entity-switch';
import { PUBLIC_ROUTE } from '../src/auth/public.decorator';
import { RevokedSessions } from '../src/auth/revoked-sessions';
import { mintSessionToken, SESSION_TTL_MS } from '../src/auth/session-token';
import { SessionTokenVerifier } from '../src/auth/session-verifier';
import { SignInLimiter } from '../src/auth/sign-in.limiter';
import { EntityContext } from '../src/data/entity-context.service';
import type { DirectoryUser, UserDirectory } from '../src/auth/user-directory';

// signing out ends the tokens a switch minted from the one signed out, so a tab closed mid-switch leaves nothing live on the server

const SECRET = 'family-secret';
const STANDARD: UserEntity = { id: 1002, name: 'Standard Electric', accounts: 4341 };
const GALCO: UserEntity = { id: 1007, name: 'Galco', accounts: 23563 };

const scopeAt = (entityId: number): PermissionScope => ({
  tenantId: String(entityId),
  userId: '10010097',
  displayName: 'Jamie Cole',
  roles: ['rep'],
  custIds: [1, 2],
  allowedCategories: ['Revenue'],
  assignedCount: 2,
});

function setUp(gate?: Promise<void>): { c: AuthController; verifier: SessionTokenVerifier } {
  const dir: UserDirectory = {
    name: 'sql',
    authenticate: async (): Promise<DirectoryUser | null> => null,
    scopeFor: async (_user, entityId): Promise<PermissionScope | null> => {
      await gate;
      return scopeAt(entityId);
    },
    entitiesFor: async (): Promise<UserEntity[]> => [STANDARD, GALCO],
  };
  const verifier = new SessionTokenVerifier(
    dir,
    SECRET,
    undefined,
    new RevokedSessions(join(tmpdir(), `revoked-family-${Date.now()}-${Math.random()}.json`)),
  );
  const c = new AuthController(
    dir,
    SECRET,
    verifier,
    new EntityContext(1002, []),
    new SignInLimiter(),
    new EntitySwitchPolicy(['idea4industry.com']),
  );
  return { c, verifier };
}

const tokenFor = (userId = 10010097): string =>
  mintSessionToken(
    {
      userId,
      username: 'ssyed@idea4industry.com',
      displayName: 'Jamie Cole',
      roles: ['rep'],
      directory: 'sql',
      entityId: 1002,
      issuedAt: Date.now(),
      expiresAt: Date.now() + SESSION_TTL_MS,
    },
    SECRET,
  );

const req = (token: string): { headers: Record<string, string> } => ({ headers: { authorization: token } });

describe('the tokens a switch mints from a signed out one', () => {
  it('end when the token they replaced is signed out', async () => {
    const { c, verifier } = setUp();
    const before = tokenFor();
    const once = await c.switchEntity({ entityId: 1007 }, req(before));
    const twice = await c.switchEntity({ entityId: 1002 }, req(once.token));
    expect(await verifier.verify(twice.token)).not.toBeNull();
    c.signOut(before);
    expect(await verifier.verify(once.token)).toBeNull();
    expect(await verifier.verify(twice.token)).toBeNull();
  });

  it('are never minted when the sign-out lands while the switch is reading', async () => {
    let open = (): void => undefined;
    const { c, verifier } = setUp(new Promise<void>((r) => (open = r)));
    const before = tokenFor();
    const switching = c.switchEntity({ entityId: 1007 }, req(before));
    c.signOut(before);
    open();
    await expect(switching).rejects.toThrow();
    expect(await verifier.verify(before)).toBeNull();
  });

  it('leave a token nobody switched from alone', async () => {
    const { c, verifier } = setUp();
    const other = tokenFor(10010098);
    const before = tokenFor();
    await c.switchEntity({ entityId: 1007 }, req(before));
    expect(await verifier.verify(other)).not.toBeNull();
  });

  it('can still be ended with the replaced token, which the guard would refuse, because sign-out is open', () => {
    expect(Reflect.getMetadata(PUBLIC_ROUTE, AuthController.prototype.signOut)).toBe(true);
  });
});
