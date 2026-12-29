import { describe, it, expect, beforeEach } from 'vitest';
import { applyRealTerritory, scopeFromToken } from '../src/auth/permission';
import { DemoUserDirectory, DEMO_DIRECTORY } from '../src/auth/user-directory';
import { forgetTerritoryLoads, trackTerritoryLoad } from '../src/auth/territory-ready';
import type { DirectoryUser } from '../src/auth/user-directory';

// the boot territory read takes seconds and is detached, and a sign-in inside that window gets the hand-made scope, cached five minutes

const MARCUS: DirectoryUser = {
  userId: -2,
  username: 'marcus',
  displayName: 'Marcus (account manager)',
  roles: ['account_manager'],
  directory: DEMO_DIRECTORY,
};

// entities of their own per case, since the loaded territories are module state and would otherwise leak between them
let entity = 90001;

beforeEach(() => {
  forgetTerritoryLoads();
  entity += 1;
});

function realBookIn(entityId: number, after: Promise<unknown>): Promise<void> {
  return after.then(() => {
    applyRealTerritory('marcus', [11, 22, 33], entityId, ['Revenue'], 3, []);
  });
}

describe('a sign-in that lands while the territory is still loading', () => {
  it('waits for the real book rather than answering from the hand-made one', async () => {
    let release = (): void => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const held = entity;
    trackTerritoryLoad(held, realBookIn(held, gate));

    const asked = new DemoUserDirectory('pw').scopeFor(MARCUS, held);
    release();
    const scope = await asked;

    expect(scope?.custIds).toEqual([11, 22, 33]);
    expect(scope?.tenantId).toBe(String(held));
  });

  it('shows the fault: without the wait the hand-made two accounts are what comes back', async () => {
    // the hand-made list names cust_id 1 and 165, which exist at no entity, so every answer built on it says there are no figures
    expect(scopeFromToken('marcus', entity).custIds).toEqual([1, 165]);
  });

  it('does not wait at all where no load was ever started, which is the offline suite', async () => {
    const scope = await new DemoUserDirectory('pw').scopeFor(MARCUS, entity);
    expect(scope?.custIds).toEqual([1, 165]);
  });

  it('keeps the hand-made list when the load fails, so a database blip degrades rather than empties', async () => {
    const held = entity;
    trackTerritoryLoad(held, Promise.reject(new Error('connection refused')));
    const scope = await new DemoUserDirectory('pw').scopeFor(MARCUS, held);
    expect(scope?.custIds).toEqual([1, 165]);
  });

  it('serves the real book to everyone who asks after it has landed', async () => {
    const held = entity;
    trackTerritoryLoad(held, realBookIn(held, Promise.resolve()));
    const first = await new DemoUserDirectory('pw').scopeFor(MARCUS, held);
    const second = await new DemoUserDirectory('pw').scopeFor(MARCUS, held);
    expect(first?.custIds).toEqual([11, 22, 33]);
    expect(second?.custIds).toEqual([11, 22, 33]);
  });
});
