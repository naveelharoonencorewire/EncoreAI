import { describe, it, expect } from 'vitest';
import type { PermissionScope, UserEntity } from '@nudge/shared';
import { CompositeUserDirectory, DemoUserDirectory } from '../src/auth/user-directory';
import type { DirectoryUser, UserDirectory } from '../src/auth/user-directory';
import { mintSessionToken } from '../src/auth/session-token';
import type { SessionClaims } from '../src/auth/session-token';
import { SessionTokenVerifier, SCOPE_TTL_MS } from '../src/auth/session-verifier';

// a demo rep carrying user id 1 would be handed real user 1's whole book if the SQL directory were asked first

const SECRET = 'a-secret-long-enough-for-the-check';

// a stand-in for their user table holding exactly the collision: an active user 1 who holds a big book
function sqlDirectory(): UserDirectory & { asked: number[] } {
  const wholeBook: PermissionScope = {
    tenantId: '1002',
    userId: '1',
    displayName: 'Real User One',
    roles: ['rep', 'admin'],
    custIds: Array.from({ length: 4341 }, (_, i) => i + 1),
    allowedCategories: ['Revenue', 'Operations', 'Pricing', 'Trending', 'Monthly', 'Briefing', 'Inventory'],
  };
  const held: UserEntity[] = [
    { id: 1002, name: 'Standard', accounts: 4341 },
    { id: 1007, name: 'Elsewhere', accounts: 43047 },
  ];
  const dir = {
    name: 'sql',
    asked: [] as number[],
    authenticate: async (username: string): Promise<DirectoryUser | null> =>
      username === 'one@example.test' ? { userId: 1, username, displayName: 'Real User One', roles: ['rep'], directory: 'sql' } : null,
    scopeFor: async (user: DirectoryUser): Promise<PermissionScope | null> => {
      dir.asked.push(user.userId);
      return user.directory === 'sql' && user.userId === 1 ? wholeBook : null;
    },
    entitiesFor: async (user: DirectoryUser): Promise<UserEntity[]> => (user.directory === 'sql' && user.userId === 1 ? held : []),
  };
  return dir;
}

const claimsFor = (user: DirectoryUser, over: Partial<SessionClaims> = {}): SessionClaims => ({
  userId: user.userId,
  username: user.username,
  displayName: user.displayName,
  roles: user.roles,
  directory: user.directory,
  entityId: 1002,
  issuedAt: 1_000,
  expiresAt: 2_000_000,
  ...over,
});

describe('a demo login can never be read as a real user with the same number', () => {
  it('gives the demo reps ids no user table row can carry', async () => {
    const demo = new DemoUserDirectory('nudge');
    const priya = await demo.authenticate('priya', 'nudge');
    expect(priya?.userId).toBeLessThan(0);
    expect(priya?.directory).toBe('demo');
  });

  it('asks the directory that signed the person in, and no other, for their book', async () => {
    const sql = sqlDirectory();
    const both = new CompositeUserDirectory([sql, new DemoUserDirectory('nudge')]);
    const priya = (await both.authenticate('priya', 'nudge'))!;
    const scope = await both.scopeFor(priya, 1002);
    // the two accounts the offline login was written with, not the 4,341 the real user holds
    expect(scope?.custIds).toEqual([1, 165]);
    expect(scope?.allowedCategories).not.toContain('Pricing');
    expect(sql.asked).toEqual([]);
    expect(await both.entitiesFor(priya)).toEqual([]);
  });

  it('still hands a real user their real book through the same composite', async () => {
    const sql = sqlDirectory();
    const both = new CompositeUserDirectory([sql, new DemoUserDirectory('nudge')]);
    const one = (await both.authenticate('one@example.test', 'whatever'))!;
    expect((await both.scopeFor(one, 1002))?.custIds).toHaveLength(4341);
    expect((await both.entitiesFor(one)).map((e) => e.id)).toEqual([1002, 1007]);
  });

  it('refuses a real-directory user who happens to carry a demo name', async () => {
    const demo = new DemoUserDirectory('nudge');
    const impostor: DirectoryUser = { userId: 7, username: 'priya', displayName: 'x', roles: [], directory: 'sql' };
    expect(await demo.scopeFor(impostor, 1002)).toBeNull();
  });

  it('refuses a token minted before directories were named when more than one is configured', async () => {
    const both = new CompositeUserDirectory([sqlDirectory(), new DemoUserDirectory('nudge')]);
    const old: DirectoryUser = {
      userId: 1,
      username: 'priya',
      displayName: 'Priya',
      roles: ['rep'],
      directory: undefined as unknown as string,
    };
    // it names nobody's directory, and the one answer that must not be given is the real user's book
    expect(await both.scopeFor(old, 1002)).toBeNull();
  });

  it('keeps the namespace across a scope refresh', async () => {
    const sql = sqlDirectory();
    const both = new CompositeUserDirectory([sql, new DemoUserDirectory('nudge')]);
    const priya = (await both.authenticate('priya', 'nudge'))!;
    const v = new SessionTokenVerifier(both, SECRET);
    let clock = 1_500;
    v.now = () => clock;
    const token = mintSessionToken(claimsFor(priya), SECRET);
    expect((await v.verify(token))?.custIds).toEqual([1, 165]);
    clock += SCOPE_TTL_MS + 1;
    expect((await v.verify(token))?.custIds).toEqual([1, 165]);
    expect(sql.asked).toEqual([]);
  });
});

describe('a warm scope cache cannot answer for a token it was not filled by', () => {
  // keyed by number and entity alone, a cache warmed by real user 1 would hand their book to a legacy demo token, built here with no directory
  const legacyPriya = (): SessionClaims =>
    ({
      userId: 1,
      username: 'priya',
      displayName: 'Priya',
      roles: ['rep'],
      entityId: 1002,
      issuedAt: 1_000,
      expiresAt: 2_000_000,
    }) as SessionClaims;

  it('refuses a legacy token after a real user with the same number has warmed the cache', async () => {
    const sql = sqlDirectory();
    const both = new CompositeUserDirectory([sql, new DemoUserDirectory('nudge')]);
    const v = new SessionTokenVerifier(both, SECRET);
    v.now = () => 1_500;
    const one = (await both.authenticate('one@example.test', 'whatever'))!;
    expect((await v.verify(mintSessionToken(claimsFor(one), SECRET)))?.custIds).toHaveLength(4341);
    expect(await v.verify(mintSessionToken(legacyPriya(), SECRET))).toBeNull();
  });

  it('refuses a legacy token after remember() has warmed the cache for the same number', async () => {
    const sql = sqlDirectory();
    const both = new CompositeUserDirectory([sql, new DemoUserDirectory('nudge')]);
    const v = new SessionTokenVerifier(both, SECRET);
    v.now = () => 1_500;
    const one = (await both.authenticate('one@example.test', 'whatever'))!;
    const scope = (await both.scopeFor(one, 1002))!;
    v.remember(claimsFor(one), 1002, scope);
    expect(await v.verify(mintSessionToken(legacyPriya(), SECRET))).toBeNull();
    // and the real user still reads from the entry that was remembered for them
    expect(sql.asked).toHaveLength(1);
    expect((await v.verify(mintSessionToken(claimsFor(one), SECRET)))?.custIds).toHaveLength(4341);
    expect(sql.asked).toHaveLength(1);
  });

  // switching the demo directory off leaves the SQL one alone, and a legacy demo token carrying user id 1 must not become user 1 then
  it('still refuses the legacy demo token once the demo directory is switched off', async () => {
    const legacy = mintSessionToken(legacyPriya(), SECRET);
    const both = new SessionTokenVerifier(new CompositeUserDirectory([sqlDirectory(), new DemoUserDirectory('nudge')]), SECRET);
    both.now = () => 1_500;
    expect(await both.verify(legacy)).toBeNull();
    const sqlOnly = sqlDirectory();
    const alone = new SessionTokenVerifier(sqlOnly, SECRET);
    alone.now = () => 1_500;
    expect(await alone.verify(legacy)).toBeNull();
    // and refused before any directory was asked, since the token itself does not parse
    expect(sqlOnly.asked).toEqual([]);
  });

  it('refuses a legacy token for a real user too, so they sign in once and get a named one', async () => {
    const sql = sqlDirectory();
    const v = new SessionTokenVerifier(sql, SECRET);
    v.now = () => 1_500;
    const legacyOne: SessionClaims = { ...legacyPriya(), username: 'one@example.test' };
    expect(await v.verify(mintSessionToken(legacyOne, SECRET))).toBeNull();
    const named = (await sql.authenticate('one@example.test', 'whatever'))!;
    expect((await v.verify(mintSessionToken(claimsFor(named), SECRET)))?.custIds).toHaveLength(4341);
  });
});
