import { describe, it, expect } from 'vitest';
import type { PermissionScope } from '@nudge/shared';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { CacheService } from '../src/cache/cache.service';
import type { CustomerRecord, NudgeDataProvider } from '../src/data/data-provider';

// with the hyphen dropped MID-EASTERN COLD STO reads mideastern, so a four letter word typed alone matched it from inside

const scope: PermissionScope = {
  tenantId: '1004',
  userId: 'u1',
  displayName: 'Rep',
  roles: ['rep'],
  custIds: [],
  allowedCategories: [],
  assignedCount: 0,
};

function service(names: readonly string[]): EntityResolutionService {
  const rows: CustomerRecord[] = names.map((name, i) => ({ custId: i + 1, name, customerType: 'Retail', aliases: [] }));
  return new EntityResolutionService({ listCustomers: async () => rows } as unknown as NudgeDataProvider, new CacheService());
}

const BOOK = ['MID-EASTERN COLD STO', 'ADVANCED SOLAR HEATI', '10-8 EMERGENCY VEHICLE SERVICE', 'UNITED ELECTRIC SUPP'];

describe('part of an account name', () => {
  it('never matches from inside a word', async () => {
    for (const typed of ['idea', 'astern', 'lar heat'])
      expect((await service(BOOK).resolve(typed, scope, 'text')).status, typed).toBe('none');
  });

  it('never matches one word typed alone to the start of a longer one, so a reply is not read as an account', async () => {
    const book = [...BOOK, 'Whyte Systems', 'Testa Enterprises'];
    for (const typed of ['Why?', 'Test', 'elec']) expect((await service(book).resolve(typed, scope, 'text')).status, typed).toBe('none');
    expect((await service(book).resolve('testa', scope, 'text')).customer?.name).toBe('Testa Enterprises');
  });

  it('still matches from the start of any word, the hyphen read as a gap or as nothing', async () => {
    const cases: Array<[string, string]> = [
      ['mid eastern', 'MID-EASTERN COLD STO'],
      ['mideastern', 'MID-EASTERN COLD STO'],
      ['eastern cold', 'MID-EASTERN COLD STO'],
      ['advanced solar heat', 'ADVANCED SOLAR HEATI'],
      ['solar heat', 'ADVANCED SOLAR HEATI'],
      ['10-8 emergency', '10-8 EMERGENCY VEHICLE SERVICE'],
      ['electric', 'UNITED ELECTRIC SUPP'],
    ];
    for (const [typed, name] of cases) {
      const r = await service(BOOK).resolve(typed, scope, 'text');
      expect(r.status, typed).toBe('resolved');
      expect(r.customer?.name, typed).toBe(name);
    }
  });
});
