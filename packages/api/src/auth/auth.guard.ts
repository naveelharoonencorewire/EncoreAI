import { CanActivate, ExecutionContext, Inject, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TOKEN_VERIFIER } from './token-verifier';
import type { TokenVerifier } from './token-verifier';
import { PUBLIC_ROUTE } from './public.decorator';

interface ScopedRequest {
  headers: Record<string, string | string[] | undefined>;
  scope?: unknown;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(TOKEN_VERIFIER) private readonly verifier: TokenVerifier,
    @Optional() private readonly reflector?: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const open = this.reflector?.getAllAndOverride<boolean>(PUBLIC_ROUTE, [ctx.getHandler(), ctx.getClass()]);
    if (open) return true;
    const req = ctx.switchToHttp().getRequest<ScopedRequest>();
    // already verified by the app-wide pass, so a route naming the guard as well does not read the token twice
    if (req.scope) return true;
    const auth = req.headers['authorization'];
    const scope = await this.verifier.verify(Array.isArray(auth) ? auth[0] : auth);
    if (!scope) throw new UnauthorizedException('Invalid or missing access token');
    req.scope = scope;
    return true;
  }
}
