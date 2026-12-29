import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Inject,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ENTITY_SWITCH_REFUSED, SIGN_IN_NO_DATA, SIGN_IN_REFUSED, SIGN_IN_SUPPORT, VOICE_MODEL_DEFAULT } from '@nudge/shared';
import type { EntitySwitchRequest, PermissionScope, SignInRequest, SignInResponse, SignedInUser, UserEntity } from '@nudge/shared';
import { EntitySwitchPolicy } from './entity-switch';
import { AuthGuard } from './auth.guard';
import { Public } from './public.decorator';
import { CurrentScope } from '../common/request.decorators';
import { EntityContext } from '../data/entity-context.service';
import { AUTH_SECRET } from './auth.tokens';
import { mintSessionToken, readSessionToken, SESSION_TTL_MS } from './session-token';
import type { SessionClaims } from './session-token';
import { SessionTokenVerifier } from './session-verifier';
import { SignInLimiter } from './sign-in.limiter';
import { voiceEnabled } from '../common/voice-access';
import { USER_DIRECTORY } from './user-directory';
import type { DirectoryUser, UserDirectory } from './user-directory';

interface RequestWithIp {
  ip?: string;
  socket?: { remoteAddress?: string };
  headers?: Record<string, string | string[] | undefined>;
}

@Controller('api/auth')
export class AuthController {
  constructor(
    @Inject(USER_DIRECTORY) private readonly directory: UserDirectory,
    @Inject(AUTH_SECRET) private readonly secret: string,
    private readonly verifier: SessionTokenVerifier,
    private readonly entities: EntityContext,
    private readonly limiter: SignInLimiter,
    private readonly switching: EntitySwitchPolicy,
  ) {}

  // ends this token and any a switch minted from it, and is open because the guard refuses a token a switch has replaced
  @Post('sign-out')
  @Public()
  @HttpCode(HttpStatus.OK)
  signOut(@Headers('authorization') auth: string | undefined): { ok: true } {
    this.verifier.revoke(auth);
    return { ok: true };
  }

  @Post('sign-in')
  @Public()
  @HttpCode(HttpStatus.OK)
  async signIn(@Body() body: SignInRequest, @Req() req: RequestWithIp): Promise<SignInResponse> {
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    // read through Express with the proxy trusted, since the container is published on a port and the peer is the bridge otherwise
    const caller = req.ip ?? req.socket?.remoteAddress ?? 'unknown';
    if (!this.limiter.begin(username, caller)) {
      throw new HttpException('Too many attempts, try again shortly', HttpStatus.TOO_MANY_REQUESTS);
    }
    try {
      return await this.checkSignIn(username, password, caller);
    } finally {
      this.limiter.end(username, caller);
    }
  }

  private async checkSignIn(username: string, password: string, caller: string): Promise<SignInResponse> {
    if (username.length === 0 || password.length === 0) {
      this.limiter.fail(username, caller);
      throw new UnauthorizedException(SIGN_IN_REFUSED);
    }
    const user = await this.directory.authenticate(username, password);
    if (!user) {
      // the same refusal whether the name was unknown or the password wrong, since saying which tells a stranger who exists
      this.limiter.fail(username, caller);
      throw new UnauthorizedException(SIGN_IN_REFUSED);
    }
    // the database is multi-tenant, so the distributor comes from what this person actually holds
    const held = (await this.directory.entitiesFor?.(user)) ?? [];
    const entityId = pickEntity(held, this.entities.defaultEntity);
    const scope = await this.directory.scopeFor(user, entityId);
    if (!scope) {
      // the password was right, so this leaks nothing, and it stops someone resetting a password that was never the problem
      this.limiter.succeed(username, caller);
      throw new ForbiddenException(SIGN_IN_NO_DATA);
    }
    this.limiter.succeed(username, caller);
    const claims = {
      userId: user.userId,
      username: user.username,
      displayName: user.displayName,
      roles: user.roles,
      directory: user.directory,
      ...(user.credential ? { credential: user.credential } : {}),
      entityId,
      issuedAt: Date.now(),
      expiresAt: Date.now() + SESSION_TTL_MS,
    };
    this.verifier.remember(claims, entityId, scope);
    return {
      token: mintSessionToken(claims, this.secret),
      expiresAt: claims.expiresAt,
      user: describe(scope, held, entityId, this.switching.allows(user.username)),
    };
  }

  @Get('session')
  @UseGuards(AuthGuard)
  async session(@CurrentScope() scope: PermissionScope, @Req() req: RequestWithIp): Promise<SignedInUser> {
    const claims = this.claimsOf(req);
    if (!claims) return describe(scope);
    const held = (await this.directory.entitiesFor?.(userOf(claims))) ?? [];
    return describe(scope, held, claims.entityId, this.switching.allows(claims.username));
  }

  // re-mints the token, since a header is something the browser could set
  @Post('entity')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AuthGuard)
  async switchEntity(@Body() body: EntitySwitchRequest, @Req() req: RequestWithIp): Promise<SignInResponse> {
    const claims = this.claimsOf(req);
    if (!claims) throw new UnauthorizedException(SIGN_IN_REFUSED);
    // checked on the server as well as hidden in the browser, because a control that is only hidden is not a control
    if (!this.switching.allows(claims.username)) throw new ForbiddenException(ENTITY_SWITCH_REFUSED);
    const user = userOf(claims);
    const held = (await this.directory.entitiesFor?.(user)) ?? [];
    const wanted = held.find((e) => e.id === Number(body?.entityId));
    // the same refusal for a distributor that does not exist and one they hold nothing at, so neither can be probed for
    if (!wanted) throw new ForbiddenException(ENTITY_SWITCH_REFUSED);
    const scope = await this.directory.scopeFor(user, wanted.id);
    if (!scope) throw new ForbiddenException(SIGN_IN_NO_DATA);
    const raw = req.headers?.['authorization'];
    const from = Array.isArray(raw) ? raw[0] : raw;
    // a sign-out that landed while the distributors were read has ended the token this switch was asked with
    if (this.verifier.isRevoked(from)) throw new UnauthorizedException(SIGN_IN_REFUSED);
    const next = {
      ...claims,
      entityId: wanted.id,
      issuedAt: Date.now(),
      expiresAt: Date.now() + SESSION_TTL_MS,
    };
    this.verifier.remember(next, wanted.id, scope);
    const token = mintSessionToken(next, this.secret);
    // the token it replaces is ended as a sign-out ends one, so a copy of it cannot go on reading the distributor left behind
    this.verifier.revoke(from);
    this.verifier.replaced(from, token, next.expiresAt);
    return {
      token,
      expiresAt: next.expiresAt,
      user: describe(scope, held, wanted.id, true),
    };
  }

  private claimsOf(req: RequestWithIp): SessionClaims | null {
    const raw = req.headers?.['authorization'];
    return readSessionToken(Array.isArray(raw) ? raw[0] : raw, this.secret);
  }

  @Get('support')
  @Public()
  support(): { support: string } {
    return { support: SIGN_IN_SUPPORT };
  }
}

// the one this instance was configured for when they hold it, otherwise their largest
export function pickEntity(held: readonly UserEntity[], configured: number): number {
  if (held.length === 0) return configured;
  return held.some((e) => e.id === configured) ? configured : held[0].id;
}

function describe(scope: PermissionScope, held: readonly UserEntity[] = [], entityId = 0, maySwitch = false): SignedInUser {
  const chosen = held.find((e) => e.id === entityId) ?? null;
  const others = held.filter((e) => e.id !== entityId);
  return {
    displayName: scope.displayName,
    voiceEnabled: voiceEnabled(),
    voiceModel: process.env.OPENAI_API_KEY ? VOICE_MODEL_DEFAULT : 'gpt-realtime-2.1',
    accounts: scope.custIds.length,
    assigned: scope.assignedCount ?? scope.custIds.length,
    categories: scope.allowedCategories,
    entity: chosen,
    otherEntities: others,
    maySwitchEntity: maySwitch && others.length > 0,
  };
}

function userOf(claims: SessionClaims): DirectoryUser {
  return {
    userId: claims.userId,
    username: claims.username,
    displayName: claims.displayName,
    roles: claims.roles,
    // carried through a switch as well as a refresh, or the switch would ask the wrong directory for the new book
    directory: claims.directory,
    ...(claims.credential ? { credential: claims.credential } : {}),
  };
}
