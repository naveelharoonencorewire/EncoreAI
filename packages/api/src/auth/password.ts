import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { hash, verify as argon2Verify } from '@node-rs/argon2';

// what the user table actually holds, which is not what the column name suggests
export type CredentialShape = 'argon2' | 'plaintext' | 'empty';

// the web app that owns the table writes Django's hasher, which puts its own algorithm name in front of the standard PHC string
const DJANGO_PREFIX = 'argon2$';

export async function hashPassword(password: string): Promise<string> {
  return `argon2${await hash(password, { memoryCost: 102_400, timeCost: 2, parallelism: 8 })}`;
}

// keyed so a session tag can't be used to guess a legacy plaintext password offline
export function credentialTag(password: string | null, secret: string): string {
  return createHmac('sha256', secret)
    .update('nudge-credential\0')
    .update(password === null ? '\0' : `\x01${password}`)
    .digest('base64url');
}

export function credentialShape(stored: string | null | undefined): CredentialShape {
  const value = (stored ?? '').trim();
  if (value.length === 0) return 'empty';
  return value.startsWith(DJANGO_PREFIX) || value.startsWith('$argon2') ? 'argon2' : 'plaintext';
}

// the Django prefix REPLACES the leading dollar of the standard string and does not sit in front of it, so stripping it alone leaves an unparseable hash
export function toPhc(stored: string): string {
  return stored.startsWith(DJANGO_PREFIX) ? `$${stored.slice(DJANGO_PREFIX.length)}` : stored;
}

// digested first so the comparison runs over two fixed-length buffers and cannot leak the stored length by timing
function sameSecret(a: string, b: string): boolean {
  const digest = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest();
  return timingSafeEqual(digest(a), digest(b));
}

// accepts the shared default as well as a real hash, because a strict rule would lock out every rep who still holds one
export async function verifyPassword(stored: string | null | undefined, submitted: string): Promise<boolean> {
  if (typeof submitted !== 'string' || submitted.length === 0) return false;
  const shape = credentialShape(stored);
  // an empty stored value is not a password, and a plaintext path would otherwise let those accounts in with nothing typed
  if (shape === 'empty') return false;
  const value = (stored ?? '').trim();
  if (shape === 'plaintext') return sameSecret(value, submitted);
  try {
    return await argon2Verify(toPhc(value), submitted);
  } catch {
    // a hash the library cannot parse is a refusal, never an exception the route has to interpret
    return false;
  }
}
