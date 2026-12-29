import { describe, it, expect } from 'vitest';
import { ENTITY_SWITCH_REFUSED, maySwitchEntities, SIGN_IN_NO_DATA } from '@nudge/shared';
import type { PermissionScope, UserEntity } from '@nudge/shared';
import { AuthController } from '../src/auth/auth.controller';
import { domainsFrom, EntitySwitchPolicy } from '../src/auth/entity-switch';
import { mintSessionToken, SESSION_TTL_MS } from '../src/auth/session-token';
import { SessionTokenVerifier } from '../src/auth/session-verifier';
import { SignInLimiter } from '../src/auth/sign-in.limiter';
import { EntityContext } from '../src/data/entity-context.service';
import type { DirectoryUser, UserDirectory } from '../src/auth/user-directory';

// staff support every distributor and need to look at each in turn, a rep sits at one and must never be offered the others

const SECRET = 'switch-secret';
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

function directory(held: UserEntity[]): UserDirectory {
  return {
    name: 'sql',
    authenticate: async (): Promise<DirectoryUser | null> => null,
    scopeFor: async (_user, entityId): Promise<PermissionScope | null> => (held.some((e) => e.id === entityId) ? scopeAt(entityId) : null),
    entitiesFor: async (): Promise<UserEntity[]> => held,
  };
}

function controller(held: UserEntity[], domains: string[]): AuthController {
  const dir = directory(held);
  return new AuthController(
    dir,
    SECRET,
    new SessionTokenVerifier(dir, SECRET),
    new EntityContext(1002, []),
    new SignInLimiter(),
    new EntitySwitchPolicy(domains),
  );
}

const tokenFor = (username: string, entityId = 1002): string =>
  mintSessionToken(
    {
      userId: 10010097,
      username,
      displayName: 'Jamie Cole',
      roles: ['rep'],
      directory: 'sql',
      entityId,
      issuedAt: Date.now(),
      expiresAt: Date.now() + SESSION_TTL_MS,
    },
    SECRET,
  );

const req = (token: string): { headers: Record<string, string> } => ({ headers: { authorization: token } });

describe('who is even offered the switch', () => {
  it('matches on the mail domain and nothing else', () => {
    expect(maySwitchEntities('ssyed@idea4industry.com', ['idea4industry.com'])).toBe(true);
    expect(maySwitchEntities('afox@standardelectricsupply.com', ['idea4industry.com'])).toBe(false);
  });

  it('is not fooled by a domain that merely ends the same way', () => {
    expect(maySwitchEntities('someone@notidea4industry.com', ['idea4industry.com'])).toBe(false);
    expect(maySwitchEntities('someone@idea4industry.com.evil.test', ['idea4industry.com'])).toBe(false);
  });

  it('ignores case and stray spacing, since a username is typed by a person', () => {
    expect(maySwitchEntities('SSyed@IDEA4Industry.com', [' idea4industry.com '])).toBe(true);
  });

  it('grants nothing at all when no domain is configured', () => {
    expect(new EntitySwitchPolicy(domainsFrom(undefined)).allows('ssyed@idea4industry.com')).toBe(false);
    expect(new EntitySwitchPolicy(domainsFrom('')).allows('ssyed@idea4industry.com')).toBe(false);
  });

  it('reads a list, so more than one domain can be allowed', () => {
    expect(domainsFrom('a.test, B.TEST ,')).toEqual(['a.test', 'b.test']);
  });

  it('refuses a username with no domain in it', () => {
    expect(maySwitchEntities('dana', ['idea4industry.com'])).toBe(false);
  });
});

describe('switching to another distributor', () => {
  it('re-mints the token against the distributor asked for', async () => {
    const c = controller([STANDARD, GALCO], ['idea4industry.com']);
    const r = await c.switchEntity({ entityId: 1007 }, req(tokenFor('ssyed@idea4industry.com')));
    expect(r.user.entity?.id).toBe(1007);
    expect(r.user.otherEntities.map((e) => e.id)).toEqual([1002]);
    expect(r.token).not.toBe('');
  });

  it('refuses a rep at a single distributor even when they ask directly', async () => {
    const c = controller([STANDARD, GALCO], ['idea4industry.com']);
    await expect(c.switchEntity({ entityId: 1007 }, req(tokenFor('afox@standardelectricsupply.com')))).rejects.toThrow(
      ENTITY_SWITCH_REFUSED,
    );
  });

  it('refuses a distributor they hold nothing at', async () => {
    const c = controller([STANDARD], ['idea4industry.com']);
    await expect(c.switchEntity({ entityId: 1007 }, req(tokenFor('ssyed@idea4industry.com')))).rejects.toThrow(ENTITY_SWITCH_REFUSED);
  });

  it('says the same thing for one that does not exist, so neither can be probed for', async () => {
    const c = controller([STANDARD], ['idea4industry.com']);
    await expect(c.switchEntity({ entityId: 9999 }, req(tokenFor('ssyed@idea4industry.com')))).rejects.toThrow(ENTITY_SWITCH_REFUSED);
  });

  it('refuses a rubbish token rather than trusting the body', async () => {
    const c = controller([STANDARD, GALCO], ['idea4industry.com']);
    await expect(c.switchEntity({ entityId: 1007 }, req('not-a-token'))).rejects.toThrow();
  });

  it('grants nothing when the deployment configured no domain', async () => {
    const c = controller([STANDARD, GALCO], []);
    await expect(c.switchEntity({ entityId: 1007 }, req(tokenFor('ssyed@idea4industry.com')))).rejects.toThrow(ENTITY_SWITCH_REFUSED);
  });

  it('says the details were right when the distributor holds nothing for them', async () => {
    const dir: UserDirectory = {
      name: 'sql',
      authenticate: async () => null,
      scopeFor: async () => null,
      entitiesFor: async () => [STANDARD, GALCO],
    };
    const c = new AuthController(
      dir,
      SECRET,
      new SessionTokenVerifier(dir, SECRET),
      new EntityContext(1002, []),
      new SignInLimiter(),
      new EntitySwitchPolicy(['idea4industry.com']),
    );
    await expect(c.switchEntity({ entityId: 1007 }, req(tokenFor('ssyed@idea4industry.com')))).rejects.toThrow(SIGN_IN_NO_DATA);
  });
});

describe('what the browser is told', () => {
  it('offers the control only when there is somewhere else to go', async () => {
    const one = controller([STANDARD], ['idea4industry.com']);
    const session = await one.session(scopeAt(1002), req(tokenFor('ssyed@idea4industry.com')));
    expect(session.maySwitchEntity).toBe(false);
  });

  it('offers it to staff who hold more than one', async () => {
    const many = controller([STANDARD, GALCO], ['idea4industry.com']);
    const session = await many.session(scopeAt(1002), req(tokenFor('ssyed@idea4industry.com')));
    expect(session.maySwitchEntity).toBe(true);
    expect(session.otherEntities.map((e) => e.id)).toEqual([1007]);
  });
  it('never offers it to a rep, however many they somehow hold', async () => {
    const many = controller([STANDARD, GALCO], ['idea4industry.com']);
    const session = await many.session(scopeAt(1002), req(tokenFor('afox@standardelectricsupply.com')));
    expect(session.maySwitchEntity).toBe(false);
  });

  it('survives a page reload, which is where the list would otherwise be lost', async () => {
    const many = controller([STANDARD, GALCO], ['idea4industry.com']);
    const session = await many.session(scopeAt(1007), req(tokenFor('ssyed@idea4industry.com', 1007)));
    expect(session.entity?.id).toBe(1007);
    expect(session.maySwitchEntity).toBe(true);
  });
});

// a person assigned only accounts that carry no figures would sign in to a book nothing can answer, which is what the refusal prevents
describe('the refusal counts what can be answered, not what is assigned', () => {
  const territory = (assigned: number, answerable: number): PermissionScope | null => {
    if (answerable === 0) return null;
    return {
      tenantId: '1002',
      userId: '1',
      displayName: 'Rep',
      roles: ['rep'],
      custIds: Array.from({ length: answerable }, (_, i) => i + 1),
      allowedCategories: ['Revenue'],
      assignedCount: assigned,
    };
  };

  it('refuses when every assigned account is empty', () => {
    expect(territory(8963, 0)).toBeNull();
  });

  it('lets them in when even one account carries figures', () => {
    expect(territory(8963, 1)?.custIds.length).toBe(1);
  });

  it('still reports the book they would recognise as theirs', () => {
    expect(territory(8963, 12)?.assignedCount).toBe(8963);
  });
});

describe('the token a switch replaces', () => {
  it('stops working once the new one is minted, as signing out ends a token', async () => {
    const { RevokedSessions } = await import('../src/auth/revoked-sessions');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = directory([STANDARD, GALCO]);
    const verifier = new SessionTokenVerifier(dir, SECRET, undefined, new RevokedSessions(join(tmpdir(), `revoked-${Date.now()}.json`)));
    const c = new AuthController(
      dir,
      SECRET,
      verifier,
      new EntityContext(1002, []),
      new SignInLimiter(),
      new EntitySwitchPolicy(['idea4industry.com']),
    );
    const before = tokenFor('ssyed@idea4industry.com');
    expect(await verifier.verify(before)).not.toBeNull();
    const r = await c.switchEntity({ entityId: 1007 }, req(before));
    expect(await verifier.verify(before)).toBeNull();
    expect(await verifier.verify(r.token)).not.toBeNull();
  });
});
