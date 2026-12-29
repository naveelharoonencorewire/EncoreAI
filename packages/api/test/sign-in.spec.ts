import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { hash } from '@node-rs/argon2';
import type { PermissionScope } from '@nudge/shared';
import { credentialShape, toPhc, verifyPassword } from '../src/auth/password';
import { mintSessionToken, readSessionToken, sessionSecret, SESSION_TTL_MS } from '../src/auth/session-token';
import type { SessionClaims } from '../src/auth/session-token';
import { SessionTokenVerifier, SCOPE_TTL_MS } from '../src/auth/session-verifier';
import { SignInLimiter } from '../src/auth/sign-in.limiter';
import { CompositeUserDirectory, DemoUserDirectory } from '../src/auth/user-directory';
import type { DirectoryUser, UserDirectory } from '../src/auth/user-directory';
import { rolesFor } from '../src/auth/sql-user-directory';
import { pickEntity } from '../src/auth/auth.controller';
import { AuthGuard } from '../src/auth/auth.guard';

const SECRET = 'a-secret-long-enough-for-the-check';

const claims = (over: Partial<SessionClaims> = {}): SessionClaims => ({
  userId: 42,
  username: 'rep@example.test',
  displayName: 'A Rep',
  roles: ['rep'],
  directory: 'counting',
  entityId: 1002,
  issuedAt: 1_000,
  expiresAt: 2_000_000,
  ...over,
});

// their user table holds three different things under one column name, and only one of them is a hash
describe('the credential shapes their table actually holds', () => {
  it('reads a hash written by their web app', () => {
    const django = 'argon2$argon2id$v=19$m=102400,t=2,p=8$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNo';
    expect(credentialShape(django)).toBe('argon2');
  });

  it('reads the shared default as plaintext rather than a broken hash', () => {
    expect(credentialShape('Whisper1')).toBe('plaintext');
  });

  it('reads an empty column as empty, whitespace included', () => {
    expect(credentialShape('')).toBe('empty');
    expect(credentialShape('   ')).toBe('empty');
    expect(credentialShape(null)).toBe('empty');
  });
});

describe('verifying a password', () => {
  // their prefix REPLACES the leading dollar and does not sit in front of it, and a hash built any other way parses when theirs does not
  const asStored = (phc: string): string => `argon2${phc}`;

  it('restores the leading dollar their prefix stands in for', () => {
    expect(toPhc('argon2$argon2id$v=19$m=1,t=1,p=1$c2FsdA$aGFzaA')).toBe('$argon2id$v=19$m=1,t=1,p=1$c2FsdA$aGFzaA');
    expect(toPhc('$argon2id$v=19$m=1,t=1,p=1$c2FsdA$aGFzaA')).toBe('$argon2id$v=19$m=1,t=1,p=1$c2FsdA$aGFzaA');
  });

  it('accepts a hash in the shape their column actually holds', async () => {
    // hashed with their exact parameters and reassembled their way, since a hash built the obvious way hides the prefix fault
    const phc = await hash('correct horse', { memoryCost: 102_400, timeCost: 2, parallelism: 8 });
    expect(asStored(phc).startsWith('argon2$argon2id$v=19$')).toBe(true);
    expect(await verifyPassword(asStored(phc), 'correct horse')).toBe(true);
    expect(await verifyPassword(asStored(phc), 'wrong horse')).toBe(false);
  });

  it('accepts a bare PHC string too, in case a row was written without the prefix', async () => {
    const phc = await hash('correct horse', { memoryCost: 102_400, timeCost: 2, parallelism: 8 });
    expect(await verifyPassword(phc, 'correct horse')).toBe(true);
  });

  // the ruling that overturned the original design, which is why it is written as a test
  it('accepts the shared plaintext default, because refusing it would lock out every rep who still holds one', async () => {
    expect(await verifyPassword('Whisper1', 'Whisper1')).toBe(true);
    expect(await verifyPassword('Whisper1', 'whisper1')).toBe(false);
  });

  it('refuses an empty stored value against an empty submission, which would otherwise be a way in with nothing typed', async () => {
    expect(await verifyPassword('', '')).toBe(false);
    expect(await verifyPassword('', 'anything')).toBe(false);
    expect(await verifyPassword(null, '')).toBe(false);
  });

  it('refuses an empty submission against a real hash', async () => {
    const phc = await hash('correct horse', { memoryCost: 102_400, timeCost: 2, parallelism: 8 });
    expect(await verifyPassword(asStored(phc), '')).toBe(false);
  });

  it('refuses rather than throwing when the stored hash is malformed', async () => {
    expect(await verifyPassword('argon2$not-a-hash', 'anything')).toBe(false);
  });

  // a length-sensitive comparison would say which prefix was right by how long it took
  it('compares the plaintext case without leaking the stored length', () => {
    const source = readFileSync(join(__dirname, '..', 'src', 'auth', 'password.ts'), 'utf8');
    expect(source).toContain('timingSafeEqual');
    expect(source).not.toMatch(/stored\s*===\s*submitted/);
  });
});

describe('the session token', () => {
  it('round trips the claims it was minted with', () => {
    const read = readSessionToken(mintSessionToken(claims(), SECRET), SECRET, 1_500);
    expect(read?.userId).toBe(42);
    expect(read?.displayName).toBe('A Rep');
    expect(read?.entityId).toBe(1002);
  });

  it('reads a token offered as a bearer header', () => {
    const token = mintSessionToken(claims(), SECRET);
    expect(readSessionToken(`Bearer ${token}`, SECRET, 1_500)?.userId).toBe(42);
  });

  // the whole point of signing it, since the claims decide which accounts come back
  it('refuses a token whose claims were edited', () => {
    const token = mintSessionToken(claims(), SECRET);
    const forged = Buffer.from(JSON.stringify(claims({ userId: 99 })), 'utf8').toString('base64url');
    const tampered = `${forged}.${token.slice(token.indexOf('.') + 1)}`;
    expect(readSessionToken(tampered, SECRET, 1_500)).toBeNull();
  });

  it('refuses a token signed with another key, which is what a second instance would present', () => {
    const token = mintSessionToken(claims(), 'a-different-secret-of-its-own');
    expect(readSessionToken(token, SECRET, 1_500)).toBeNull();
  });

  // the demo and real ids can share numbers, so a token that does not say who vouched for it is not a token
  it('refuses a token that names no directory, whichever directory is configured', () => {
    const unnamed = Buffer.from(JSON.stringify({ ...claims(), directory: undefined }), 'utf8').toString('base64url');
    const signed = mintSessionToken(claims(), SECRET);
    // the signature is over the payload, so the unnamed payload is signed on its own to rule out a signature refusal
    const resigned = mintSessionToken(JSON.parse(Buffer.from(unnamed, 'base64url').toString('utf8')), SECRET);
    expect(signed).not.toBe(resigned);
    expect(readSessionToken(resigned, SECRET, 1_500)).toBeNull();
    expect(readSessionToken(mintSessionToken({ ...claims(), directory: '' }, SECRET), SECRET, 1_500)).toBeNull();
  });

  it('refuses an expired token, and rubbish, without throwing', () => {
    expect(readSessionToken(mintSessionToken(claims(), SECRET), SECRET, 3_000_000)).toBeNull();
    expect(readSessionToken('not-a-token', SECRET, 1_500)).toBeNull();
    expect(readSessionToken('', SECRET, 1_500)).toBeNull();
    expect(readSessionToken(undefined, SECRET, 1_500)).toBeNull();
    expect(readSessionToken('.', SECRET, 1_500)).toBeNull();
  });

  it('lasts long enough that a rep signs in weekly rather than daily', () => {
    expect(SESSION_TTL_MS).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000);
  });

  it('falls back to a generated key rather than an empty one when nothing is configured', () => {
    expect(sessionSecret({} as NodeJS.ProcessEnv).length).toBeGreaterThan(16);
    expect(sessionSecret({ NUDGE_AUTH_SECRET: 'short' } as NodeJS.ProcessEnv)).not.toBe('short');
    expect(sessionSecret({ NUDGE_AUTH_SECRET: SECRET } as NodeJS.ProcessEnv)).toBe(SECRET);
  });
});

describe('the verifier that stands between a token and a scope', () => {
  const scope = (custIds: number[]): PermissionScope => ({
    tenantId: '1002',
    userId: '42',
    displayName: 'A Rep',
    roles: ['rep'],
    custIds,
    allowedCategories: ['Revenue'],
  });

  class CountingDirectory implements UserDirectory {
    readonly name = 'counting';
    calls = 0;
    constructor(private readonly result: PermissionScope | null) {}
    async authenticate(): Promise<DirectoryUser | null> {
      return null;
    }
    async scopeFor(): Promise<PermissionScope | null> {
      this.calls += 1;
      return this.result;
    }
  }

  it('turns a good token into the scope the directory gives it', async () => {
    const dir = new CountingDirectory(scope([1, 2, 3]));
    const v = new SessionTokenVerifier(dir, SECRET);
    v.now = () => 1_500;
    expect((await v.verify(mintSessionToken(claims(), SECRET)))?.custIds).toEqual([1, 2, 3]);
  });

  it('refuses a bad token without asking the directory anything', async () => {
    const dir = new CountingDirectory(scope([1]));
    const v = new SessionTokenVerifier(dir, SECRET);
    v.now = () => 1_500;
    expect(await v.verify('rubbish')).toBeNull();
    expect(dir.calls).toBe(0);
  });

  // a signed token is not a licence to skip the permission read, it only says who is asking
  it('rereads the territory once the cached copy has aged out', async () => {
    const dir = new CountingDirectory(scope([1]));
    const v = new SessionTokenVerifier(dir, SECRET);
    let clock = 1_500;
    v.now = () => clock;
    const token = mintSessionToken(claims(), SECRET);
    await v.verify(token);
    await v.verify(token);
    expect(dir.calls).toBe(1);
    clock += SCOPE_TTL_MS + 1;
    await v.verify(token);
    expect(dir.calls).toBe(2);
  });

  it('refuses when the user holds nothing, rather than handing back an empty scope', async () => {
    const v = new SessionTokenVerifier(new CountingDirectory(null), SECRET);
    v.now = () => 1_500;
    expect(await v.verify(mintSessionToken(claims(), SECRET))).toBeNull();
  });

  it('reads the entity being served rather than the one in the token', async () => {
    let asked = 0;
    const dir: UserDirectory = {
      name: 'sql',
      authenticate: async () => null,
      scopeFor: async (_user, entityId) => {
        asked = entityId;
        return scope([7]);
      },
    };
    const v = new SessionTokenVerifier(dir, SECRET, { current: 1014 });
    v.now = () => 1_500;
    await v.verify(mintSessionToken(claims({ entityId: 1002 }), SECRET));
    expect(asked).toBe(1014);
  });
});

describe('the guard behind every other route', () => {
  it('refuses a request with no token at all', async () => {
    const guard = new AuthGuard({ verify: async () => null });
    const ctx = { switchToHttp: () => ({ getRequest: () => ({ headers: {} }) }) };
    await expect(guard.canActivate(ctx as never)).rejects.toThrow();
  });

  it('pins the scope onto the request once the token checks out', async () => {
    const scope = { tenantId: '1002', userId: '42', displayName: 'A Rep', roles: [], custIds: [1], allowedCategories: [] };
    const req: { headers: Record<string, string>; scope?: unknown } = { headers: { authorization: 'anything' } };
    const guard = new AuthGuard({ verify: async () => scope });
    const ctx = { switchToHttp: () => ({ getRequest: () => req }) };
    expect(await guard.canActivate(ctx as never)).toBe(true);
    expect(req.scope).toBe(scope);
  });
});

describe('the attempt limiter, which exists because one verification costs 100 MiB', () => {
  const HERE = '203.0.113.7';
  const THERE = '198.51.100.4';

  it('blocks after the fifth failure and not before', () => {
    const l = new SignInLimiter();
    l.now = () => 0;
    for (let i = 0; i < 4; i += 1) l.fail('someone', HERE);
    expect(l.blocked('someone', HERE)).toBe(false);
    l.fail('someone', HERE);
    expect(l.blocked('someone', HERE)).toBe(true);
  });

  it('lets a rep who mistyped twice carry on once they get it right', () => {
    const l = new SignInLimiter();
    l.now = () => 0;
    l.fail('someone', HERE);
    l.fail('someone', HERE);
    l.succeed('someone', HERE);
    for (let i = 0; i < 4; i += 1) l.fail('someone', HERE);
    expect(l.blocked('someone', HERE)).toBe(false);
  });

  it('forgets failures once the window has passed', () => {
    const l = new SignInLimiter(2, 1_000);
    let clock = 0;
    l.now = () => clock;
    l.fail('someone', HERE);
    l.fail('someone', HERE);
    expect(l.blocked('someone', HERE)).toBe(true);
    clock = 1_001;
    expect(l.blocked('someone', HERE)).toBe(false);
  });

  // the lock is on the pair, so a stranger guessing at a rep's name locks their own address out and leaves the rep alone
  it('leaves the rep signing in from their own address after a stranger has been locked out', () => {
    const l = new SignInLimiter();
    l.now = () => 0;
    for (let i = 0; i < 5; i += 1) l.fail('the.rep', THERE);
    expect(l.blocked('the.rep', THERE)).toBe(true);
    expect(l.blocked('the.rep', HERE)).toBe(false);
  });

  it('counts each account at one address separately', () => {
    const l = new SignInLimiter(1, 1_000);
    l.now = () => 0;
    l.fail('one', HERE);
    expect(l.blocked('one', HERE)).toBe(true);
    expect(l.blocked('two', HERE)).toBe(false);
  });

  // guessing five at each of many names would otherwise cost nothing, and every verification is 100 MiB of it
  it('stops one caller working through account after account', () => {
    const l = new SignInLimiter(5, 1_000, 3);
    l.now = () => 0;
    for (const name of ['one', 'two', 'three']) l.fail(name, HERE);
    expect(l.blocked('four', HERE)).toBe(true);
    // and it is that caller who is stopped, not the accounts they named
    expect(l.blocked('four', THERE)).toBe(false);
    expect(l.blocked('one', THERE)).toBe(false);
  });

  it('drains the scan count as accounts sign in, so an office of typos clears itself', () => {
    const l = new SignInLimiter(5, 1_000, 3);
    l.now = () => 0;
    for (const name of ['one', 'two', 'three']) l.fail(name, HERE);
    expect(l.blocked('four', HERE)).toBe(true);
    l.succeed('one', HERE);
    expect(l.blocked('four', HERE)).toBe(false);
  });

  it('forgets a caller once their attempts age out of the window', () => {
    const l = new SignInLimiter(5, 1_000, 2);
    let clock = 0;
    l.now = () => clock;
    l.fail('one', HERE);
    l.fail('two', HERE);
    expect(l.blocked('three', HERE)).toBe(true);
    clock = 1_001;
    expect(l.blocked('three', HERE)).toBe(false);
  });

  // the address the limiter counts against is the proxy's own until the proxy is trusted, and then every caller shares one key
  it('is given a real address to count, because the bootstrap trusts the proxy in front of it', () => {
    const main = readFileSync(resolve(__dirname, '../src/main.ts'), 'utf8');
    expect(main).toMatch(/app\.set\('trust proxy', TRUSTED_PROXIES\)/);
    expect(main).toContain("TRUSTED_PROXIES = 'uniquelocal'");
    const controller = readFileSync(resolve(__dirname, '../src/auth/auth.controller.ts'), 'utf8');
    // read off the request itself, since out of the header a stranger sets their own address and the count means nothing
    expect(controller).not.toMatch(/x-forwarded-for/i);
    expect(controller).toContain('req.ip ?? req.socket?.remoteAddress');
  });
});

describe('the offline logins go through the same door as everyone else', () => {
  it('needs the password like any other account', async () => {
    const dir = new DemoUserDirectory('nudge');
    expect(await dir.authenticate('dana', 'nudge')).not.toBeNull();
    expect(await dir.authenticate('dana', 'wrong')).toBeNull();
    expect(await dir.authenticate('dana', '')).toBeNull();
    expect(await dir.authenticate('nobody', 'nudge')).toBeNull();
  });

  // one directory answering for a name it never held would shadow the one that does hold it
  it('claims no scope for a name it does not know', async () => {
    const dir = new DemoUserDirectory('nudge');
    const stranger = { userId: 9, username: 'stranger', displayName: 'Stranger', roles: ['rep'], directory: 'demo' };
    expect(await dir.scopeFor(stranger, 1002)).toBeNull();
  });

  it('lets a real directory answer first when both are present', async () => {
    const real: UserDirectory = {
      name: 'sql',
      authenticate: async (username) =>
        username === 'dana' ? { userId: 500, username: 'dana', displayName: 'The Real One', roles: ['rep'], directory: 'sql' } : null,
      scopeFor: async () => null,
    };
    const both = new CompositeUserDirectory([real, new DemoUserDirectory('nudge')]);
    expect((await both.authenticate('dana', 'anything'))?.displayName).toBe('The Real One');
  });
});

describe('their single-letter role column', () => {
  it('never widens what an unknown letter can see', () => {
    expect(rolesFor('A')).toContain('admin');
    expect(rolesFor('S')).toContain('support');
    expect(rolesFor('')).toEqual(['rep']);
    expect(rolesFor(null)).toEqual(['rep']);
    expect(rolesFor('Z')).toEqual(['rep']);
  });
});

describe('what the sign-in route may not do', () => {
  const CONTROLLER = readFileSync(join(__dirname, '..', 'src', 'auth', 'auth.controller.ts'), 'utf8');
  const DIRECTORY = readFileSync(join(__dirname, '..', 'src', 'auth', 'sql-user-directory.ts'), 'utf8');

  it('gives one refusal for every failure, so a stranger cannot learn which usernames exist', () => {
    const refusals = CONTROLLER.match(/UnauthorizedException\([^)]*\)/g) ?? [];
    expect(refusals.length).toBeGreaterThanOrEqual(2);
    // counting them would break every time a route is added, where the point is that not one of them says which half was wrong
    expect(refusals.filter((r) => !r.includes('SIGN_IN_REFUSED'))).toEqual([]);
  });

  // the column may be read to check a sign-in and for nothing else
  it('never returns, logs or stores the stored credential', () => {
    expect(DIRECTORY).not.toMatch(/console\.[a-z]+\([^)]*password/);
    expect(DIRECTORY).not.toMatch(/return[^;]*row\.password/);
  });

  it('binds the entity on the territory read, or a rep would get another distributor accounts', () => {
    const queries = readFileSync(join(__dirname, '..', 'src', 'auth', 'territory-queries.ts'), 'utf8');
    const wheres = queries.match(/WHERE [\s\S]*?(?=`|ORDER BY|GROUP BY|\n\s*\)|$)/g) ?? [];
    expect(wheres.filter((w) => !w.includes('entityId') && !w.includes('@userId'))).toEqual([]);
  });

  it('refuses a user whose accounts in this entity have nothing behind them', () => {
    // the assignment count is what the rep recognises as their book, the answerable count is what Nudge can actually speak to
    expect(DIRECTORY).toContain('facts.custIds.length === 0');
    expect(DIRECTORY).not.toContain('facts.assigned === 0');
  });

  // the browser holds the token in the clear, so anything that prints it hands a week of access to whoever reads the log
  it('never puts the token in a log line the browser writes', () => {
    const web = join(__dirname, '..', '..', 'web', 'src');
    const controller = readFileSync(join(web, 'realtime', 'voice-controller.ts'), 'utf8');
    const logged = controller.match(/vlog\.[a-z]+\([^)]*this\.token[^)]*\)/g) ?? [];
    expect(logged).toEqual([]);
    expect(readFileSync(join(web, 'auth.ts'), 'utf8')).not.toMatch(/console\./);
  });

  // sign-out is open too, since a token a switch replaced is refused by the guard yet must still end its replacement
  it('leaves only the sign-in, the sign-out and the support address outside the guard', () => {
    const guarded = (CONTROLLER.match(/@UseGuards\(AuthGuard\)/g) ?? []).length;
    const routes = (CONTROLLER.match(/@(Get|Post)\(/g) ?? []).length;
    // written as a difference between two counts, so adding a route cannot pass by moving both numbers
    expect(routes - guarded).toBe(3);
  });
});

// their platform holds many distributors, and pinning the instance to one of them refuses most of their own people
describe('which distributor a sign-in lands on', () => {
  const standard = { id: 1002, name: 'Standard Electric', accounts: 4341 };
  const revere = { id: 1014, name: 'Revere_Latest', accounts: 3621 };

  it('keeps the configured one when the person holds it, so nobody who could already sign in moves', () => {
    expect(pickEntity([revere, standard], 1002)).toBe(1002);
  });

  it('takes their largest when they hold nothing at the configured one', () => {
    expect(pickEntity([revere], 1002)).toBe(1014);
  });

  it('falls back to the configured one when they hold nothing anywhere, which the scope check then refuses', () => {
    expect(pickEntity([], 1002)).toBe(1002);
  });
});
