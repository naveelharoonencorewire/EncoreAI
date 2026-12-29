import { afterEach, describe, expect, it, vi } from 'vitest';
import type sql from 'mssql';
import { ACCOUNT_SEARCH_PAGE_SIZE, ACCOUNT_SEARCH_QUERY_MAX } from '@nudge/shared';
import type { PermissionScope } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { CustomerSearchService } from '../src/conversation/customer-search.service';
import { EntityContext } from '../src/data/entity-context.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { searchCustomerRecords } from '../src/data/customer-search';
import { searchCustomers } from '../src/data/sql/customer-reads';
import type { CustomerRecord, CustomerSearchPage } from '../src/data/data-provider';

const records: CustomerRecord[] = Array.from({ length: 5001 }, (_, i) => ({
  custId: i + 1,
  name: `Customer ${String(i + 1).padStart(5, '0')}`,
  accountNumber: `A-${i + 1}`,
  customerType: 'Contractor',
  aliases: [],
}));
const scope: PermissionScope = { ...scopeFromToken('dana'), custIds: records.map((c) => c.custId) };

class Directory extends MockDataProvider {
  override async listCustomers(ids: number[]) {
    const allowed = new Set(ids);
    return records.filter((c) => allowed.has(c.custId));
  }
}

afterEach(() => vi.useRealTimers());

describe('searching the full assigned customer list', () => {
  it('finds a customer beyond the old 2,000-account cap without loading the directory', async () => {
    const data = new Directory();
    const read = vi.spyOn(data, 'searchCustomers');
    const search = new CustomerSearchService(data, new EntityContext(1001));
    const result = await search.search(scope, 'Customer 05001');
    expect(result.accounts).toEqual([expect.objectContaining({ id: '5001', accountNumber: 'A-5001', name: 'Customer 05001' })]);
    expect(read).toHaveBeenCalledWith(scope.custIds, 'Customer 05001', 0, 50);
    expect(result.totalAccounts).toBe(5001);
    expect(result.nextOffset).toBeNull();
  });

  it('returns small stable pages and can reach the final account', async () => {
    const search = new CustomerSearchService(new Directory(), new EntityContext(1001));
    const first = await search.search(scope);
    expect(first.accounts).toHaveLength(ACCOUNT_SEARCH_PAGE_SIZE);
    expect(first.nextOffset).toBe(50);
    const second = await search.search(scope, '', String(first.nextOffset));
    expect(second.accounts[0].id).toBe('51');
    const last = await search.search(scope, '', '5000');
    expect(last.accounts.map((c) => c.id)).toEqual(['5001']);
    expect(last.nextOffset).toBeNull();
  });

  it('leaves out assigned accounts with no answer layer, and never adds unassigned accounts', async () => {
    const data = new Directory();
    const read = vi.spyOn(data, 'searchCustomers');
    const search = new CustomerSearchService(data, new EntityContext(1001));
    const narrow = { ...scope, custIds: [1, 1], unansweredCustIds: [5001] };
    const result = await search.search(narrow, 'Customer');
    expect(result.accounts).toEqual([expect.objectContaining({ id: '1' })]);
    expect(read).toHaveBeenCalledWith([1], 'Customer', 0, 50);
    expect(result.totalAccounts).toBe(1);
    expect((await search.search(narrow, 'Customer 00002')).accounts).toEqual([]);
    expect((await search.search({ ...narrow, custIds: [] })).accounts).toEqual([]);
  });

  it('does not serve a cached result across users, tenants, assignments or source switches', async () => {
    const data = new Directory();
    const read = vi.spyOn(data, 'searchCustomers');
    const entities = new EntityContext(1001);
    const search = new CustomerSearchService(data, entities);
    const start = { ...scope, custIds: [1], unansweredCustIds: [2] };
    await search.search(start);
    for (const next of [
      { ...start, userId: 'other' },
      { ...start, tenantId: 'other' },
      { ...start, custIds: [2] },
    ]) {
      const page = await search.search(next);
      expect(page.accounts.every((c) => next.custIds.includes(Number(c.id)))).toBe(true);
    }
    await entities.run(1002, () => search.search(start));
    expect(read).toHaveBeenCalledTimes(5);
  });

  it('coalesces simultaneous queries, expires cached pages, and retries failures', async () => {
    vi.useFakeTimers();
    const data = new Directory();
    const read = vi.spyOn(data, 'searchCustomers');
    const search = new CustomerSearchService(data, new EntityContext(1001));
    const [one, two] = await Promise.all([search.search(scope, '5001'), search.search(scope, '5001')]);
    expect(one).toEqual(two);
    expect(read).toHaveBeenCalledTimes(1);
    await search.search(scope, '5001');
    expect(read).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30_001);
    await search.search(scope, '5001');
    expect(read).toHaveBeenCalledTimes(2);
    read.mockRejectedValueOnce(new Error('temporary outage'));
    await expect(search.search(scope, 'failure')).rejects.toThrow('temporary outage');
    await expect(search.search(scope, 'failure')).resolves.toMatchObject({ accounts: [] });
  });

  it('keeps cache memory bounded as users enter different queries', async () => {
    const data = new Directory();
    const read = vi.spyOn(data, 'searchCustomers').mockResolvedValue({ customers: [], hasMore: false });
    const search = new CustomerSearchService(data, new EntityContext(1001));
    for (let i = 0; i <= 200; i++) await search.search(scope, String(i));
    await search.search(scope, '0');
    expect(read).toHaveBeenCalledTimes(202);
  });

  it.each([
    [[], '0'],
    ['a'.repeat(ACCOUNT_SEARCH_QUERY_MAX + 1), '0'],
    ['', '-1'],
    ['', '1.5'],
    ['', []],
    ['', '2147483647'],
  ])('rejects invalid query/offset input (%j, %j)', async (q, offset) => {
    await expect(new CustomerSearchService(new Directory(), new EntityContext(1001)).search(scope, q, offset)).rejects.toThrow();
  });
});

describe('literal customer matching and ordering', () => {
  const rows: CustomerRecord[] = [
    { ...records[0], custId: 1, name: 'Acme Electric', accountNumber: '209245-03' },
    { ...records[0], custId: 2, name: 'An Acme Distributor', accountNumber: 'ACME' },
    { ...records[0], custId: 3, name: 'Acme', accountNumber: 'ACME-3' },
    { ...records[0], custId: 4, name: 'Acme', accountNumber: 'ACME-4' },
    { ...records[0], custId: 5, name: '100%_ [Acme] Café', accountNumber: 'SPECIAL' },
  ];
  it('ranks exact account number then exact name then prefixes, with stable duplicate-name ordering', () => {
    expect(searchCustomerRecords(rows, 'acme', 0, 50).customers.map((c) => c.custId)).toEqual([2, 3, 4, 1, 5]);
  });
  it('matches multiple words and account numbers with their punctuation intact', () => {
    expect(searchCustomerRecords(rows, 'electric 209245', 0, 50).customers.map((c) => c.custId)).toEqual([1]);
    expect(searchCustomerRecords(rows, '209245-03', 0, 50).customers.map((c) => c.custId)).toEqual([1]);
    expect(searchCustomerRecords(rows, '%_', 0, 50).customers.map((c) => c.custId)).toEqual([5]);
    expect(searchCustomerRecords(rows, 'cafe', 0, 50).customers.map((c) => c.custId)).toEqual([5]);
  });
});

describe('SQL search uses one bounded, scoped, parameterized read', () => {
  it('handles thousands of IDs in one query and escapes literal wildcard characters', async () => {
    const input = new Map<string, unknown>();
    let sent = '';
    const request = {
      input: (name: string, _type: unknown, value: unknown) => {
        input.set(name, value);
        return request;
      },
      query: async (text: string) => {
        sent = text;
        return {
          recordset: Array.from({ length: 51 }, (_, i) => ({
            cust_id: i + 1,
            cust_nm: `A${i}`,
            cust_grp_1: null,
            entity_cust_id: '001-02',
          })),
        };
      },
    };
    const result = await searchCustomers(async () => request as unknown as sql.Request, scope.custIds, "%_[]~ O'Neil", 50, 50);
    expect(input.get('term0')).toBe('%~%~_~[~]~~%');
    expect(input.get('term1')).toBe("%O'Neil%");
    expect(input.get('take')).toBe(51);
    expect(input.get('offset')).toBe(50);
    expect(JSON.parse(String(input.get('ids')))).toHaveLength(5001);
    expect(sent).toContain('c.entity_id = @entityId');
    expect(sent).toContain('OPENJSON(@ids)');
    expect(sent).toContain('OFFSET @offset ROWS FETCH NEXT @take ROWS ONLY');
    expect(sent).not.toContain("O'Neil");
    expect(result.customers).toHaveLength(50);
    expect(result.customers[0].accountNumber).toBe('001-02');
    expect(result.hasMore).toBe(true);
  });
  it('does not read the database for an empty territory', async () => {
    const scoped = vi.fn();
    await expect(searchCustomers(scoped, [], '', 0, 50)).resolves.toEqual({ customers: [], hasMore: false } satisfies CustomerSearchPage);
    expect(scoped).not.toHaveBeenCalled();
  });
});
