import { describe, it, expect } from 'vitest';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { scopeFromToken } from '../src/auth/permission';
import type { PermissionScope } from '@nudge/shared';
import type { CustomerRecord } from '../src/data/data-provider';

function service(): EntityResolutionService {
  return new EntityResolutionService(new MockDataProvider(), new CacheService());
}
const priya = scopeFromToken('priya');

describe('EntityResolutionService', () => {
  it('resolves an alias to the correct cust_id', async () => {
    const r = await service().resolve('Williams', priya);
    expect(r.status).toBe('resolved');
    expect(r.customer?.custId).toBe(1);
  });

  it('carries the customer type through for disambiguation', async () => {
    const r = await service().resolve('Williams Collective', priya);
    expect(r.customer?.customerType).toBe('Government');
  });

  it('returns none for an account outside the user scope', async () => {
    // this account is not in priya's territory
    const r = await service().resolve('Singleton', priya);
    expect(r.status).toBe('none');
  });

  it('returns none for empty input', async () => {
    expect((await service().resolve(null, priya)).status).toBe('none');
  });
});

// their accounts are named "I-AUTOMATION" and recognition hears the letter as a word, which reaches the web search as "eye automation"
describe('a name that came out of a microphone', () => {
  const scope: PermissionScope = {
    tenantId: '1001',
    userId: 'u-probe',
    displayName: 'probe',
    roles: ['rep'],
    custIds: [900],
    allowedCategories: ['Revenue'],
  };

  class OneAccount extends MockDataProvider {
    override async listCustomers(): Promise<CustomerRecord[]> {
      return [{ custId: 900, name: 'I-AUTOMATION', customerType: 'Industrial', aliases: [] }];
    }
  }

  function heard(): EntityResolutionService {
    return new EntityResolutionService(new OneAccount(), new CacheService());
  }

  it('resolves the single letter heard as a word', async () => {
    const r = await heard().resolve('eye automation', scope);
    expect(r.customer?.name).toBe('I-AUTOMATION');
  });

  it('resolves it when the hyphen is heard as a gap', async () => {
    expect((await heard().resolve('I automation', scope)).customer?.name).toBe('I-AUTOMATION');
  });

  it('still resolves the name as written', async () => {
    expect((await heard().resolve('I-AUTOMATION', scope)).customer?.name).toBe('I-AUTOMATION');
  });

  it.each(['iAutomation', 'AI automation'])('resolves %s, which is what the microphone produced on 8 September', async (said) => {
    // both resolve here, though the spoken model can send the account it was just discussing instead of either
    expect((await heard().resolve(said, scope)).customer?.name).toBe('I-AUTOMATION');
  });

  it('resolves the other word the same letter is heard as', async () => {
    expect((await heard().resolve('AI automation', scope)).customer?.name).toBe('I-AUTOMATION');
  });

  it('does not invent a match out of a word that is only similar', async () => {
    expect((await heard().resolve('eye surgery', scope)).status).toBe('none');
  });
});
