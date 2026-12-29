import { describe, expect, it } from 'vitest';
import { EntityContext } from '../src/data/entity-context.service';
import { writingTenant } from '../src/data/writing-tenant';

describe('a row is filed under the distributor the rep signed in to', () => {
  const entities = new EntityContext(1002, []);

  it('uses the entity this request was pinned to', () => {
    expect(entities.run(1022, () => writingTenant('1002'))).toBe('1022');
  });

  it('falls back to the configured one when nothing pinned a request', () => {
    // a boot check and a background write belong to the entity the process was started for
    expect(writingTenant('1002')).toBe('1002');
  });
});
