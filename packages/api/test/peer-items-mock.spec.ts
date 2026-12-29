import { afterEach, describe, expect, it, vi } from 'vitest';
import type sql from 'mssql';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { LINE_ITEMS } from '../src/data/mock/mock-fixtures';
import type { ItemRaw } from '../src/data/item-facts';
import { getGroupPerformanceInPeriod } from '../src/data/sql/group-reads';

// the offline double answers as the SQL read does, so a fixture suite exercises the same rows a rep would see

const GROUP = 'Peer Order Check';
const ME = 990001;
const B = 990002;
const C = 990003;

function item(code: string, annualSales: number): ItemRaw {
  return {
    productCategory: GROUP,
    itemCode: code,
    itemDescription: null,
    annualSales,
    annualQty: 1,
    annualInvoices: 1,
    annualGpRate: null,
  };
}

afterEach(() => {
  for (const id of [ME, B, C]) delete LINE_ITEMS[id];
});

describe('the mock peer group items', () => {
  it('breaks a tie on accounts by sales, then code, and counts no item they bought nothing of as theirs', async () => {
    LINE_ITEMS[ME] = [item('X', 0)];
    LINE_ITEMS[B] = [item('Y', 500), item('X', 100), item('Z', 50)];
    LINE_ITEMS[C] = [item('W', 50)];
    const rows = await new MockDataProvider().getPeerGroupItems(ME, GROUP, 10);
    expect(rows.map((r) => r.code)).toEqual(['Y', 'X', 'W', 'Z']);
    expect(rows.find((r) => r.code === 'X')?.theyBuy).toBe(false);
  });

  it('still marks an item they buy', async () => {
    LINE_ITEMS[ME] = [item('X', 10)];
    LINE_ITEMS[B] = [item('X', 100)];
    const rows = await new MockDataProvider().getPeerGroupItems(ME, GROUP, 10);
    expect(rows).toEqual([{ code: 'X', description: null, accounts: 1, theyBuy: true }]);
  });
});

describe('the group performance window', () => {
  it('refuses a window past a year before it reads anything', async () => {
    const scoped = vi.fn(async () => ({}) as unknown as sql.Request);
    await expect(getGroupPerformanceInPeriod(scoped, 1, 366)).rejects.toThrow(RangeError);
    await expect(getGroupPerformanceInPeriod(scoped, 1, 0)).rejects.toThrow(RangeError);
    expect(scoped).not.toHaveBeenCalled();
  });
});
