import { describe, it, expect } from 'vitest';
import type { PermissionScope } from '@nudge/shared';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { CacheService } from '../src/cache/cache.service';
import type { CustomerRecord, NudgeDataProvider } from '../src/data/data-provider';

// the first words of an account name typed with no gap between them still name that account

const scope: PermissionScope = {
  tenantId: '1002',
  userId: 'u1',
  displayName: 'Rep',
  roles: ['rep'],
  custIds: [],
  allowedCategories: [],
  assignedCount: 0,
};

function service(names: readonly string[]): EntityResolutionService {
  const rows: CustomerRecord[] = names.map((name, i) => ({ custId: i + 1, name, customerType: 'OEM', aliases: [] }));
  return new EntityResolutionService({ listCustomers: async () => rows } as unknown as NudgeDataProvider, new CacheService());
}

describe('an account name typed with its first words run together', () => {
  const book = ['3 GALS INDUSTRIAL', '1TRAQ', 'GREENHECK FAN COMPANY', 'BLUE SKY SUPPLY', 'BLUE SKYLINE INC'];

  it('resolves "3gals" to 3 GALS INDUSTRIAL', async () => {
    const r = await service(book).resolve('3gals', scope, 'text');
    expect(r.status).toBe('resolved');
    expect(r.customer?.name).toBe('3 GALS INDUSTRIAL');
  });

  it('resolves "greenheckfan" to GREENHECK FAN COMPANY', async () => {
    const r = await service(book).resolve('greenheckfan', scope, 'text');
    expect(r.customer?.name).toBe('GREENHECK FAN COMPANY');
  });

  it('matches only where the run ends on a word of the name, never inside one', async () => {
    const r = await service(book).resolve('3gal', scope, 'text');
    expect(r.customer?.name).not.toBe('3 GALS INDUSTRIAL');
    const sky = await service(book).resolve('bluesky', scope, 'text');
    expect(sky.customer?.name).toBe('BLUE SKY SUPPLY');
  });

  it('leaves a word that runs no names together alone', async () => {
    const r = await service(book).resolve('graybar', scope, 'text');
    expect(r.status).toBe('none');
  });
});
