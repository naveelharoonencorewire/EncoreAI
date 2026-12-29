import { describe, it, expect } from 'vitest';
import { CLARIFY_MAX, CLARIFY_MAX_SPOKEN, clarifyQuestion } from '@nudge/shared';
import type { PermissionScope } from '@nudge/shared';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { CacheService } from '../src/cache/cache.service';
import type { CustomerRecord, NudgeDataProvider } from '../src/data/data-provider';

// a truncated name falling through to a substring match would read a rep two hundred names when they asked for one account

const scope: PermissionScope = {
  tenantId: '1002',
  userId: 'u1',
  displayName: 'Rep',
  roles: ['rep'],
  custIds: [],
  allowedCategories: [],
  assignedCount: 0,
};

function providerOf(names: readonly string[]): NudgeDataProvider {
  const rows: CustomerRecord[] = names.map((name, i) => ({
    custId: i + 1,
    name,
    customerType: 'Industrial User',
    aliases: [],
  }));
  return { listCustomers: async () => rows } as unknown as NudgeDataProvider;
}

const service = (names: readonly string[]): EntityResolutionService => new EntityResolutionService(providerOf(names), new CacheService());

// a hyphenated name cut at the hyphen leaves a fragment that matches every account holding that letter
const MANY = Array.from({ length: 202 }, (_, i) => `EXCELSIOR ${String(i + 1).padStart(3, '0')} LLC`);

describe('the resolver caps what it offers and counts what it found', () => {
  it('reports every match in the count and offers no more than the cap', async () => {
    const r = await service(MANY).resolve('EXCELSIOR', scope);
    expect(r.status).toBe('ambiguous');
    expect(r.totalMatches).toBe(202);
    expect(r.candidates?.length).toBe(CLARIFY_MAX);
  });

  it('offers a small match set whole, since that is a question a rep can answer', async () => {
    const r = await service(['ACME TOOL', 'ACME DIE', 'BALEMASTER']).resolve('ACME', scope);
    expect(r.totalMatches).toBe(2);
    expect(r.candidates?.length).toBe(2);
  });

  it('still resolves outright when only one account matches', async () => {
    const r = await service(['X-CEL TOOLING INC', 'BALEMASTER']).resolve('X-CEL TOOLING INC', scope);
    expect(r.status).toBe('resolved');
    expect(r.customer?.name).toBe('X-CEL TOOLING INC');
  });

  it('is not thrown off by a hyphen in the name', async () => {
    const r = await service(['X-CEL TOOLING INC', 'XTREME AUTOMATION LLC']).resolve('X-CEL TOOLING', scope);
    expect(r.status).toBe('resolved');
    expect(r.customer?.name).toBe('X-CEL TOOLING INC');
  });
});

describe('what the rep is actually asked', () => {
  it('lists them when there are few enough to choose between', () => {
    expect(clarifyQuestion(['ACME TOOL (OEM)', 'ACME DIE (OEM)'], 2)).toBe('Which one - ACME TOOL (OEM) or ACME DIE (OEM)?');
  });

  it('asks for more of the name rather than reading out two hundred', () => {
    const q = clarifyQuestion([], 202);
    expect(q).toContain('202 of your accounts match that');
    expect(q).toContain('more of the name');
    expect(q).not.toContain(' or ');
  });

  it('never presents a handful as though they were the whole choice', () => {
    // six names shown against two hundred found would read as the options, so past the cap nothing is listed
    const q = clarifyQuestion(['ONE (OEM)'], 202);
    expect(q).not.toContain('ONE (OEM)');
  });

  it('stays short enough to speak', () => {
    expect(clarifyQuestion([], 202).length).toBeLessThan(120);
  });

  it('speaks fewer than it shows', () => {
    expect(CLARIFY_MAX_SPOKEN).toBeLessThan(CLARIFY_MAX);
  });
});

describe('one candidate is a confirmation, not a choice', () => {
  it('asks whether that is the one, since a list of one is not a list', () => {
    expect(clarifyQuestion(['HUBBELL POWER SYSTEMS INC (OEM-Power Generation)'], 1)).toBe(
      'Did you mean HUBBELL POWER SYSTEMS INC (OEM-Power Generation)?',
    );
  });

  it('still offers a real choice when there is one', () => {
    expect(clarifyQuestion(['A (OEM)', 'B (OEM)'], 2)).toContain('Which one');
  });
});
