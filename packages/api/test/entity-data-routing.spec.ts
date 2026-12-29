import { describe, expect, it } from 'vitest';
import { EntityContext } from '../src/data/entity-context.service';
import { RoutingDataProvider } from '../src/data/routing-data.provider';
import { dataProviderFor } from '../src/data/data-provider-choice';
import type { NudgeDataProvider } from '../src/data/data-provider';

// enough of the interface to see which entity a read landed on, since that is the whole question here
function forEntity(id: number): NudgeDataProvider {
  return { entityId: id, listCustomers: async () => [], getAsOf: async () => `entity ${id}` } as unknown as NudgeDataProvider;
}

describe('a rep reads the distributor they signed in to', () => {
  it('sends a read to the entity the request is pinned to, with no dev switch configured', async () => {
    // the fault this guards: one distributor's accounts read against another distributor and coming back empty
    const entities = new EntityContext(1002, []);
    const p = dataProviderFor(entities, forEntity);
    const landed = await entities.run(1022, () => p.getAsOf());
    expect(landed).toBe('entity 1022');
  });

  it('builds one provider per entity and keeps it, rather than one per request', () => {
    const entities = new EntityContext(1002, []);
    const built: number[] = [];
    const p = dataProviderFor(entities, (id) => {
      built.push(id);
      return forEntity(id);
    });
    entities.run(1022, () => p.getAsOf());
    entities.run(1022, () => p.getAsOf());
    entities.run(1002, () => p.getAsOf());
    expect(built).toEqual([1022, 1002]);
  });

  it('falls back to the entity the process was configured for when nothing pinned one', async () => {
    const entities = new EntityContext(1002, []);
    const p = dataProviderFor(entities, forEntity);
    expect(await p.getAsOf()).toBe('entity 1002');
  });

  it('routes the same way when the dev switch is on', async () => {
    const entities = new EntityContext(1002, [
      { id: 1002, name: 'Standard', hasTerritories: true },
      { id: 1014, name: 'Revere', hasTerritories: true },
    ]);
    const p = dataProviderFor(entities, forEntity);
    expect(p).toBeInstanceOf(RoutingDataProvider);
    expect(await entities.run(1014, () => p.getAsOf())).toBe('entity 1014');
  });
});
