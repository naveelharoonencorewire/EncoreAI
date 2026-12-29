import { describe, it, expect } from 'vitest';
import { bareMonthBucket, bucketForMonth, lastCompleteMonth, monthBucketLabel } from '@nudge/shared';

// the series is calendar months off the ledger, since their own monthly columns are trailing windows that would serve a window's figure under a month's name

describe('bucket zero is the last complete calendar month', () => {
  // the ledger read ends bucket zero on the last day of the last month their data covers in full
  it('takes the as-of month when the data ends on its last day', () => {
    expect(lastCompleteMonth('2025-06-30')).toEqual({ year: 2025, month: 6 });
    expect(lastCompleteMonth('2026-01-31')).toEqual({ year: 2026, month: 1 });
  });

  it('steps back a month when the data ends part way through one', () => {
    expect(lastCompleteMonth('2026-02-09')).toEqual({ year: 2026, month: 1 });
    expect(lastCompleteMonth('2025-07-01')).toEqual({ year: 2025, month: 6 });
  });

  it('steps back across a year boundary', () => {
    expect(lastCompleteMonth('2026-01-09')).toEqual({ year: 2025, month: 12 });
  });

  it('reads nothing from an as-of it cannot parse', () => {
    expect(lastCompleteMonth('the latest load')).toBeNull();
    expect(lastCompleteMonth('')).toBeNull();
  });
});

describe('a month the rep named picks its own bucket', () => {
  // asked for May against data ending 30 June, the answer must be May and not June
  it('gives May the bucket after June', () => {
    expect(bucketForMonth({ year: 2025, month: 5 }, '2025-06-30')).toBe(1);
    expect(bucketForMonth({ year: 2025, month: 6 }, '2025-06-30')).toBe(0);
    expect(bucketForMonth({ year: 2025, month: 4 }, '2025-06-30')).toBe(2);
  });

  it('counts from the last complete month when the data ends mid month', () => {
    expect(bucketForMonth({ year: 2026, month: 1 }, '2026-02-09')).toBe(0);
    expect(bucketForMonth({ year: 2025, month: 12 }, '2026-02-09')).toBe(1);
  });

  // a month past the end and a month older than the series both have no bucket, and must not fall back to a different month
  it('gives no bucket to a month the series does not reach', () => {
    expect(bucketForMonth({ year: 2026, month: 5 }, '2025-06-30')).toBeNull();
    expect(bucketForMonth({ year: 2023, month: 1 }, '2025-06-30')).toBeNull();
  });
});

describe('the window says which months it covers', () => {
  it('names one month for a month window', () => {
    expect(monthBucketLabel('2025-06-30', 0, 1)).toBe('June 2025');
    expect(monthBucketLabel('2025-06-30', 1, 1)).toBe('May 2025');
  });

  it('names both ends for a longer window', () => {
    expect(monthBucketLabel('2025-06-30', 0, 3)).toBe('April 2025 to June 2025');
  });

  it('says nothing where the as-of cannot be read', () => {
    expect(monthBucketLabel('the latest load', 0, 1)).toBeNull();
  });
});

describe('a month said without a year', () => {
  it('takes the most recent time that month happened', () => {
    expect(bareMonthBucket('Sales in May', '2025-06-30')).toBe(1);
    expect(bareMonthBucket('what did I sell in June', '2025-06-30')).toBe(0);
    expect(bareMonthBucket('sales for March', '2025-06-30')).toBe(3);
  });

  // the word may is a verb far more often than it is a month, so a preposition in front is what makes it one
  it('does not read the word may as the month', () => {
    expect(bareMonthBucket('May I ask what they bought', '2025-06-30')).toBeNull();
    expect(bareMonthBucket('that may be worth a look', '2025-06-30')).toBeNull();
  });

  it('leaves a month carrying a year to the reader that handles years', () => {
    expect(bareMonthBucket('sales in May 2025', '2025-06-30')).toBeNull();
  });
});
