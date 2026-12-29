import { describe, it, expect } from 'vitest';
import type { PermissionScope } from '@nudge/shared';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a held-back answer is served on "more" before any permission check runs, so the state it sits in has to belong to one person

const PRIVATE_LINE = 'Gross margin: 11.5%';

function seed(store: ConversationStateStore, sessionId: string, scope: PermissionScope): void {
  const s = store.getOrCreate(sessionId, scope);
  s.activeCustomer = { custId: 184, name: 'Held Account', customerType: null };
  s.pendingMore = { lines: [PRIVATE_LINE, 'Orders: 459'], noun: 'figures' };
  s.pendingDetail = { reading: 'private', action: 'private', source: 'private' } as never;
  store.save(s);
}

describe('conversation state belongs to the person who built it', () => {
  it('gives a second user a fresh state under the same session id', () => {
    const store = new ConversationStateStore();
    seed(store, 'shared', scopeFromToken('dana'));
    const theirs = store.getOrCreate('shared', scopeFromToken('priya'));
    expect(theirs.pendingMore).toBeNull();
    expect(theirs.activeCustomer).toBeNull();
    // and the first user still holds what they were served
    expect(store.getOrCreate('shared', scopeFromToken('dana')).pendingMore?.lines).toContain(PRIVATE_LINE);
  });

  it('keeps one tenant out of another for the same user id', () => {
    const store = new ConversationStateStore();
    const here = scopeFromToken('dana');
    seed(store, 'shared', here);
    const elsewhere: PermissionScope = { ...here, tenantId: '1002' };
    expect(store.getOrCreate('shared', elsewhere).pendingMore).toBeNull();
  });

  it("does not read a previous user's held-back figures out to the next one", async () => {
    const store = new ConversationStateStore();
    seed(store, 'shared', scopeFromToken('dana'));
    const r = await pipeline({ state: store }).run('shared', scopeFromToken('priya'), 'more', 'corr');
    expect(r.answer?.written ?? '').not.toContain(PRIVATE_LINE);
    expect(r.answer?.spoken ?? '').not.toContain('11.5');
  });
});

describe('a narrowed permission drops what the wider one was served', () => {
  it('forgets held-back answers when the categories narrow', () => {
    const store = new ConversationStateStore();
    const wide = scopeFromToken('dana');
    seed(store, 's', wide);
    const narrowed: PermissionScope = { ...wide, allowedCategories: wide.allowedCategories.filter((c) => c !== 'Pricing') };
    const s = store.getOrCreate('s', narrowed);
    expect(s.pendingMore).toBeNull();
    expect(s.pendingDetail).toBeNull();
    expect(s.permissionScope).toBe(narrowed);
  });

  it('drops the active account once it is no longer in the territory', () => {
    const store = new ConversationStateStore();
    const wide = scopeFromToken('dana');
    seed(store, 's', wide);
    const smaller: PermissionScope = { ...wide, custIds: wide.custIds.filter((id) => id !== 184) };
    expect(store.getOrCreate('s', smaller).activeCustomer).toBeNull();
  });

  it('keeps the account and the held answer when the scope is unchanged', () => {
    const store = new ConversationStateStore();
    const scope = scopeFromToken('dana');
    seed(store, 's', scope);
    const again = store.getOrCreate('s', { ...scope, custIds: [...scope.custIds] });
    expect(again.pendingMore?.lines).toContain(PRIVATE_LINE);
    expect(again.activeCustomer?.custId).toBe(184);
  });

  it('answers "more" with nothing private once the same person has lost the feed', async () => {
    const store = new ConversationStateStore();
    const wide = scopeFromToken('dana');
    seed(store, 's', wide);
    const narrowed: PermissionScope = { ...wide, allowedCategories: wide.allowedCategories.filter((c) => c !== 'Pricing') };
    const r = await pipeline({ state: store }).run('s', narrowed, 'more', 'corr');
    expect(r.answer?.written ?? '').not.toContain(PRIVATE_LINE);
  });
});
