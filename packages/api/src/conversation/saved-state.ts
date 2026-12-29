import { createHash } from 'node:crypto';
import type { ConversationState, PermissionScope } from '@nudge/shared';
import { freshState, scopeFingerprint } from './state.store';
import type { ConversationStateStore } from './state.store';
import type { ThreadOwner } from './thread.repository';

// a part of the thread's latest answer, under a name of its own so a payload some other build wrote under another is never read
export const STATE_PART = 'state';

const VERSION = 'state-v1';

// the account ids run to tens of kilobytes for a whole territory, so the scope is kept as a hash and only ever compared
function scopeHash(scope: PermissionScope): string {
  return createHash('sha256').update(scopeFingerprint(scope)).digest('hex');
}

export function stateToSave(state: ConversationState): string {
  const kept: Partial<ConversationState> = { ...state };
  delete kept.permissionScope;
  delete kept.sessionId;
  delete kept.restoreTried;
  return JSON.stringify({ version: VERSION, scope: scopeHash(state.permissionScope), state: kept });
}

// trusted only as far as the scope it was saved under, as a held state is, and the account is checked again whatever the scope
export function stateFromSaved(json: string, sessionId: string, scope: PermissionScope): ConversationState | null {
  let saved: { version?: unknown; scope?: unknown; state?: unknown };
  try {
    saved = JSON.parse(json) as typeof saved;
  } catch {
    return null;
  }
  if (!saved || saved.version !== VERSION || !saved.state || typeof saved.state !== 'object') return null;
  const state = saved.state as Partial<ConversationState>;
  const fresh = freshState(sessionId, scope);
  const held = state.activeCustomer ?? null;
  const account = held && scope.custIds.includes(held.custId) ? held : null;
  // the restore is done, so the account-only fallback never puts back an account the rep let go
  if (saved.scope !== scopeHash(scope)) return { ...fresh, activeCustomer: account, restoreTried: true };
  return { ...fresh, ...state, sessionId, permissionScope: scope, activeCustomer: account, restoreTried: true };
}

// the state is in memory, so a thread this process has not seen in this session takes it back from its latest answer before the pipeline reads it
export async function restoreSavedState(
  states: ConversationStateStore,
  threads: { latestState(threadId: string, owner: ThreadOwner): Promise<string | null> },
  sessionId: string,
  scope: PermissionScope,
  threadId: string | undefined,
  warn: (message: string) => void,
): Promise<void> {
  if (!threadId || states.has(sessionId, scope)) return;
  try {
    const saved = await threads.latestState(threadId, { tenantId: scope.tenantId, userId: scope.userId });
    const state = saved ? stateFromSaved(saved, sessionId, scope) : null;
    if (state) states.save(state);
  } catch (e) {
    warn(`could not read the saved state of thread ${threadId}, going on without it: ${(e as Error)?.message ?? String(e)}`);
  }
}
