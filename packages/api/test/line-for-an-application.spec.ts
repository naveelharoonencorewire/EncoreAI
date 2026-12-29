import { describe, it, expect } from 'vitest';
import { chosenGroups } from '@nudge/shared';

// nothing in their sales data links a product group to a building, so the group is CHOSEN from the list this distributor sells and never invented

const OFFERED = ['Lighting', 'Lighting Controls', 'Wire/Cable', 'Enclosures', 'Safety'];

describe('a group chosen for an environment comes off the served list', () => {
  it('keeps the groups that are on the list, in the order given', () => {
    const raw = { application: 'commercial office buildings', groups: ['Lighting Controls', 'Lighting'] };
    expect(chosenGroups(raw, OFFERED)).toEqual({ application: 'commercial office buildings', groups: ['Lighting Controls', 'Lighting'] });
  });

  // the whole safety property, since a group the distributor does not sell would send the maker pool looking for nothing
  it('drops a group the distributor does not sell', () => {
    const raw = { application: 'a food plant', groups: ['Washdown Motors', 'Safety'] };
    expect(chosenGroups(raw, OFFERED).groups).toEqual(['Safety']);
  });

  it('matches the way their data spells it rather than the way the model did', () => {
    const raw = { application: 'offices', groups: ['lighting controls'] };
    expect(chosenGroups(raw, OFFERED).groups).toEqual(['Lighting Controls']);
  });

  it('names no environment when the question named none', () => {
    expect(chosenGroups({ application: null, groups: [] }, OFFERED)).toEqual({ application: null, groups: [] });
  });

  it('survives anything the model returns', () => {
    for (const raw of [null, '', 0, [], { groups: 'Lighting' }, { application: 5, groups: [1, 2] }]) {
      expect(chosenGroups(raw, OFFERED)).toEqual({ application: null, groups: [] });
    }
  });

  // three is what the brief asks for and a longer list is the model ignoring it, not a reason to act on all of them
  it('takes no more than three', () => {
    const raw = { application: 'offices', groups: ['Lighting', 'Lighting Controls', 'Wire/Cable', 'Enclosures'] };
    expect(chosenGroups(raw, OFFERED).groups).toHaveLength(3);
  });

  it('drops a repeat rather than acting on it twice', () => {
    const raw = { application: 'offices', groups: ['Lighting', 'lighting', 'Safety'] };
    expect(chosenGroups(raw, OFFERED).groups).toEqual(['Lighting', 'Safety']);
  });
});
