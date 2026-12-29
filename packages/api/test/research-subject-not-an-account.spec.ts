import { describe, it, expect } from 'vitest';
import type { CustomerRecord, NudgeDataProvider } from '../src/data/data-provider';
import type { PermissionScope } from '@nudge/shared';
import { CacheService } from '../src/cache/cache.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';

// asked whether Lutron make an energy management system, a rep must not be asked whether they wanted THERMA-TRON-X INC's figures

function account(custId: number, name: string): CustomerRecord {
  return { custId, name, customerType: 'Manufacturer', aliases: [] };
}

const BOOK = [account(164344, 'THERMA-TRON-X INC'), account(2532, 'ALLIANCE LAUNDRY SYSTEMS'), account(11024, 'WATERTRONICS')];

function provider(): NudgeDataProvider {
  return { listCustomers: async (ids: number[]) => BOOK.filter((c) => ids.includes(c.custId)) } as unknown as NudgeDataProvider;
}

function scope(): PermissionScope {
  return {
    tenantId: '1002',
    userId: 'u-marcus',
    displayName: 'Marcus',
    roles: ['account_manager'],
    custIds: BOOK.map((c) => c.custId),
    allowedCategories: ['Revenue'],
  };
}

function resolver(): EntityResolutionService {
  return new EntityResolutionService(provider(), new CacheService());
}

describe('a research subject is looked up, never guessed at', () => {
  it('does not read a maker as the account that happens to sound like it', async () => {
    const r = await resolver().knownAccount('Lutron', scope());
    expect(r.customer?.name).toBeUndefined();
    expect(r.status).toBe('none');
  });

  it('still finds an account named in full, which is what the lookup is for', async () => {
    const r = await resolver().knownAccount('Watertronics', scope());
    expect(r.customer?.name).toBe('WATERTRONICS');
  });

  it('still finds one named in part, since a rep rarely says the whole registered name', async () => {
    const r = await resolver().knownAccount('Alliance Laundry', scope());
    expect(r.customer?.name).toBe('ALLIANCE LAUNDRY SYSTEMS');
  });
});

describe('the sound-alike rescue is untouched where a rep is naming their own account', () => {
  it('still rescues a misheard account name on voice', async () => {
    // the rescue earns its place: without it reps cannot get some of their own accounts through the recogniser
    const r = await resolver().resolve('Therma Tron X', scope(), 'voice');
    expect(r.customer?.name).toBe('THERMA-TRON-X INC');
  });

  it('is still what reads a maker as an account, so the two paths really do differ', async () => {
    const r = await resolver().resolve('Lutron', scope(), 'voice');
    expect(r.customer?.name).toBe('THERMA-TRON-X INC');
  });

  it('never guesses on typed text, which is why only voice is affected', async () => {
    expect((await resolver().resolve('Lutron', scope(), 'text')).status).toBe('none');
  });
});

// a database blip must not fail a published lookup outright, since it needs the database only for the choice
describe('a database it cannot reach costs the source choice, never the answer', () => {
  function unreachable(): EntityResolutionService {
    const down = {
      listCustomers: async () => {
        throw new Error('Failed to connect to 172.31.0.216:1433 in 5000ms');
      },
    } as unknown as NudgeDataProvider;
    return new EntityResolutionService(down, new CacheService());
  }

  it('says it found no account rather than throwing', async () => {
    const r = await unreachable().knownAccountOrNone('Charter Steel', scope());
    expect(r.status).toBe('none');
  });

  it('still throws where the caller is answering ABOUT an account, since guessing there would answer the wrong question', async () => {
    await expect(unreachable().knownAccount('Charter Steel', scope())).rejects.toThrow(/172\.31\.0\.216/);
  });
});
