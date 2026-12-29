import type { PermissionScope } from '@nudge/shared';

export const TOKEN_VERIFIER = Symbol('TOKEN_VERIFIER');

export interface TokenVerifier {
  verify(token: string | undefined): Promise<PermissionScope | null> | PermissionScope | null;
}
