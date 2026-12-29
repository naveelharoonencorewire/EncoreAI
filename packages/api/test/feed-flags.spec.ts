import { describe, it, expect } from 'vitest';
import { WHISPER_CATEGORIES } from '@nudge/shared';
import { categoriesFromFlags, narrowest } from '../src/auth/feed-flags';
import { DEMO_CATEGORY_LIMIT } from '../src/auth/permission';

const ALL_ON = { rev_feed: true, ops_feed: true, prc_feed: true, trend_feed: true, invent_feed: true };

describe('the category gate reads their own switches', () => {
  it('allows everything when every switch is on', () => {
    expect(categoriesFromFlags(ALL_ON)).toEqual([...WHISPER_CATEGORIES]);
  });

  it('withholds the category behind a switch that is off', () => {
    const withoutPricing = categoriesFromFlags({ ...ALL_ON, prc_feed: false });
    expect(withoutPricing).not.toContain('Pricing');
    expect(withoutPricing).toContain('Revenue');
  });

  it('maps each switch to the one category it governs', () => {
    expect(categoriesFromFlags({ ...ALL_ON, rev_feed: false })).not.toContain('Revenue');
    expect(categoriesFromFlags({ ...ALL_ON, ops_feed: false })).not.toContain('Operations');
    expect(categoriesFromFlags({ ...ALL_ON, trend_feed: false })).not.toContain('Trending');
    expect(categoriesFromFlags({ ...ALL_ON, invent_feed: false })).not.toContain('Inventory');
  });

  it('leaves a category with no switch behind it allowed rather than denying it', () => {
    // Monthly and Briefing have no column on the user record, and denying them off a column that does not exist would be inventing a rule
    const none = categoriesFromFlags({ rev_feed: false, ops_feed: false, prc_feed: false, trend_feed: false, invent_feed: false });
    expect(none).toContain('Monthly');
    expect(none).toContain('Briefing');
    expect(none).not.toContain('Revenue');
  });

  it('allows everything when the record cannot be read, rather than locking a rep out of their own data', () => {
    expect(categoriesFromFlags(null)).toEqual([...WHISPER_CATEGORIES]);
  });
});

describe('a demo login may restrict further but never wider', () => {
  it('takes the narrower of the record and the demo limit', () => {
    expect(narrowest(['Revenue', 'Pricing'], ['Revenue'])).toEqual(['Revenue']);
    // the demo naming a category the record withholds must not hand it back
    expect(narrowest(['Revenue'], ['Revenue', 'Pricing'])).toEqual(['Revenue']);
  });

  it('leaves the record alone where the login restricts nothing', () => {
    expect(narrowest(['Revenue', 'Pricing'], undefined)).toEqual(['Revenue', 'Pricing']);
  });

  it('keeps one login without Pricing, since no rep in this data has a switch turned off', () => {
    // every rep with a real book has every feed on, so without this the category gate would never be exercised at all
    expect(DEMO_CATEGORY_LIMIT.priya).not.toContain('Pricing');
    expect(DEMO_CATEGORY_LIMIT.marcus).toBeUndefined();
    expect(DEMO_CATEGORY_LIMIT.dana).toBeUndefined();
  });

  it('gives priya nothing her own record would not allow', () => {
    const fromRecord = categoriesFromFlags(ALL_ON);
    for (const c of narrowest(fromRecord, DEMO_CATEGORY_LIMIT.priya)) {
      expect(fromRecord).toContain(c);
    }
  });
});
