import { describe, expect, it } from 'vitest';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { PermissionScope } from '@nudge/shared';
import { AuthController } from '../src/auth/auth.controller';
import { EntitySwitchPolicy } from '../src/auth/entity-switch';
import { SessionTokenVerifier } from '../src/auth/session-verifier';
import { SignInLimiter } from '../src/auth/sign-in.limiter';
import { EntityContext } from '../src/data/entity-context.service';
import type { DirectoryUser, UserDirectory } from '../src/auth/user-directory';

// every attempt counts from the moment it arrives, so a burst sent before the first refusal comes back is held to the same five

const SECRET = 'burst-secret-long-enough-for-it';

interface Held {
  directory: UserDirectory;
  checked: () => number;
  answer: () => void;
}

// a password check that waits until told, which is how a burst looks while the first ones are still being verified
function slowDirectory(outcome: 'refuse' | 'throw' = 'refuse'): Held {
  let checked = 0;
  const waiting: (() => void)[] = [];
  const directory: UserDirectory = {
    name: 'sql',
    authenticate: (): Promise<DirectoryUser | null> => {
      checked += 1;
      return new Promise((resolve, reject) =>
        waiting.push(() => (outcome === 'throw' ? reject(new Error('pool timeout')) : resolve(null))),
      );
    },
    scopeFor: async (): Promise<PermissionScope | null> => null,
  };
  return { directory, checked: () => checked, answer: () => waiting.splice(0).forEach((go) => go()) };
}

function controllerOn(directory: UserDirectory, limiter = new SignInLimiter()): AuthController {
  return new AuthController(
    directory,
    SECRET,
    new SessionTokenVerifier(directory, SECRET),
    new EntityContext(1002, []),
    limiter,
    new EntitySwitchPolicy([]),
  );
}

const attempt = (c: AuthController, username: string, ip: string): Promise<unknown> =>
  c.signIn({ username, password: 'guess' }, { ip }).then(
    () => 'signed in',
    (e: unknown) => (e instanceof HttpException ? e.getStatus() : 'threw'),
  );

const tooMany = (results: unknown[]): number => results.filter((r) => r === HttpStatus.TOO_MANY_REQUESTS).length;

describe('a burst of sign-in attempts', () => {
  it('checks five passwords for one name from one address, however many arrive at once', async () => {
    const held = slowDirectory();
    const c = controllerOn(held.directory);
    const burst = Array.from({ length: 30 }, () => attempt(c, 'rep', '203.0.113.7'));
    await Promise.resolve();
    expect(held.checked()).toBe(5);
    held.answer();
    const results = await Promise.all(burst);
    expect(tooMany(results)).toBe(25);
    expect(results.filter((r) => r === HttpStatus.UNAUTHORIZED)).toHaveLength(5);
  });

  it('holds twenty names from one address when they all arrive at once', async () => {
    const held = slowDirectory();
    // a wide global cap here, so this checks the per address count on its own
    const c = controllerOn(held.directory, new SignInLimiter(5, 15 * 60 * 1000, 20, 1_000));
    const burst = Array.from({ length: 200 }, (_, i) => attempt(c, `name${i}`, '203.0.113.7'));
    await Promise.resolve();
    expect(held.checked()).toBe(20);
    held.answer();
    expect(tooMany(await Promise.all(burst))).toBe(180);
  });

  it('checks no more than eight at once across every address and name', async () => {
    const held = slowDirectory();
    const c = controllerOn(held.directory);
    const burst = Array.from({ length: 50 }, (_, i) => attempt(c, `name${i}`, `198.51.100.${i}`));
    await Promise.resolve();
    expect(held.checked()).toBe(8);
    held.answer();
    expect(tooMany(await Promise.all(burst))).toBe(42);
  });

  it('frees every place once the checks come back, so the next rep is checked', async () => {
    const held = slowDirectory();
    const c = controllerOn(held.directory);
    const first = Array.from({ length: 8 }, (_, i) => attempt(c, `name${i}`, `198.51.100.${i}`));
    await Promise.resolve();
    held.answer();
    await Promise.all(first);
    const next = attempt(c, 'rep', '192.0.2.1');
    await Promise.resolve();
    expect(held.checked()).toBe(9);
    held.answer();
    expect(await next).toBe(HttpStatus.UNAUTHORIZED);
  });

  it('frees its place when the directory throws, so a database fault never locks the door', async () => {
    const held = slowDirectory('throw');
    const c = controllerOn(held.directory);
    for (let i = 0; i < 12; i += 1) {
      const one = attempt(c, 'rep', '203.0.113.7');
      await Promise.resolve();
      held.answer();
      expect(await one).toBe('threw');
    }
    expect(held.checked()).toBe(12);
  });
});

describe('the limiter on its own', () => {
  it('counts an attempt still being checked against the five', () => {
    const l = new SignInLimiter();
    l.now = () => 0;
    for (let i = 0; i < 3; i += 1) l.fail('rep', 'here');
    expect(l.begin('rep', 'here')).toBe(true);
    expect(l.begin('rep', 'here')).toBe(true);
    expect(l.begin('rep', 'here')).toBe(false);
    l.end('rep', 'here');
    expect(l.begin('rep', 'here')).toBe(true);
  });
});
