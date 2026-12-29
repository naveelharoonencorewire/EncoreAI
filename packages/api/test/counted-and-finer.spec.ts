import { describe, it, expect } from 'vitest';
import { countedMonths, monthlyGrainNote, namedYearRange, noSuchYear, subMonthAsked } from '@nudge/shared';

// two months must not round to one, since 60 days sits nearer 31 than 91, and a week must not turn into a month unannounced

const ON = '2025-06-30';

describe('a count of months is a count of their buckets', () => {
  it('reads the number the rep said', () => {
    expect(countedMonths('sales in the last 2 months')).toBe(2);
    expect(countedMonths('sales in the last 4 months')).toBe(4);
    expect(countedMonths('sales in the last nine months')).toBe(9);
  });

  // their series is twelve columns, so a longer count is not a span they can answer
  it('declines a count past the end of the series', () => {
    expect(countedMonths('sales in the last 18 months')).toBeNull();
    expect(countedMonths('sales in the last 24 months')).toBeNull();
  });

  it('reads nothing where no count was given', () => {
    expect(countedMonths('sales last month')).toBeNull();
    expect(countedMonths('sales last quarter')).toBeNull();
  });

  // a week and a day are units their columns have no grain for, so they must not be read as a month count
  it('does not read a count of days or weeks as months', () => {
    expect(countedMonths('sales in the last 7 days')).toBeNull();
    expect(countedMonths('sales in the last 2 weeks')).toBeNull();
  });
});

describe('a period finer than a month is named rather than swapped in silence', () => {
  it('spots the words a rep uses for it', () => {
    expect(subMonthAsked('what were their sales last week')).toBe('last week');
    expect(subMonthAsked('what were their sales yesterday')).toBe('yesterday');
  });

  // it is read back into the answer, so taking only the tail of it would produce "I can't break out 7 days"
  it('says it back the way the rep put it', () => {
    expect(subMonthAsked('what were their sales in the last 7 days')).toBe('the last 7 days');
    expect(subMonthAsked('what were their sales in the last 2 weeks')).toBe('the last 2 weeks');
    expect(subMonthAsked('what were their sales over 7 days')).toBe('7 days');
  });

  it('leaves a month or longer alone', () => {
    expect(subMonthAsked('what were their sales last month')).toBeNull();
    expect(subMonthAsked('what were their sales in the last 3 months')).toBeNull();
  });

  // the note says what was asked for and what is being given instead, so the swap is visible before the figure is read
  it('says what it cannot do and what it did', () => {
    const note = monthlyGrainNote('last week', 'June 2025');
    expect(note).toContain('monthly');
    expect(note).toContain('last week');
    expect(note).toContain('June 2025');
  });

  it('falls back to plain words where the months are a range', () => {
    expect(monthlyGrainNote('yesterday', 'April 2025 to June 2025')).toContain('the last full month');
  });
});

describe('a year the rep named', () => {
  // their series reaches back twelve months from June 2025, so no calendar year has closed inside it
  it('declines a year the columns cannot cover in full', () => {
    expect(namedYearRange('what were their sales in 2024', ON)).toBeNull();
    expect(noSuchYear('what were their sales in 2024', 'June 2025')).toContain('2024');
  });

  // against data ending December 2024, that year has closed and every month of it is in the series
  it('takes a year that closed inside the series', () => {
    expect(namedYearRange('what were their sales in 2024', '2024-12-31')).toEqual({ from: 0, count: 12 });
  });

  it('reads nothing where no year was named', () => {
    expect(namedYearRange('what were their sales last year', ON)).toBeNull();
    expect(noSuchYear('what were their sales last year', 'June 2025')).toBeNull();
  });
});
