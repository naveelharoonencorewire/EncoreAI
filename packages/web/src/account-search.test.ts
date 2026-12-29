import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountSearchResponse } from '@nudge/shared';
import { AccountSearch } from './account-search';

const page = (id: string, nextOffset: number | null = null): AccountSearchResponse => ({
  accounts: [{ id, name: `Customer ${id}`, accountNumber: id, customerType: null }],
  totalAccounts: 5001,
  nextOffset,
});
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('customer search requests and pagination', () => {
  it('loads the first page immediately and debounces rapid typing into one search', async () => {
    const load = vi.fn(async () => page('first', 50));
    const changed = vi.fn();
    const search = new AccountSearch(load, changed);
    search.search('', true);
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledTimes(1);
    for (const query of ['s', 'sc', 'sch', 'schuler']) {
      search.search(query);
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(load).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(150);
    expect(load).toHaveBeenCalledTimes(2);
    expect(load.mock.calls[1]).toEqual(['schuler', 0, expect.any(AbortSignal)]);
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ query: 'schuler', loading: false }));
  });

  it('aborts old requests and ignores results even when a server finishes them out of order', async () => {
    const old = deferred<AccountSearchResponse>();
    const latest = deferred<AccountSearchResponse>();
    const load = vi
      .fn<(q: string, offset: number, signal: AbortSignal) => Promise<AccountSearchResponse>>()
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(latest.promise);
    const changed = vi.fn();
    const search = new AccountSearch(load, changed);
    search.search('Williams', true);
    search.search('Schuler', true);
    expect(load.mock.calls[0][2].aborted).toBe(true);
    latest.resolve(page('schuler'));
    await vi.advanceTimersByTimeAsync(0);
    old.resolve(page('williams'));
    await vi.advanceTimersByTimeAsync(0);
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ accounts: page('schuler').accounts, query: 'Schuler' }));
  });

  it('replaces each page to keep the menu small and resets pagination for a new search', async () => {
    const load = vi
      .fn<(q: string, offset: number, signal: AbortSignal) => Promise<AccountSearchResponse>>()
      .mockResolvedValueOnce(page('1', 50))
      .mockResolvedValueOnce(page('51', 100))
      .mockResolvedValueOnce(page('1', 50))
      .mockResolvedValueOnce(page('target'));
    const changed = vi.fn();
    const search = new AccountSearch(load, changed);
    search.search('', true);
    await vi.advanceTimersByTimeAsync(0);
    search.next();
    search.next(); // no duplicate page request while loading
    await vi.advanceTimersByTimeAsync(0);
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 50, accounts: page('51').accounts }));
    search.previous();
    await vi.advanceTimersByTimeAsync(0);
    search.search('target', true);
    await vi.advanceTimersByTimeAsync(0);
    expect(load.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['', 0],
      ['', 50],
      ['', 0],
      ['target', 0],
    ]);
  });

  it('shows a retryable error instead of claiming the user has no assigned accounts', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('Connection lost')).mockResolvedValueOnce(page('found'));
    const changed = vi.fn();
    const search = new AccountSearch(load, changed);
    search.search('customer', true);
    await vi.advanceTimersByTimeAsync(0);
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ error: 'Connection lost', loading: false }));
    search.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(load.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['customer', 0],
      ['customer', 0],
    ]);
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ error: null, accounts: page('found').accounts }));
  });

  it('does not apply old-user responses or queued searches after the panel is replaced', async () => {
    const pending = deferred<AccountSearchResponse>();
    const load = vi.fn(() => pending.promise);
    const changed = vi.fn();
    const search = new AccountSearch(load, changed);
    search.search('', true);
    search.dispose();
    changed.mockClear();
    pending.resolve(page('old-user'));
    await vi.advanceTimersByTimeAsync(0);
    expect(changed).not.toHaveBeenCalled();
    search.search('queued');
    search.dispose();
    await vi.advanceTimersByTimeAsync(300);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('clears a search immediately and ignores stale failures', async () => {
    const pending = deferred<AccountSearchResponse>();
    const load = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(page('first', 50));
    const changed = vi.fn();
    const search = new AccountSearch(load, changed);
    search.search('old', true);
    search.search('');
    await vi.advanceTimersByTimeAsync(0);
    pending.reject(new Error('Old request failed'));
    await vi.advanceTimersByTimeAsync(0);
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ query: '', loading: false, error: null }));
  });
});
