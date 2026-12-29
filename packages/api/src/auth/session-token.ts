import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// deliberately not the scope itself, so a territory change takes effect without signing in again
export interface SessionClaims {
  userId: number;
  username: string;
  displayName: string;
  roles: string[];
  entityId: number;
  issuedAt: number;
  expiresAt: number;
  directory: string;
  credential?: string;
}

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function mintSessionToken(claims: SessionClaims, secret: string): string {
  const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  return `${payload}.${sign(payload, secret)}`;
}

export function readSessionToken(token: string | undefined, secret: string, now: number = Date.now()): SessionClaims | null {
  const raw = (token ?? '').replace(/^Bearer\s+/i, '').trim();
  const dot = raw.indexOf('.');
  if (dot <= 0 || dot === raw.length - 1) return null;
  const expected = Buffer.from(sign(raw.slice(0, dot), secret), 'utf8');
  const given = Buffer.from(raw.slice(dot + 1), 'utf8');
  // the length is checked first because timingSafeEqual throws on a length mismatch and never returns false for one
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const claims = parseClaims(raw.slice(0, dot));
  if (!claims || claims.expiresAt <= now) return null;
  return claims;
}

function parseClaims(payload: string): SessionClaims | null {
  try {
    const c = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<SessionClaims>;
    if (typeof c.userId !== 'number' || typeof c.entityId !== 'number') return null;
    if (typeof c.username !== 'string' || typeof c.expiresAt !== 'number') return null;
    // a token with no directory says nothing about who vouched for it, and demo and real ids can share numbers
    if (typeof c.directory !== 'string' || c.directory.length === 0) return null;
    return {
      userId: c.userId,
      username: c.username,
      displayName: typeof c.displayName === 'string' ? c.displayName : c.username,
      roles: Array.isArray(c.roles) ? c.roles.filter((r): r is string => typeof r === 'string') : ['rep'],
      entityId: c.entityId,
      issuedAt: typeof c.issuedAt === 'number' ? c.issuedAt : 0,
      expiresAt: c.expiresAt,
      directory: c.directory,
      ...(typeof c.credential === 'string' ? { credential: c.credential } : {}),
    };
  } catch {
    return null;
  }
}

// a generated secret is fine for one instance, but every session dies at restart and a second instance rejects the first one's tokens
export function sessionSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.NUDGE_AUTH_SECRET;
  if (configured && configured.length >= 16) return configured;
  if (configured) {
    console.warn('[nudge/api] NUDGE_AUTH_SECRET is shorter than 16 characters, ignoring it');
  }
  console.warn('[nudge/api] NUDGE_AUTH_SECRET is not set, signing sessions with a key that dies at restart');
  return randomBytes(32).toString('base64url');
}
