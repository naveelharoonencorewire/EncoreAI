import { describe, expect, it } from 'vitest';
import { sellerDomainFor } from '@nudge/shared';
import { applyRealTerritory, scopeFromToken } from '../src/auth/permission';

// the offline logins are written with one entity in them, and a real territory loaded over the accounts must replace that too

const ENTITY = 1002;

describe('a loaded territory carries the entity it was loaded for', () => {
  it('replaces the entity the offline login was written with', () => {
    expect(scopeFromToken('marcus').tenantId).toBe('1001');
    applyRealTerritory('marcus', [159524, 160056], ENTITY, undefined, 2, []);
    expect(scopeFromToken('marcus', ENTITY).tenantId).toBe('1002');
  });

  it('turns the seller tier back on, which the wrong entity switches off', () => {
    // the offline entity has no distributor site, so their own website is never recognised as their own records
    applyRealTerritory('marcus', [159524], ENTITY, undefined, 1, []);
    const scope = scopeFromToken('marcus', ENTITY);
    expect(sellerDomainFor(scope.tenantId)).toBe('standardelectricsupply.com');
    expect(sellerDomainFor('1001')).toBeNull();
  });

  it('leaves a login with no loaded territory exactly as it was', () => {
    expect(scopeFromToken('dana').tenantId).toBe('1001');
  });
});
