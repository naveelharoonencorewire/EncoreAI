import { describe, it, expect } from 'vitest';
import type { PermissionScope } from '@nudge/shared';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { CacheService } from '../src/cache/cache.service';
import type { CustomerRecord, NudgeDataProvider } from '../src/data/data-provider';

// a type field holding a placeholder is never shown as the account's type when accounts are offered back

const scope: PermissionScope = {
  tenantId: '1002',
  userId: 'u1',
  displayName: 'Rep',
  roles: ['rep'],
  custIds: [],
  allowedCategories: [],
  assignedCount: 0,
};

function service(rows: CustomerRecord[]): EntityResolutionService {
  return new EntityResolutionService({ listCustomers: async () => rows } as unknown as NudgeDataProvider, new CacheService());
}

describe('accounts offered back whose type is a placeholder', () => {
  it('labels two of one name by their numbers alone, and a typed one by its type', async () => {
    const r = await service([
      { custId: 1, name: '3E', customerType: 'No Type Listed-', accountNumber: '57549', aliases: [] },
      { custId: 2, name: '3E', customerType: 'OEM-', accountNumber: '55945', aliases: [] },
    ]).resolve('3E', scope, 'text');
    expect(r.status).toBe('ambiguous');
    expect(r.candidates?.map((c) => c.label)).toEqual(['account 57549', 'OEM, account 55945']);
  });
});
