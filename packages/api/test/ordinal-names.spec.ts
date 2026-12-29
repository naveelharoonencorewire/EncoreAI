import { describe, it, expect } from 'vitest';
import type { PermissionScope } from '@nudge/shared';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { CacheService } from '../src/cache/cache.service';
import type { CustomerRecord, NudgeDataProvider } from '../src/data/data-provider';

// "first" heard for the 1ST in an account's name is that account, where it was offered back or asked about on the web

const scope: PermissionScope = {
  tenantId: '1002',
  userId: 'u1',
  displayName: 'Rep',
  roles: ['rep'],
  custIds: [],
  allowedCategories: [],
  assignedCount: 0,
};

const BOOK = ['1 HOUR DRAIN', '1ST GEN REALTY', '1ST KLAS MARINA', 'FIRST CHOICE ELECTRIC', 'SECOND STREET SUPPLY', '3RD COAST CONTROLS'];

function service(names: readonly string[] = BOOK): EntityResolutionService {
  const rows: CustomerRecord[] = names.map((name, i) => ({ custId: i + 1, name, customerType: 'Contractor', aliases: [] }));
  return new EntityResolutionService({ listCustomers: async () => rows } as unknown as NudgeDataProvider, new CacheService());
}

describe('an ordinal said as a word and written as digits in the name', () => {
  it('resolves a spoken name to the account', async () => {
    for (const [said, name] of [
      ['First Gen Realty', '1ST GEN REALTY'],
      ['first klas marina', '1ST KLAS MARINA'],
      ['Third Coast Controls', '3RD COAST CONTROLS'],
    ]) {
      const r = await service().resolve(said, scope, 'voice');
      expect(r.status, said).toBe('resolved');
      expect(r.customer?.name, said).toBe(name);
    }
  });

  it('resolves the digits heard for a name spelt out', async () => {
    const r = await service().resolve('1st Choice Electric', scope, 'voice');
    expect(r.status).toBe('resolved');
    expect(r.customer?.name).toBe('FIRST CHOICE ELECTRIC');
  });

  it('resolves the same typed', async () => {
    const r = await service().resolve('first gen realty', scope, 'text');
    expect(r.status).toBe('resolved');
    expect(r.customer?.name).toBe('1ST GEN REALTY');
  });

  it('keeps a name whose ordinal is a word in its own spelling', async () => {
    const r = await service().resolve('Second Street Supply', scope, 'voice');
    expect(r.status).toBe('resolved');
    expect(r.customer?.name).toBe('SECOND STREET SUPPLY');
  });

  it('takes the name as said when the book holds it both ways', async () => {
    const r = await service(['1ST GEN REALTY', 'FIRST GEN REALTY']).resolve('First Gen Realty', scope, 'voice');
    expect(r.status).toBe('resolved');
    expect(r.customer?.name).toBe('FIRST GEN REALTY');
  });
});
