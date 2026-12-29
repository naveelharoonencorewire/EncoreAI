import { describe, it, expect } from 'vitest';
import type { PortfolioGroup, PortfolioView } from '@nudge/shared';
import type { PortfolioRow } from '../src/data/data-provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { productBeforeAccounts } from '../src/pipeline/words';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a product word said before "customers" reaches no group of that exact name, and was answered with the whole book by sales

const scope = scopeFromToken('dana');
const [a, b] = scope.custIds;

const SALES: Record<string, Array<[number, string, number]>> = {
  'Liquid Tight Conduit': [
    [a, 'Alder Electric', 100],
    [b, 'Birch Electric', 30],
  ],
  'Emt Conduit Caps': [[b, 'Birch Electric', 90]],
  'Electrical conduit coupling': [[a, 'Alder Electric', 7]],
  'Industrial & Commercial Fans': [[b, 'Birch Electric', 400]],
};

class ConduitGroups extends MockDataProvider {
  override async listEntityGroups(): Promise<PortfolioGroup[]> {
    return Object.entries(SALES).map(([name, rows]) => ({ name, accounts: rows.length }));
  }

  override async listPortfolioGroups(): Promise<PortfolioGroup[]> {
    return this.listEntityGroups();
  }

  override async getPortfolio(custIds: number[], view: PortfolioView, limit: number, group?: string, skip = 0): Promise<PortfolioRow[]> {
    if (view !== 'group_leaders') return super.getPortfolio(custIds, view, limit, group, skip);
    return (SALES[group ?? ''] ?? [])
      .filter(([id]) => custIds.includes(id))
      .map(([custId, name, sales]) => ({
        name,
        custId,
        rank: sales,
        currentSales: sales,
        previousSales: null,
        change: null,
        opportunity: null,
        accounts: null,
        orders: null,
        items: 1,
      }))
      .slice(skip, skip + limit);
  }
}

const TYPES = ['CONTRACTOR', 'INDUSTRIAL', 'GOVT.', 'OEM'];

describe('a product said before the accounts', () => {
  it('reads the product from "my biggest conduit customers"', () => {
    expect(productBeforeAccounts('Who are my biggest conduit customers?', TYPES)).toBe('conduit');
    expect(productBeforeAccounts('top 5 lighting accounts', TYPES)).toBe('lighting');
  });

  it('reads no product where the word says what kind of customer', () => {
    expect(productBeforeAccounts('Who are my biggest electrical customers?', TYPES)).toBeNull();
    expect(productBeforeAccounts('my top commercial accounts', TYPES)).toBeNull();
  });

  it('reads no product where the word is one of their customer types', () => {
    expect(productBeforeAccounts('Who are my biggest industrial customers?', TYPES)).toBeNull();
    expect(productBeforeAccounts('my largest OEM customers', TYPES)).toBeNull();
    expect(productBeforeAccounts('largest contractors accounts', TYPES)).toBeNull();
  });

  it('reads nothing when no word stands before the accounts', () => {
    expect(productBeforeAccounts('Who are my biggest customers?', TYPES)).toBeNull();
  });
});

describe('the largest buyers of a product the rep names before the accounts', () => {
  it('ranks the accounts across every group the word reaches', async () => {
    const r = await pipeline({ data: new ConduitGroups() }).run('g308', scope, 'Who are my biggest conduit customers?', 'c308');
    const w = r.answer?.written ?? '';
    expect(r.tool).toBe('GetPortfolio');
    expect(w).toContain('your largest accounts in conduit');
    expect(w).toContain('Groups read:');
    expect(w.indexOf('Birch Electric')).toBeLessThan(w.indexOf('Alder Electric'));
  });

  it('does the same for "largest customers in conduit", where no group is named exactly conduit', async () => {
    const r = await pipeline({ data: new ConduitGroups() }).run('g308b', scope, 'Who are my largest customers in conduit?', 'c308b');
    expect(r.answer?.written ?? '').toContain('your largest accounts in conduit');
  });

  it('leaves "my biggest electrical customers" to the accounts, though a group holds the word', async () => {
    const r = await pipeline({ data: new ConduitGroups() }).run('g308c', scope, 'Who are my biggest electrical customers?', 'c308c');
    expect(r.answer?.written ?? '').not.toContain('Groups read:');
  });
});
