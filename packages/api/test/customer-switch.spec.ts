import { describe, it, expect } from 'vitest';
import { answerNamesCustomer, mentionsName, withoutTypeLabel } from '@nudge/shared';
import type { PermissionScope } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { CacheService } from '../src/cache/cache.service';
import type { CustomerRecord, NudgeDataProvider } from '../src/data/data-provider';

// an account named in reply to being asked which wins over the account asked about a few messages earlier

describe('telling a name they just typed from one already in play', () => {
  it('sees the account they asked for, however they framed it', () => {
    expect(mentionsName('what is the revenue for COOPER POWER SYSTEMS LLC', 'COOPER POWER SYSTEMS LLC')).toBe(true);
    expect(mentionsName('COOPER POWER SYSTEMS LLC', 'COOPER POWER SYSTEMS LLC')).toBe(true);
  });

  it('knows a fragment and the full account name are the same account', () => {
    expect(mentionsName('graybar', 'GRAYBAR ELECTRTIC - AP')).toBe(true);
    expect(mentionsName('tell me about graybar', 'GRAYBAR ELECTRTIC - AP')).toBe(true);
  });

  it('spots the customer that was carried over rather than asked for', () => {
    expect(mentionsName('COOPER POWER SYSTEMS LLC (OEM-)', 'GRAYBAR ELECTRTIC - AP')).toBe(false);
    expect(mentionsName('now tell me about COOPER POWER SYSTEMS LLC', 'GRAYBAR ELECTRTIC - AP')).toBe(false);
  });

  it('leaves an ordinary follow-up alone, since nothing in it names anyone', () => {
    expect(mentionsName('what about last year', 'GRAYBAR ELECTRTIC - AP')).toBe(false);
    expect(mentionsName('what about last year', 'COOPER POWER SYSTEMS LLC')).toBe(false);
  });

  it('is not fooled by a short word two names happen to share', () => {
    expect(mentionsName('ACME LLC', 'COOPER POWER SYSTEMS LLC')).toBe(false);
  });
});

describe('the label on a clarification button is not part of the name', () => {
  it('takes the customer type back off', () => {
    expect(withoutTypeLabel('COOPER POWER SYSTEMS LLC (OEM-)')).toBe('COOPER POWER SYSTEMS LLC');
    expect(withoutTypeLabel('COOPER POWER SYSTEMS VMI (OEM-Industrial Machinery)')).toBe('COOPER POWER SYSTEMS VMI');
  });

  it('leaves a name that has brackets of its own in the middle', () => {
    expect(withoutTypeLabel('ACME (UK) LIMITED')).toBe('ACME (UK) LIMITED');
  });

  it('leaves an ordinary question untouched', () => {
    expect(withoutTypeLabel('what is the revenue for ACME')).toBe('what is the revenue for ACME');
  });
});

describe('an answer counts as naming the customer without quoting the typo', () => {
  it('accepts the tidied spelling of a name their records hold wrong', () => {
    expect(answerNamesCustomer('## GRAYBAR ELECTRIC - AP\n- they placed 3 orders', 'GRAYBAR ELECTRTIC - AP')).toBe(true);
  });

  it('still refuses an answer about somebody else entirely', () => {
    expect(answerNamesCustomer('## COOPER POWER SYSTEMS LLC\n- they placed 3 orders', 'GRAYBAR ELECTRTIC - AP')).toBe(false);
  });

  it('refuses an answer that names nobody', () => {
    expect(answerNamesCustomer('- they placed 3 orders in the last year', 'GRAYBAR ELECTRTIC - AP')).toBe(false);
  });

  it('accepts an exact name, which is the ordinary case', () => {
    expect(answerNamesCustomer('## BALEMASTER\n- annual sales', 'BALEMASTER')).toBe(true);
  });
});

describe('the offline router reads a hyphenated account name whole', () => {
  const llm = new FakeLlmProvider();
  const nameFrom = async (text: string): Promise<string | null> =>
    ((await llm.classify({ text, state: null })) as unknown as { entities: { customerName: string | null } }).entities.customerName;

  it('keeps the hyphen rather than stopping at it', async () => {
    expect(await nameFrom('What is the revenue for X-CEL TOOLING INC?')).toBe('X-CEL TOOLING INC');
    expect(await nameFrom('What is the revenue for TRIM-TEX INC?')).toBe('TRIM-TEX INC');
  });

  it('still reads a name with no hyphen in it', async () => {
    expect(await nameFrom('What is the revenue for ACME TOOLING INC?')).toBe('ACME TOOLING INC');
  });
});

describe('an option read back with its type still finds the account, typed or spoken', () => {
  const scope: PermissionScope = {
    tenantId: '1002',
    userId: 'u1',
    displayName: 'Rep',
    roles: ['rep'],
    custIds: [],
    allowedCategories: [],
    assignedCount: 0,
  };

  const rows: CustomerRecord[] = [
    { custId: 1, name: 'COOPER POWER SYSTEMS LLC', customerType: 'OEM', aliases: [] },
    { custId: 2, name: 'COOPER POWER SYSTEMS VMI', customerType: 'OEM-Industrial Machinery', aliases: [] },
    { custId: 3, name: 'GRAYBAR ELECTRTIC - AP', customerType: 'Distributor', aliases: [] },
  ];
  const service = (): EntityResolutionService =>
    new EntityResolutionService({ listCustomers: async () => rows } as unknown as NudgeDataProvider, new CacheService());

  it('resolves the exact string a clarification button sends back', async () => {
    const r = await service().resolve('COOPER POWER SYSTEMS LLC (OEM-)', scope);
    expect(r.status).toBe('resolved');
    expect(r.customer?.custId).toBe(1);
  });

  it('resolves the one a rep would say out loud with the type on it', async () => {
    const r = await service().resolve('COOPER POWER SYSTEMS VMI (OEM-Industrial Machinery)', scope);
    expect(r.status).toBe('resolved');
    expect(r.customer?.custId).toBe(2);
  });

  it('still finds nothing when the name is not theirs at all', async () => {
    expect((await service().resolve('SOMEBODY ELSE (OEM-)', scope)).status).toBe('none');
  });
});
