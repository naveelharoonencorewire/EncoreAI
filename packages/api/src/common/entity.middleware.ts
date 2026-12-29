import { Inject, Injectable, NestMiddleware } from '@nestjs/common';
import { DEV_ENTITY_HEADER } from '@nudge/shared';
import { EntityContext } from '../data/entity-context.service';
import { AUTH_SECRET } from '../auth/auth.tokens';
import { readSessionToken } from '../auth/session-token';

interface EntityRequest {
  headers: Record<string, string | string[] | undefined>;
}

@Injectable()
export class EntityMiddleware implements NestMiddleware {
  constructor(
    private readonly entities: EntityContext,
    @Inject(AUTH_SECRET) private readonly secret: string,
  ) {}

  use(req: EntityRequest, _res: unknown, next: () => void): void {
    const raw = req.headers[DEV_ENTITY_HEADER];
    const value = Array.isArray(raw) ? raw[0] : raw;
    const requested = value === undefined ? null : Number(value);
    const asked = Number.isFinite(requested as number) ? (requested as number) : null;
    // the dev header still wins where it is switched on, and everywhere else the distributor is the one this person signed in against
    const chosen = this.entities.enabled ? this.entities.resolve(asked) : this.signedInEntity(req);
    this.entities.run(chosen, next);
  }

  // the token is signed, so the entity inside it cannot be edited by whoever holds it, and the scope is re-read against it anyway
  private signedInEntity(req: EntityRequest): number {
    const header = req.headers.authorization;
    const token = Array.isArray(header) ? header[0] : header;
    const claims = readSessionToken(token, this.secret, Date.now());
    return claims?.entityId && claims.entityId > 0 ? claims.entityId : this.entities.defaultEntity;
  }
}
