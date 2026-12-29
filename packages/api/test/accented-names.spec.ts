import { describe, it, expect } from 'vitest';
import { mentionsName, pickByLabel, withoutAccents } from '@nudge/shared';
import type { PermissionScope } from '@nudge/shared';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { CacheService } from '../src/cache/cache.service';
import type { CustomerRecord, NudgeDataProvider } from '../src/data/data-provider';

// a rep types an account's accented letter plain, and the name typed is still that account, with nothing to offer back

const A_ACUTE = String.fromCharCode(225);
const ACCENTED = `Alc${A_ACUTE}ntara Holdings`;

const scope: PermissionScope = {
  tenantId: '1022',
  userId: 'u1',
  displayName: 'Rep',
  roles: ['rep'],
  custIds: [],
  allowedCategories: [],
  assignedCount: 0,
};

function service(names: readonly string[]): EntityResolutionService {
  const rows: CustomerRecord[] = names.map((name, i) => ({ custId: i + 1, name, customerType: 'Government', aliases: [] }));
  return new EntityResolutionService({ listCustomers: async () => rows } as unknown as NudgeDataProvider, new CacheService());
}

describe('an accented account name typed without its accent', () => {
  it('drops only the accent', () => {
    expect(withoutAccents(ACCENTED)).toBe('Alcantara Holdings');
    expect(withoutAccents('Adkins Systems')).toBe('Adkins Systems');
  });

  it('resolves to the account rather than offering it back', async () => {
    const r = await service([ACCENTED, 'Adkins Systems']).resolve('Alcantara Holdings', scope, 'text');
    expect(r.status).toBe('resolved');
    expect(r.customer?.name).toBe(ACCENTED);
  });

  it('resolves with the type label typed after it, as the offer showed it', async () => {
    const r = await service([ACCENTED, 'Adkins Systems']).resolve('Alcantara Holdings (Government)', scope, 'text');
    expect(r.status).toBe('resolved');
    expect(r.customer?.name).toBe(ACCENTED);
  });

  it('is the name meant when matched against the words and against the options', () => {
    expect(mentionsName('tell me about alcantara', ACCENTED)).toBe(true);
    expect(pickByLabel('Alcantara Holdings', [`${ACCENTED} (Government)`, 'Alcantara Partners (Retail)'])).toBe(`${ACCENTED} (Government)`);
  });
});
