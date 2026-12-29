import { describe, it, expect } from 'vitest';
import { asksForTheYear, asksYearToDate, monthBucketLabel, yearToDateBuckets } from '@nudge/shared';
import { buildPeriodFacts } from '../src/data/period-facts';
import type { MonthlyRow } from '../src/data/data-provider';

// sales year to date is not the trailing twelve months, which overstates it

// one account's months, newest first, so bucket 0 is June 2025 and bucket 5 is January, the rest splitting the annual total
const ROW: MonthlyRow = {
  sales: [52_122, 16_973, 30_199, 3_000_000, 500_000, 108_649, 223_094, 223_094, 223_094, 223_094, 223_094, 223_097],
  costs: new Array(12).fill(null),
};

describe('year to date counts back to January rather than a full year', () => {
  it('gives six buckets against data ending in June', () => {
    expect(yearToDateBuckets('2025-06-30')).toBe(6);
  });

  it('gives one bucket in January, where the year has barely started', () => {
    expect(yearToDateBuckets('2026-01-31')).toBe(1);
  });

  it('gives twelve in December, where year to date and a full year agree', () => {
    expect(yearToDateBuckets('2025-12-31')).toBe(12);
  });

  // the coverage date is mid February, so the last complete month is January and only January has closed
  it('counts complete months, not the month the data stops inside', () => {
    expect(yearToDateBuckets('2026-02-09')).toBe(1);
  });

  it('reads nothing from an as-of it cannot parse', () => {
    expect(yearToDateBuckets('the latest load')).toBeNull();
  });
});

describe('year to date is not read as the trailing year', () => {
  it('is picked up on its own', () => {
    expect(asksYearToDate('what were their sales year to date')).toBe(true);
    expect(asksYearToDate('sales YTD')).toBe(true);
    expect(asksYearToDate('how are they doing so far this year')).toBe(true);
  });

  // the whole point: A_YEAR must not catch it and send it to the annual rollup
  it('is not the same question as the last year', () => {
    expect(asksForTheYear('what were their sales year to date')).toBe(false);
    expect(asksYearToDate('what were their sales last year')).toBe(false);
    expect(asksYearToDate('what were their sales in the last 12 months')).toBe(false);
  });

  it('leaves a trailing year question alone', () => {
    expect(asksForTheYear('what were their sales last year')).toBe(true);
    expect(asksForTheYear('what were their sales in the last 12 months')).toBe(true);
  });
});

describe('the figure and the label a rep is shown', () => {
  // January to June 2025 off the row above, which is what the six month read returns
  it('sums January to June rather than the twelve behind June', () => {
    const facts = buildPeriodFacts(ROW, 'last_6_months', ['Revenue'], false, 0, 'the year to date', 6);
    const sales = facts.find((f) => f.key === 'period_sales');
    expect(sales?.display).toBe('$3,707,943');
  });

  // the trailing twelve months is $5,046,510, which is the wrong figure for this question
  it('does not return the trailing twelve months', () => {
    const facts = buildPeriodFacts(ROW, 'last_6_months', ['Revenue'], false, 0, 'the year to date', 6);
    expect(facts.find((f) => f.key === 'period_sales')?.display).not.toBe('$5,046,510');
  });

  // the fixture has the shape of a real account, or the test above proves nothing about the fault
  it('carries the annual total across all twelve buckets', () => {
    const facts = buildPeriodFacts(ROW, 'last_6_months', ['Revenue'], false, 0, 'a year', 12);
    expect(facts.find((f) => f.key === 'period_sales')?.display).toBe('$5,046,510');
  });

  it('names the period in the label rather than calling it the last six months', () => {
    const facts = buildPeriodFacts(ROW, 'last_6_months', ['Revenue'], false, 0, 'the year to date', 6);
    expect(facts.find((f) => f.key === 'period_sales')?.label).toBe('Sales in the year to date');
  });

  it('spans January to June in the heading', () => {
    expect(monthBucketLabel('2025-06-30', 0, 6)).toBe('January 2025 to June 2025');
  });

  // a bucket count of one still reads as a single month, so January year to date is not mislabelled as a range
  it('reads as one month where only January has closed', () => {
    expect(monthBucketLabel('2026-01-31', 0, 1)).toBe('January 2026');
  });
});
