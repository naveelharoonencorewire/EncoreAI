import { describe, it, expect } from 'vitest';
import { asksForTheYear, windowFromText } from '@nudge/shared';

// their windows stop at six months, so a twelve month question snapped to the nearest one would answer half of it while seeming to answer all of it

describe('a question about a year is answered from the annual rollup', () => {
  it('knows the ways a rep asks for a year', () => {
    for (const said of [
      'How much did I sell to Hidalgo in the last 12 months?',
      'in the last twelve months',
      'over the past year',
      'in the last year',
      'what did they buy over the last 52 weeks',
      'sales in the last 365 days',
    ]) {
      expect(asksForTheYear(said), said).toBe(true);
    }
  });

  it('leaves a shorter window alone', () => {
    for (const said of [
      'in the last six months',
      'what did I sell last month',
      'the last quarter',
      'in the last 90 days',
      'their biggest year',
    ]) {
      expect(asksForTheYear(said), said).toBe(false);
    }
  });

  // the window reader takes a counted window and snaps it to the nearest bucket, which is right for everything shorter than a year
  it('still reads a counted window a rep really did ask for', () => {
    expect(windowFromText('in the last six months')).toBe('last_6_months');
    expect(windowFromText('in the last 30 days')).toBe('last_month');
    // no count means the model's own reading stands, which is how a bare "last month" has always worked
    expect(windowFromText('in the last month')).toBeNull();
  });
});
