import { describe, it, expect } from 'vitest';
import { DEV_ENTITY_HEADER } from '@nudge/shared';
import { EntityContext, parseDevEntities, currentEntityId } from '../src/data/entity-context.service';
import { EntityMiddleware } from '../src/common/entity.middleware';
import { applyRealTerritory, scopeFromToken, hasTerritoriesFor } from '../src/auth/permission';
import { SessionTokenVerifier } from '../src/auth/session-verifier';
import { DemoUserDirectory } from '../src/auth/user-directory';
import { mintSessionToken } from '../src/auth/session-token';
import { dataCacheKey } from '../src/cache/cache.service';
import { ID_BATCH, aliasesFor } from '../src/data/sql-data.provider';

const TEST_SECRET = 'a-secret-long-enough-for-the-check';

const TWO = [
  { id: 1002, name: 'Standard Electric', hasTerritories: false },
  { id: 1014, name: 'Revere_Latest', hasTerritories: false },
];

function through(service: EntityContext, header: string | undefined): number {
  let seen = 0;
  const mw = new EntityMiddleware(service, TEST_SECRET);
  mw.use({ headers: header === undefined ? {} : { [DEV_ENTITY_HEADER]: header } }, null, () => {
    seen = service.current;
  });
  return seen;
}

describe('the switch is off unless it is deliberately configured', () => {
  it('is off with nothing set, and off with a single entity', () => {
    expect(new EntityContext(1002, []).enabled).toBe(false);
    expect(new EntityContext(1002, [TWO[0]]).enabled).toBe(false);
    expect(new EntityContext(1002, TWO).enabled).toBe(true);
  });

  it('offers nothing to the UI while it is off, so no control is drawn', () => {
    expect(new EntityContext(1002, [TWO[0]]).entities).toEqual([]);
  });

  it('reads the allowlist from the environment form, and ignores rubbish', () => {
    expect(parseDevEntities('1002:Standard Electric,1014:Revere_Latest').map((e) => e.id)).toEqual([1002, 1014]);
    expect(parseDevEntities('1002').map((e) => e.name)).toEqual(['Entity 1002']);
    expect(parseDevEntities('nonsense,,0:zero')).toEqual([]);
    expect(parseDevEntities(undefined)).toEqual([]);
  });
});

describe('a request can never reach an entity it was not offered', () => {
  const on = new EntityContext(1002, TWO);

  it('honours an offered entity', () => {
    expect(through(on, '1014')).toBe(1014);
  });

  it('falls back to the configured entity for one that was never offered', () => {
    // the important case, since a stale tab or a hand-written header must not widen what a request can read
    expect(through(on, '1007')).toBe(1002);
    expect(through(on, 'not-a-number')).toBe(1002);
    expect(through(on, '')).toBe(1002);
  });

  it('ignores the header entirely when the switch is off', () => {
    const off = new EntityContext(1002, [TWO[0]]);
    expect(through(off, '1014')).toBe(1002);
  });

  it('leaves nothing pinned once the request is over', () => {
    through(on, '1014');
    expect(currentEntityId()).toBe(0);
  });
});

describe('a territory belongs to one entity', () => {
  it('gives a login the accounts of the entity being read', () => {
    applyRealTerritory('priya', [11, 12, 13], 1002);
    applyRealTerritory('priya', [90, 91], 1014);
    expect(scopeFromToken('priya', 1002).custIds).toEqual([11, 12, 13]);
    expect(scopeFromToken('priya', 1014).custIds).toEqual([90, 91]);
  });

  it("keeps the login's own list for an entity that loaded none, rather than emptying the scope", () => {
    // an empty scope is indistinguishable from a rep with no accounts, and would look like a permission fault
    expect(scopeFromToken('marcus', 1007).custIds.length).toBeGreaterThan(0);
    expect(hasTerritoriesFor(1007)).toBe(false);
  });

  it('gives the verifier the accounts of the current entity, not the one signed in against', async () => {
    const service = new EntityContext(1014, TWO);
    const secret = TEST_SECRET;
    const verifier = new SessionTokenVerifier(new DemoUserDirectory('nudge'), secret, service);
    const token = mintSessionToken(
      {
        userId: 1,
        username: 'priya',
        displayName: 'Priya',
        roles: ['rep'],
        entityId: 1014,
        directory: 'demo',
        issuedAt: 0,
        expiresAt: Date.now() + 60_000,
      },
      secret,
    );
    const mw = new EntityMiddleware(service, TEST_SECRET);
    let ids: number[] = [];
    await new Promise<void>((resolve) => {
      mw.use({ headers: { [DEV_ENTITY_HEADER]: '1002' } }, null, () => {
        void verifier.verify(token).then((scope) => {
          ids = scope?.custIds ?? [];
          resolve();
        });
      });
    });
    expect(ids).toEqual([11, 12, 13]);
  });

  // the distributor a person signed in against has to be the one their questions read, or the scope says one thing and the queries do another
  it('reads the entity out of the session when the dev switch is off', () => {
    const service = new EntityContext(1002);
    const token = mintSessionToken(
      {
        userId: 1,
        username: 'someone',
        displayName: 'Someone',
        roles: ['rep'],
        entityId: 1014,
        directory: 'demo',
        issuedAt: 0,
        expiresAt: Date.now() + 60_000,
      },
      TEST_SECRET,
    );
    const mw = new EntityMiddleware(service, TEST_SECRET);
    let seen = 0;
    mw.use({ headers: { authorization: token } }, null, () => {
      seen = currentEntityId();
    });
    expect(seen).toBe(1014);
  });

  it('falls back to the configured entity when there is no token or the signature is wrong', () => {
    const service = new EntityContext(1002);
    const mw = new EntityMiddleware(service, TEST_SECRET);
    const seen: number[] = [];
    mw.use({ headers: {} }, null, () => seen.push(currentEntityId()));
    mw.use({ headers: { authorization: 'not-a-token' } }, null, () => seen.push(currentEntityId()));
    expect(seen).toEqual([1002, 1002]);
  });

  // a header must never widen what a request reads, since anyone holding a token could send one
  it('ignores the dev header when the switch is off', () => {
    const service = new EntityContext(1002);
    const mw = new EntityMiddleware(service, TEST_SECRET);
    let seen = 0;
    mw.use({ headers: { [DEV_ENTITY_HEADER]: '1007' } }, null, () => {
      seen = currentEntityId();
    });
    expect(seen).toBe(1002);
  });
});

describe("the cache never serves one entity the other one's answer", () => {
  it('keys on the entity as well as the scope', () => {
    const service = new EntityContext(1002, TWO);
    const scope = scopeFromToken('priya');
    const parts = { scope, tool: 'GetRevenueSummary', customerId: 1, period: 'annual', dataVersion: 'v1' };
    let a = '';
    let b = '';
    service.run(1002, () => {
      a = dataCacheKey(parts);
    });
    service.run(1014, () => {
      b = dataCacheKey(parts);
    });
    expect(a).not.toBe(b);
  });
});

describe('a rep holding a whole company breaks two things a small territory never touches', () => {
  it('keeps the account id batch inside what SQL Server accepts', () => {
    // a whole company can be thousands of accounts and every one becomes a parameter, where the server refuses more than 2,100
    expect(ID_BATCH).toBeLessThan(2100);
    expect(ID_BATCH).toBeGreaterThan(0);
  });

  it('survives an account with no name', () => {
    // one nameless account in a wide book would take down every question that rep asks, since the alias builder trims the name
    expect(aliasesFor(null)).toEqual([]);
    expect(aliasesFor('')).toEqual([]);
    expect(aliasesFor('   ')).toEqual([]);
    expect(aliasesFor('BOLKE-MILLER COMPANY')).toEqual(['BOLKE-MILLER']);
  });

  it('calls an account by the name before a slash, so the short name reaches it as it reaches one with a space', () => {
    expect(aliasesFor('NORTHGATE/WEST HARBOR MECHANICAL')).toEqual(['NORTHGATE']);
    expect(aliasesFor('NORTHGATE/WEST')).toEqual(['NORTHGATE']);
    expect(aliasesFor('A/C SUPPLY')).toEqual(['A/C']);
  });
});
