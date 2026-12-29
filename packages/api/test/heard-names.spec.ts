import { describe, it, expect } from 'vitest';
import { heardScore, HEARD_MIN, rankHeard, squashedCloseness, weakestWord, WHOLE_SURE, WORD_FLOOR } from '@nudge/shared';
import type { PermissionScope } from '@nudge/shared';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { CacheService } from '../src/cache/cache.service';
import type { CustomerRecord, NudgeDataProvider } from '../src/data/data-provider';

// account names as a microphone actually returns them, each of which must still reach the rep's own account

const BOOK = [
  'ALLIANCE LAUNDRY SYSTEMS',
  'ALLIANCE MANUFACTURING INC',
  'AMADA MARVEL INC',
  'BEMIS MANUFACTURING COMPANY',
  'BRIESS MALT & INGREDIENTS CO',
  'BRUNSWICK BOAT GROUP',
  'CHARTER STEEL DIVISION',
  'DIE-PRO LLC',
  'FAPCO INC.',
  'FEDERAL-MOGUL POWERTRAIN MANIT',
  'FIVES GIDDINGS & LEWIS',
  'HATCO CORPORATION',
  'HUBBELL POWER SYSTEMS INC',
  'HUTH-BEN PEARSON INTERNATIONAL LLC',
  'I-AUTOMATION',
  'JOA',
  'JOHNSONVILLE SAUSAGE LLC',
  'KURTZ ERSA',
  'LAWRENCE SCREW PRODUCTS INC',
  'MARCHANT SCHMIDT INC',
  'MARINE TRAVELIFT INC.',
  'MERCURY MARINE',
  'NEMAK USA INC.',
  'RIVERSIDE FOODS',
  'TECRE CO. INC.',
  'THERMA-TRON-X INC',
  'VIKING PACKAGING TECHNOLOGIES',
  'YSG AUTOMATION',
];

const scope: PermissionScope = {
  tenantId: '1002',
  userId: 'u',
  displayName: 'R',
  roles: ['rep'],
  custIds: [],
  allowedCategories: [],
  assignedCount: 0,
};

const rows: CustomerRecord[] = BOOK.map((name, i) => ({ custId: i + 1, name, customerType: 'OEM', aliases: [] }));
const service = (): EntityResolutionService =>
  new EntityResolutionService({ listCustomers: async () => rows } as unknown as NudgeDataProvider, new CacheService());

describe('what a microphone heard still finds the account', () => {
  const lands: Array<[string, string]> = [
    ['Hives, Giddings and Lewis', 'FIVES GIDDINGS & LEWIS'],
    ['five skiddings and Lewis', 'FIVES GIDDINGS & LEWIS'],
    ['Ahmad and Marva', 'AMADA MARVEL INC'],
    ['Armada Marvel', 'AMADA MARVEL INC'],
    ['Nimac USA', 'NEMAK USA INC.'],
    ['Kurtz, Ursa', 'KURTZ ERSA'],
    ['Thermotron X, Inc', 'THERMA-TRON-X INC'],
    ['Breeze malt and ingredients co', 'BRIESS MALT & INGREDIENTS CO'],
    ['DIE Pro LLC', 'DIE-PRO LLC'],
  ];

  for (const [heard, want] of lands) {
    it(`hears "${heard}" as ${want}`, async () => {
      const r = await service().resolve(heard, scope, 'voice');
      expect(r.status).toBe('resolved');
      expect(r.customer?.name).toBe(want);
    });
  }

  it('leaves a name typed correctly exactly as it was', async () => {
    const r = await service().resolve('HATCO CORPORATION', scope, 'voice');
    expect(r.customer?.name).toBe('HATCO CORPORATION');
  });
});

describe('close but not certain becomes a question, never an answer', () => {
  const asks: Array<[string, string]> = [
    ['DEI Pro LLC', 'DIE-PRO LLC'],
    ['hoose Ben Pearson', 'HUTH-BEN PEARSON INTERNATIONAL LLC'],
    ['Armored Marvel Inc', 'AMADA MARVEL INC'],
    ['Kurt Ersser', 'KURTZ ERSA'],
  ];

  for (const [heard, want] of asks) {
    it(`asks rather than assumes for "${heard}"`, async () => {
      const r = await service().resolve(heard, scope, 'voice');
      expect(r.status).toBe('ambiguous');
      expect(r.candidates?.map((c) => c.name)).toContain(want);
    });
  }

  // two of the three words match perfectly and the one that names the company does not, which is the shape that would put a rep in the wrong account
  it('never answers "Cooper Power Systems" with HUBBELL POWER SYSTEMS', async () => {
    const r = await service().resolve('Cooper Power Systems', scope, 'voice');
    expect(r.status).not.toBe('resolved');
  });
});

describe('it never reaches for an account that is not theirs', () => {
  const strangers = [
    'X-CEL TOOLING INC',
    'GRAYBAR',
    'Graybell',
    'Gray R',
    'BECKMAN COULTER INC',
    'STERIS CORPORATION',
    'HENNY PENNY CORPORATION',
    'VIETRI',
    'APPLIED MATERIALS',
    'the weather in Chicago',
    'Toronto Maple Leafs',
    'Williams Collective',
    'my boss',
  ];

  for (const name of strangers) {
    it(`does not answer about "${name}"`, async () => {
      const r = await service().resolve(name, scope, 'voice');
      expect(r.status).not.toBe('resolved');
    });
  }
});

describe('the scoring rules on their own', () => {
  it('rates a misheard name above an unrelated one', () => {
    expect(heardScore('Nimac USA', 'NEMAK USA INC.')).toBeGreaterThan(HEARD_MIN);
    expect(heardScore('Nimac USA', 'RIVERSIDE FOODS')).toBeLessThan(HEARD_MIN);
  });

  it('spots the word that carried a match while the naming word disagreed', () => {
    expect(weakestWord('Cooper Power Systems', 'HUBBELL POWER SYSTEMS INC')).toBeLessThan(WORD_FLOOR);
    expect(weakestWord('Hives Giddings Lewis', 'FIVES GIDDINGS & LEWIS')).toBeGreaterThanOrEqual(WORD_FLOOR);
  });

  // a merged or split word leaves every letter in place, where a different company sharing a word does not
  it('tells a misheard name from a different company that shares a word', () => {
    expect(squashedCloseness('Thermotron X', 'THERMA-TRON-X INC')).toBeGreaterThanOrEqual(WHOLE_SURE);
    expect(squashedCloseness('Cooper Power Systems', 'HUBBELL POWER SYSTEMS INC')).toBeLessThan(WHOLE_SURE);
  });

  it('returns nothing at all rather than the least bad option', () => {
    expect(rankHeard('something else entirely', BOOK, (n) => [n]).best).toBeNull();
    expect(rankHeard('something else entirely', BOOK, (n) => [n]).tied).toEqual([]);
  });
});
