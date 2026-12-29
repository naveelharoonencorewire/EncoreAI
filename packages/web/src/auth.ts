import { ENTITY_SWITCH_REFUSED, PASSWORD_RESET_UNAVAILABLE, SIGN_IN_REFUSED } from '@nudge/shared';
import type { PasswordResetCompleteRequest, SignInResponse, SignedInUser } from '@nudge/shared';
import { apiUrl } from './api-url';
import { readSessionToken, removeSessionToken, saveSessionToken } from './session-storage';

export interface Session {
  token: string;
  user: SignedInUser;
}

// a stored token that has already run out is worse than none, since every request would 401 before anything explains why
export function storedToken(now: number = Date.now()): Promise<string | null> {
  return readSessionToken(now);
}

function remember(res: SignInResponse): Promise<void> {
  return saveSessionToken({ token: res.token, expiresAt: res.expiresAt });
}

export function forget(expectedToken?: string): Promise<void> {
  return removeSessionToken(expectedToken);
}

export async function signIn(username: string, password: string): Promise<Session> {
  const res = await fetch(apiUrl('/api/auth/sign-in'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? SIGN_IN_REFUSED);
  }
  const session = (await res.json()) as SignInResponse;
  try {
    await remember(session);
  } catch (error) {
    await revokeSession(session.token);
    throw error;
  }
  return { token: session.token, user: session.user };
}

export async function requestPasswordReset(email: string): Promise<void> {
  await postReset('forgot-password', { email });
}

export async function checkPasswordReset(token: string, signal?: AbortSignal): Promise<void> {
  await postReset('reset-password/check', { token }, signal);
}

export async function completePasswordReset(body: PasswordResetCompleteRequest): Promise<void> {
  await postReset('reset-password', body);
}

async function postReset(path: string, body: object, signal?: AbortSignal): Promise<void> {
  const response = await fetch(apiUrl(`/api/auth/${path}`), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? PASSWORD_RESET_UNAVAILABLE);
  }
}

// ends the token on the server as well, so a copy of it elsewhere stops working, and a failure here still signs the browser out
export async function revokeSession(token: string): Promise<void> {
  try {
    await fetch(apiUrl('/api/auth/sign-out'), { method: 'POST', headers: { authorization: token }, keepalive: true });
  } catch {
    // the browser forgets the token whatever the server said
  }
}

export async function resumeSession(token: string): Promise<Session | null | 'unreachable'> {
  let res: Response;
  try {
    res = await fetch(apiUrl('/api/auth/session'), { headers: { authorization: token } });
  } catch {
    return 'unreachable';
  }
  // only a refusal ends the token, since a server that is down or restarting says nothing about it
  if (res.status === 401 || res.status === 403) {
    await forget(token);
    return null;
  }
  if (!res.ok) return 'unreachable';
  return { token, user: (await res.json()) as SignedInUser };
}

// the new token is stored only by keep(), since another person may have signed in on the tab before the switch answers
export async function switchEntity(token: string, entityId: number): Promise<{ session: Session; keep: () => Promise<void> }> {
  const res = await fetch(apiUrl('/api/auth/entity'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: token },
    body: JSON.stringify({ entityId }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? ENTITY_SWITCH_REFUSED);
  }
  const next = (await res.json()) as SignInResponse;
  const keep = async (): Promise<void> => {
    try {
      await remember(next);
    } catch (error) {
      await revokeSession(next.token);
      throw error;
    }
  };
  return { session: { token: next.token, user: next.user }, keep };
}
