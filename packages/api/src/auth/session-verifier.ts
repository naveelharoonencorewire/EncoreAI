import type { PermissionScope } from '@nudge/shared';
import { readSessionToken } from './session-token';
import type { SessionClaims } from './session-token';
import type { UserDirectory } from './user-directory';
import { keyOf } from './revoked-sessions';
import type { RevokedSessions } from './revoked-sessions';

// short, because it is how long a revoked account or a narrowed feed keeps working after the change
export const SCOPE_TTL_MS = 5 * 60 * 1000;

interface CachedScope {
  scope: PermissionScope;
  expiresAt: number;
}

const SUCCESSORS_MAX = 20_000;

// reading the territory again, so what the token was minted with is never trusted
export class SessionTokenVerifier {
  private readonly scopes = new Map<string, CachedScope>();
  private readonly successors = new Map<string, { token: string; expiresAt: number }>();
  now: () => number = () => Date.now();

  constructor(
    private readonly directory: UserDirectory,
    private readonly secret: string,
    private readonly entities?: { current: number },
    private readonly revoked?: RevokedSessions,
  ) {}

  async verify(token: string | undefined): Promise<PermissionScope | null> {
    if (this.revoked?.has(token)) return null;
    const claims = readSessionToken(token, this.secret, this.now());
    if (!claims) return null;
    return this.scopeFor(claims);
  }

  // the tokens a switch minted from this one end with it, or a tab closed before the switch answered leaves its replacement live
  revoke(token: string | undefined): boolean {
    const claims = readSessionToken(token, this.secret, this.now());
    if (!claims || !this.revoked) return false;
    this.revoked.revoke(token ?? '', claims.expiresAt);
    const seen = new Set<string>();
    for (let next = this.successors.get(keyOf(token ?? '')); next && !seen.has(next.token); next = this.successors.get(keyOf(next.token))) {
      seen.add(next.token);
      this.revoked.revoke(next.token, next.expiresAt);
    }
    return true;
  }

  isRevoked(token: string | undefined): boolean {
    return this.revoked?.has(token) ?? false;
  }

  replaced(token: string | undefined, next: string, expiresAt: number): void {
    const now = this.now();
    for (const [k, v] of this.successors) if (v.expiresAt <= now) this.successors.delete(k);
    if (this.successors.size >= SUCCESSORS_MAX) this.successors.delete(this.successors.keys().next().value!);
    this.successors.set(keyOf(token ?? ''), { token: next, expiresAt });
  }

  private async scopeFor(claims: SessionClaims): Promise<PermissionScope | null> {
    // the entity being read wins over the one signed in against, so the dev switch moves the scope with the dataset
    const entityId = this.entities?.current || claims.entityId;
    // keyed by directory as well, since a demo id and a real id can share a number and a warm entry for one would be served to the other
    const key = cacheKey(claims, entityId);
    const hit = this.scopes.get(key);
    if (hit && hit.expiresAt > this.now()) return hit.scope;
    const scope = await this.directory.scopeFor(
      {
        userId: claims.userId,
        username: claims.username,
        displayName: claims.displayName,
        roles: claims.roles,
        directory: claims.directory,
        ...(claims.credential ? { credential: claims.credential } : {}),
      },
      entityId,
    );
    if (!scope) {
      this.scopes.delete(key);
      return null;
    }
    this.scopes.set(key, { scope, expiresAt: this.now() + SCOPE_TTL_MS });
    return scope;
  }

  remember(claims: SessionClaims, entityId: number, scope: PermissionScope): void {
    this.scopes.set(cacheKey(claims, entityId), { scope, expiresAt: this.now() + SCOPE_TTL_MS });
  }

  forgetUser(userId: number, directory: string): void {
    const prefix = `${directory}|${userId}|`;
    for (const key of this.scopes.keys()) if (key.startsWith(prefix)) this.scopes.delete(key);
  }
}

function cacheKey(claims: SessionClaims, entityId: number): string {
  return `${claims.directory}|${claims.userId}|${entityId}|${claims.credential ?? ''}`;
}
