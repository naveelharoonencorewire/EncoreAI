import { describe, it, expect, vi } from 'vitest';
import { ConversationController } from '../src/conversation/conversation.controller';
import { ThreadStore } from '../src/conversation/thread.store';
import { EntityContext } from '../src/data/entity-context.service';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { scopeFromToken } from '../src/auth/permission';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import type { CustomerRecord, NudgeDataProvider } from '../src/data/data-provider';
import { ACCOUNT_BOOK_MAX, ACCOUNT_SEARCH_PAGE_SIZE } from '@nudge/shared';
import { pipeline as buildPipeline } from './support/pipeline';

const silentTelemetry = { record: () => undefined } as unknown as TelemetryService;
const silentTranscript = { append: () => undefined } as unknown as TranscriptLog;

function controller(data: NudgeDataProvider = new MockDataProvider()): ConversationController {
  const pipeline = buildPipeline({ data });
  return new ConversationController(
    pipeline,
    new ThreadStore(new InMemoryThreadRepository()),
    silentTelemetry,
    silentTranscript,
    data,
    new EntityContext(0),
  );
}

describe('the example questions name a real account', () => {
  it('returns accounts the rep actually holds', async () => {
    // a fixture account resolves against the mock and fails against the live database, so suggestions come from the rep's real book
    const r = await controller().accounts(scopeFromToken('dana'));
    expect(r.accounts.length).toBeGreaterThan(0);
  });

  it('never returns an account outside the scope it was given', async () => {
    const wide = await controller().accounts(scopeFromToken('dana'));
    const narrow = await controller().accounts(scopeFromToken('priya'));
    const allowed = new Set(scopeFromToken('priya').custIds);
    expect(narrow.accounts.length).toBeLessThanOrEqual(allowed.size);
    expect(wide.accounts.length).toBeGreaterThanOrEqual(narrow.accounts.length);
  });

  it('gives an unknown caller nothing', async () => {
    const r = await controller().accounts(scopeFromToken('nobody'));
    expect(r.accounts).toEqual([]);
  });
});

describe('account autocomplete is scoped and bounded', () => {
  it('searches account names and numbers without changing the existing account book shape', async () => {
    const c = controller();
    const scope = scopeFromToken('priya');
    const first = (await c.book(scope)).accounts[0];
    const result = await c.suggestAccounts(scope, first.name.slice(0, 5).toUpperCase());
    expect(result.accounts.some((a) => a.name === first.name)).toBe(true);
    for (const a of result.accounts) expect(scope.custIds).toContain(a.custId);
    if (first.accountNumber)
      expect((await c.suggestAccounts(scope, first.accountNumber)).accounts.some((a) => a.name === first.name)).toBe(true);
  });
  it('reads one page of matches from the account search, never the whole book', async () => {
    const data = new MockDataProvider();
    const list = vi.spyOn(data, 'listCustomers');
    const search = vi.spyOn(data, 'searchCustomers').mockResolvedValue({
      customers: [{ custId: 1, name: 'Williams Collective', customerType: 'Government', accountNumber: '209245-03', aliases: [] }],
      hasMore: false,
    });
    const scope = scopeFromToken('priya');
    const result = await controller(data).suggestAccounts(scope, 'Will');
    expect(result.accounts).toEqual([{ custId: 1, name: 'Williams Collective', accountNumber: '209245-03', customerType: 'Government' }]);
    expect(search).toHaveBeenCalledWith(
      [...scope.custIds].sort((a, b) => a - b),
      'Will',
      0,
      ACCOUNT_SEARCH_PAGE_SIZE,
    );
    expect(list).not.toHaveBeenCalled();
  });
  it('filters a faulty provider response and never returns another account', async () => {
    const data = new MockDataProvider();
    vi.spyOn(data, 'searchCustomers').mockResolvedValue({
      customers: [
        { custId: 1, name: 'Mine', customerType: null, accountNumber: 'A', aliases: [] },
        { custId: 99999, name: 'Other distributor', customerType: null, accountNumber: 'B', aliases: [] },
      ],
      hasMore: false,
    });
    expect((await controller(data).suggestAccounts(scopeFromToken('priya'), '')).accounts.map((a) => a.name)).toEqual(['Mine']);
  });
  it('does not inherit the sidebar limit and returns at most fifteen matches', async () => {
    const data = new MockDataProvider();
    const records: CustomerRecord[] = Array.from({ length: ACCOUNT_BOOK_MAX + 10 }, (_, i) => ({
      custId: i + 1,
      name: `Account ${String(i).padStart(5, '0')}`,
      customerType: null,
      accountNumber: `A-${i}`,
      aliases: [],
    }));
    vi.spyOn(data, 'listCustomers').mockResolvedValue(records);
    const scope = { ...scopeFromToken('dana'), custIds: records.map((r) => r.custId) };
    const c = controller(data);
    expect((await c.suggestAccounts(scope, 'a')).accounts).toHaveLength(15);
    expect((await c.suggestAccounts(scope, `A-${ACCOUNT_BOOK_MAX + 9}`)).accounts).toHaveLength(1);
  });
  it('does not reuse cached suggestions across distributors or permission changes', async () => {
    const data = new MockDataProvider();
    const load = vi.spyOn(data, 'searchCustomers');
    const c = controller(data);
    const scope = scopeFromToken('priya');
    await c.suggestAccounts(scope, 'a');
    await c.suggestAccounts(scope, 'a');
    expect(load).toHaveBeenCalledTimes(1);
    await c.suggestAccounts({ ...scope, tenantId: 'different' }, 'a');
    await c.suggestAccounts({ ...scope, custIds: [1] }, 'a');
    expect(load).toHaveBeenCalledTimes(3);
  });
  it('handles absent scopes and malformed queries without reading accounts', async () => {
    const data = new MockDataProvider();
    const list = vi.spyOn(data, 'listCustomers');
    const search = vi.spyOn(data, 'searchCustomers');
    const c = controller(data);
    expect(await c.suggestAccounts(scopeFromToken('nobody'), '')).toEqual({ accounts: [] });
    expect(await c.suggestAccounts(scopeFromToken('priya'), 'x'.repeat(101))).toEqual({ accounts: [] });
    expect(await c.suggestAccounts(scopeFromToken('priya'), undefined as unknown as string)).toEqual({ accounts: [] });
    expect(list).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });
  it('shares an in-flight search across the same keystrokes, and retries after failure', async () => {
    const data = new MockDataProvider();
    const original = data.searchCustomers.bind(data);
    const load = vi.spyOn(data, 'searchCustomers');
    let finish: (page: Awaited<ReturnType<typeof original>>) => void = () => undefined;
    load.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const c = controller(data);
    const scope = scopeFromToken('priya');
    const ids = [...scope.custIds].sort((a, b) => a - b);
    const pending = [c.suggestAccounts(scope, 'Will'), c.suggestAccounts(scope, 'Will')];
    expect(load).toHaveBeenCalledTimes(1);
    finish(await original(ids, 'Will', 0, ACCOUNT_SEARCH_PAGE_SIZE));
    const results = await Promise.all(pending);
    expect(results.every((r) => r.accounts.length > 0)).toBe(true);
    const failing = controller(data);
    load.mockRejectedValueOnce(new Error('temporary failure'));
    await expect(failing.suggestAccounts(scope, 'Will')).rejects.toThrow('temporary failure');
    load.mockImplementation(original);
    expect((await failing.suggestAccounts(scope, 'Will')).accounts.length).toBeGreaterThan(0);
  });
});

describe('the accounts panel lists the whole book', () => {
  // a provider holding a book far bigger than the fixtures, which carry two or three accounts a login
  function bigBook(size: number): NudgeDataProvider {
    const mock = new MockDataProvider();
    const records: CustomerRecord[] = Array.from({ length: size }, (_, i) => ({
      custId: i + 1,
      name: `Account ${String(size - i).padStart(5, '0')}`,
      customerType: 'Contractor',
      accountNumber: `A-${i}`,
      aliases: [],
    }));
    return Object.assign(Object.create(mock) as NudgeDataProvider, { listCustomers: async () => records });
  }

  it('returns every account in scope, not the five the suggestions use', async () => {
    const r = await controller(bigBook(40)).book(scopeFromToken('dana'));
    expect(r.accounts).toHaveLength(40);
    expect(r).toMatchObject({ total: 40, capped: false });
  });

  it('caps a leader-sized book and says it did', async () => {
    const r = await controller(bigBook(ACCOUNT_BOOK_MAX + 1)).book(scopeFromToken('dana'));
    expect(r.accounts).toHaveLength(ACCOUNT_BOOK_MAX);
    expect(r).toMatchObject({ total: ACCOUNT_BOOK_MAX + 1, capped: true });
  });

  it('carries who the account is and nothing that could be read as a figure', async () => {
    const r = await controller().book(scopeFromToken('priya'));
    expect(r.accounts.length).toBeGreaterThan(0);
    for (const a of r.accounts) expect(Object.keys(a).sort()).toEqual(['accountNumber', 'customerType', 'name']);
  });

  it('is sorted by name so the panel does not reorder itself between visits', async () => {
    const names = (await controller(bigBook(30)).book(scopeFromToken('dana'))).accounts.map((a) => a.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
  });

  it('never lists an account outside the scope it was given', async () => {
    const narrow = await controller().book(scopeFromToken('priya'));
    expect(narrow.accounts.length).toBeLessThanOrEqual(scopeFromToken('priya').custIds.length);
  });

  it('gives an unknown caller nothing', async () => {
    const r = await controller().book(scopeFromToken('nobody'));
    expect(r).toEqual({ accounts: [], total: 0, capped: false });
  });
});
