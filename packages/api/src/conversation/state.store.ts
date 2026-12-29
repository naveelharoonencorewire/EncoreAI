import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { checkTurn } from '../common/turn-cancellation';
import type { ConversationState, PermissionScope } from '@nudge/shared';

export const STATE_IDLE_MS = 12 * 60 * 60 * 1000;
export const MAX_STATES = 20_000;

// per process and in memory, so a state left idle is let go and its thread takes it back from its latest answer, as after a restart (saved-state.ts)
@Injectable()
export class ConversationStateStore {
  // in least recently used order, since a key is moved to the end each time it is used
  private readonly states = new Map<string, { state: ConversationState; at: number }>();
  private readonly staged = new AsyncLocalStorage<{ state: ConversationState }>();
  idleMs = STATE_IDLE_MS;
  maxStates = MAX_STATES;
  now: () => number = () => Date.now();

  private keep(key: string, state: ConversationState): void {
    this.states.delete(key);
    this.states.set(key, { state, at: this.now() });
    const cutoff = this.now() - this.idleMs;
    for (const [k, held] of this.states) {
      if (held.at > cutoff && this.states.size <= this.maxStates) break;
      this.states.delete(k);
    }
  }

  async isolate<T>(
    before: ConversationState,
    run: () => Promise<T>,
    capture?: (snapshot: () => ConversationState) => void,
  ): Promise<{ result: T; state: ConversationState }> {
    const held = { state: structuredClone(before) };
    // a stop may need the resolved subject before the answer is written, never the unfinished answer
    capture?.(() => structuredClone(held.state));
    const result = await this.staged.run(held, run);
    return { result, state: held.state };
  }

  getOrCreate(sessionId: string, scope: PermissionScope): ConversationState {
    checkTurn();
    const staged = this.staged.getStore();
    if (staged) return staged.state;
    const key = keyFor(sessionId, scope);
    let s = this.states.get(key)?.state;
    if (!s) {
      s = freshState(sessionId, scope);
      this.keep(key, s);
      return s;
    }
    // a held-back answer is read out on "more" before anything is checked again, so a narrower scope must not inherit what the wider one was served
    if (scopeFingerprint(s.permissionScope) !== scopeFingerprint(scope)) {
      const kept = s.activeCustomer && scope.custIds.includes(s.activeCustomer.custId) ? s.activeCustomer : null;
      s = freshState(sessionId, scope);
      s.activeCustomer = kept;
      this.keep(key, s);
      return s;
    }
    s.permissionScope = scope;
    this.keep(key, s);
    return s;
  }

  // the state a request left behind, never made here, so saving it after the answer cannot reset it
  peek(sessionId: string, scope: PermissionScope): ConversationState | null {
    const s = this.states.get(keyFor(sessionId, scope))?.state;
    return s && scopeFingerprint(s.permissionScope) === scopeFingerprint(scope) ? s : null;
  }

  has(sessionId: string, scope: PermissionScope): boolean {
    return this.states.has(keyFor(sessionId, scope));
  }

  save(s: ConversationState): void {
    checkTurn();
    s.updatedAt = new Date().toISOString();
    const staged = this.staged.getStore();
    if (staged) {
      staged.state = s;
      return;
    }
    this.keep(keyFor(s.sessionId, s.permissionScope), s);
  }
}

// the session id comes from the browser, so on its own it is a name anyone can reuse and not an owner
function keyFor(sessionId: string, scope: PermissionScope): string {
  return `${scope.tenantId}|${scope.userId}|${sessionId}`;
}

export function scopeFingerprint(scope: PermissionScope): string {
  const ids = (list: readonly number[] | undefined): string => [...(list ?? [])].sort((a, b) => a - b).join(',');
  return `${ids(scope.custIds)}#${ids(scope.unansweredCustIds)}#${[...scope.allowedCategories].sort().join(',')}`;
}

export function freshState(sessionId: string, scope: PermissionScope): ConversationState {
  return {
    sessionId,
    permissionScope: scope,
    activeCustomer: null,
    activeCategory: null,
    activeRegion: null,
    activePeriod: null,
    lastIntent: null,
    lastBundle: null,
    pendingClarification: null,
    pendingFollowUp: null,
    pendingMore: null,
    pendingPage: null,
    pendingDetail: null,
    clarifyStreak: 0,
    updatedAt: new Date().toISOString(),
  };
}
