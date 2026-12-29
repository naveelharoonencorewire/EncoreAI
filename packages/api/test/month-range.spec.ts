import { describe, it, expect } from 'vitest';
import { bareMonthBucket, monthBucketLabel, monthRange, quarterRange } from '@nudge/shared';

// "from April to June" must not give April alone under a heading reading April 2025

const ON = '2025-06-30';

describe('a range of months is read as a range', () => {
  it('reads from one month to another', () => {
    expect(monthRange('what were their sales from April to June', ON)).toEqual({ from: 0, count: 3 });
  });

  it('reads between one month and another', () => {
    expect(monthRange('what were their sales between January and March', ON)).toEqual({ from: 3, count: 3 });
  });

  it('reads a bare pair with no preposition in front', () => {
    expect(monthRange('sales April to June', ON)).toEqual({ from: 0, count: 3 });
  });

  it('reads through as well as to', () => {
    expect(monthRange('sales from January through March', ON)).toEqual({ from: 3, count: 3 });
  });

  it('reads a single month written twice as one month', () => {
    expect(monthRange('sales from May to May', ON)).toEqual({ from: 1, count: 1 });
  });

  // the series holds twelve buckets, so a range reaching past them cannot be answered from these columns
  it('declines a range that runs off the end of the series', () => {
    expect(monthRange('sales from June 2024 to June 2025', ON)).toBeNull();
  });

  it('declines when the months are the wrong way round', () => {
    expect(monthRange('sales from June to April', ON)).toBeNull();
  });

  it('reads nothing where no range was asked for', () => {
    expect(monthRange('what were their sales in April', ON)).toBeNull();
    expect(monthRange('what were their sales last month', ON)).toBeNull();
  });
});

describe('the bare month reader steps aside for a range', () => {
  // "from" is one of its prepositions, so it would match "from April" and never see the rest
  it('does not take the first month of a range', () => {
    expect(bareMonthBucket('what were their sales from April to June', ON)).toBeNull();
    expect(bareMonthBucket('what were their sales between January and March', ON)).toBeNull();
  });

  it('still reads a month named on its own', () => {
    expect(bareMonthBucket('what were their sales in April', ON)).toBe(2);
    expect(bareMonthBucket('what were their sales in May', ON)).toBe(1);
  });
});

describe('a named quarter is the quarter they named', () => {
  // "the first quarter" must not return April to June, which is the quarter after the one asked for
  it('reads Q1 as January to March', () => {
    expect(quarterRange('what were their sales in Q1', ON)).toEqual({ from: 3, count: 3 });
  });

  it('reads Q2 as April to June', () => {
    expect(quarterRange('what were their sales in Q2', ON)).toEqual({ from: 0, count: 3 });
  });

  it('reads the first quarter in words', () => {
    expect(quarterRange('what were their sales in the first quarter', ON)).toEqual({ from: 3, count: 3 });
  });

  it('reads the second quarter in words', () => {
    expect(quarterRange('sales in the second quarter', ON)).toEqual({ from: 0, count: 3 });
  });

  // the most recent Q4 to have closed is 2024, which the twelve buckets still hold, the same way a bare month takes its latest occurrence
  it('takes the most recent occurrence of a quarter that has closed', () => {
    expect(quarterRange('what were their sales in Q4', ON)).toEqual({ from: 6, count: 3 });
    expect(monthBucketLabel(ON, 6, 3)).toBe('October 2024 to December 2024');
  });

  // against data ending February 2025 the last closed Q1 is 2024, which is past the twelve buckets
  it('declines a quarter the series does not reach', () => {
    expect(quarterRange('what were their sales in Q1', '2025-02-28')).toBeNull();
  });

  it('is not confused by the last quarter, which is a window and not a named one', () => {
    expect(quarterRange('what were their sales last quarter', ON)).toBeNull();
  });
});

describe('the label a range is given', () => {
  it('spans the months it really covers', () => {
    expect(monthBucketLabel(ON, 0, 3)).toBe('April 2025 to June 2025');
    expect(monthBucketLabel(ON, 3, 3)).toBe('January 2025 to March 2025');
  });
});
