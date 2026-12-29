const KEY = 'nudge.updateState';
const KEEP_FOR_MS = 5 * 60_000;

interface UpdateState {
  owner: string;
  draft: string;
  threadId?: string;
  expiresAt: number;
}

async function owner(token: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

// Save only the unfinished draft; restore the conversation from SQL. Bind it to the
// exact sign-in without keeping another copy of the token.
export async function saveUpdateState(token: string, draft: string, threadId?: string): Promise<boolean> {
  if (!draft) return true;
  try {
    const value: UpdateState = { owner: await owner(token), draft, threadId, expiresAt: Date.now() + KEEP_FOR_MS };
    sessionStorage.setItem(KEY, JSON.stringify(value));
    return true;
  } catch {
    // With storage disabled, finish or send the draft before automatically updating.
    return false;
  }
}

export async function takeUpdateState(token: string): Promise<{ draft: string; threadId?: string } | null> {
  try {
    const saved = sessionStorage.getItem(KEY);
    if (!saved) return null;
    const value = JSON.parse(saved) as UpdateState;
    const matches =
      typeof value.draft === 'string' &&
      Number.isFinite(value.expiresAt) &&
      value.expiresAt > Date.now() &&
      value.owner === (await owner(token));
    sessionStorage.removeItem(KEY);
    if (!matches) return null;
    return { draft: value.draft, threadId: typeof value.threadId === 'string' ? value.threadId : undefined };
  } catch {
    return null;
  }
}
