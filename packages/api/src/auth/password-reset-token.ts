import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { canonicalOrigin } from '../common/cors';
import { credentialTag } from './password';

export const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;

interface ResetClaims {
  userId: number;
  expiresAt: number;
  audience: string;
  nonce: string;
}

export function resetOrigin(value: string | undefined): string | null {
  const origin = canonicalOrigin(value?.trim() ?? '');
  if (!origin) return null;
  const url = new URL(origin);
  if (url.protocol === 'https:') return origin;
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ? origin : null;
}

export function resetClaims(token: unknown, audience: string, now = Date.now()): ResetClaims | null {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const pieces = token.split('.');
  if (pieces.length !== 2 || !pieces.every((part) => /^[A-Za-z0-9_-]+$/.test(part))) return null;
  try {
    const c = JSON.parse(Buffer.from(pieces[0], 'base64url').toString('utf8')) as Partial<ResetClaims>;
    if (!Number.isSafeInteger(c.userId) || c.userId! <= 0 || c.audience !== audience) return null;
    if (typeof c.expiresAt !== 'number' || !Number.isFinite(c.expiresAt) || c.expiresAt <= now) return null;
    if (typeof c.nonce !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(c.nonce)) return null;
    return c as ResetClaims;
  } catch {
    return null;
  }
}

function signature(payload: string, password: string | null, secret: string): string {
  return createHmac('sha256', secret)
    .update('nudge-password-reset\0')
    .update(credentialTag(password, secret))
    .update('\0')
    .update(payload)
    .digest('base64url');
}

export function makeResetToken(userId: number, password: string | null, secret: string, audience: string, now = Date.now()): string {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error('Invalid password reset identity');
  const claims: ResetClaims = { userId, expiresAt: now + PASSWORD_RESET_TTL_MS, audience, nonce: randomBytes(32).toString('base64url') };
  const payload = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  return `${payload}.${signature(payload, password, secret)}`;
}

export function verifyResetToken(token: string, password: string | null, secret: string, audience: string, now = Date.now()): boolean {
  if (!resetClaims(token, audience, now)) return false;
  const [payload, given] = token.split('.');
  const expected = Buffer.from(signature(payload, password, secret), 'utf8');
  const actual = Buffer.from(given, 'utf8');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
