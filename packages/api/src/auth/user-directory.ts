import type { PermissionScope, UserEntity } from '@nudge/shared';
import { verifyPassword } from './password';
import { MOCK_USERS, scopeFromToken } from './permission';
import { territoriesSettled } from './territory-ready';

export const USER_DIRECTORY = Symbol('USER_DIRECTORY');

export const DEMO_DIRECTORY = 'demo';
export const SQL_DIRECTORY = 'sql';

export interface DirectoryUser {
  userId: number;
  username: string;
  displayName: string;
  roles: string[];
  // which directory vouched for them, since a demo id and a real id are two different people even when the number matches
  directory: string;
  credential?: string;
}

export interface UserDirectory {
  readonly name: string;
  // the stored credential is read and dropped inside the implementation, so no caller can put it in a log by accident
  authenticate(username: string, password: string): Promise<DirectoryUser | null>;
  scopeFor(user: DirectoryUser, entityId: number): Promise<PermissionScope | null>;
  entitiesFor?(user: DirectoryUser): Promise<UserEntity[]>;
}

export class DemoUserDirectory implements UserDirectory {
  readonly name = DEMO_DIRECTORY;

  constructor(private readonly password: string) {}

  async authenticate(username: string, password: string): Promise<DirectoryUser | null> {
    const key = username.trim().toLowerCase();
    if (!MOCK_USERS.includes(key)) return null;
    if (!(await verifyPassword(this.password, password))) return null;
    const scope = scopeFromToken(key);
    // negative on purpose, so no demo id can ever be a row in the user table, which counts up from one
    return {
      userId: -(MOCK_USERS.indexOf(key) + 1),
      username: key,
      displayName: scope.displayName,
      roles: scope.roles,
      directory: this.name,
    };
  }

  async scopeFor(user: DirectoryUser, entityId: number): Promise<PermissionScope | null> {
    // null, and never the anonymous scope, or a name this directory never held would shadow the one that does hold it
    if (!vouchedBy(user, this.name) || !MOCK_USERS.includes(user.username)) return null;
    if (entityId <= 0) return scopeFromToken(user.username);
    // the boot read is detached and takes about ten seconds, and a sign-in inside that window would be pinned to the hand-made list for five minutes
    await territoriesSettled(entityId);
    return scopeFromToken(user.username, entityId);
  }
}

// strict, since taking an unnamed user as this directory's own would let a legacy demo token become a real user
export function vouchedBy(user: DirectoryUser, name: string): boolean {
  return user.directory === name;
}

// routes each call to the directory that vouched for the user, since asking every part in turn would hand a demo login a real user's book
export class CompositeUserDirectory implements UserDirectory {
  readonly name = 'composite';

  constructor(private readonly parts: UserDirectory[]) {}

  async authenticate(username: string, password: string): Promise<DirectoryUser | null> {
    for (const part of this.parts) {
      const user = await part.authenticate(username, password);
      if (user) return user;
    }
    return null;
  }

  async scopeFor(user: DirectoryUser, entityId: number): Promise<PermissionScope | null> {
    const part = this.partFor(user);
    return part ? part.scopeFor(user, entityId) : null;
  }

  async entitiesFor(user: DirectoryUser): Promise<UserEntity[]> {
    const part = this.partFor(user);
    return (await part?.entitiesFor?.(user)) ?? [];
  }

  private partFor(user: DirectoryUser): UserDirectory | null {
    return this.parts.find((p) => p.name === user.directory) ?? null;
  }

  // forwarded, or the pool inside a wrapped directory is never handed back and a stop leaves connections open
  async onModuleDestroy(): Promise<void> {
    for (const part of this.parts) {
      const hook = (part as { onModuleDestroy?: () => Promise<void> }).onModuleDestroy;
      if (hook) await hook.call(part);
    }
  }
}
