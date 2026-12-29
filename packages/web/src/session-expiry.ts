// a request refused for its token ends the session wherever it was made, so a panel never shows an expired session as an error or as nothing
export const SESSION_REFUSED_EVENT = 'nudge:session-refused';

export const SESSION_EXPIRED = 'Your session has expired. Please sign in again.';

export function sessionRefused(token: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<string>(SESSION_REFUSED_EVENT, { detail: token }));
}

// only a 401 means the token, since a 403 here refuses one account or one table and the session goes on
export async function authed(token: string, input: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(input, init);
  if (res.status === 401) sessionRefused(token);
  return res;
}
