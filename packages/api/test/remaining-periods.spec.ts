import { describe, it, expect } from 'vitest';
import { asksTwoYears, halfRange, monthBucketLabel, monthsBeyondSeries, noSuchSpan, thisMonthAsked } from '@nudge/shared';
import { buildPeriodFacts } from '../src/data/period-facts';

// none of these is a wrong figure, but each is a question answered about a period nobody asked for

const ON = '2025-06-30';

describe('a half of the year is the half they named', () => {
  // not the last six months, which at a June coverage date is the same six months and at any other is not
  it('reads the first half as January to June', () => {
    expect(halfRange('what were their sales in the first half of the year', ON)).toEqual({ from: 0, count: 6 });
    expect(monthBucketLabel(ON, 0, 6)).toBe('January 2025 to June 2025');
  });

  it('reads the second half as July to December', () => {
    expect(halfRange('what were their sales in the second half', ON)).toEqual({ from: 6, count: 6 });
    expect(monthBucketLabel(ON, 6, 6)).toBe('July 2024 to December 2024');
  });

  it('reads H1 and H2', () => {
    expect(halfRange('sales in H1', ON)).toEqual({ from: 0, count: 6 });
    expect(halfRange('sales in H2', ON)).toEqual({ from: 6, count: 6 });
  });

  // against data ending in March, the last first half to close is 2024, and its January is past the twelve buckets
  it('declines a half the series cannot cover in full', () => {
    expect(halfRange('sales in the first half of the year', '2025-03-31')).toBeNull();
  });

  // the last second half to close is July to December 2024, which the twelve buckets do still hold
  it('still takes a half that fits', () => {
    expect(halfRange('sales in the second half', '2025-03-31')).toEqual({ from: 3, count: 6 });
    expect(monthBucketLabel('2025-03-31', 3, 6)).toBe('July 2024 to December 2024');
  });

  it('reads nothing where no half was named', () => {
    expect(halfRange('what were their sales in the last 6 months', ON)).toBeNull();
    expect(halfRange('what were their sales last quarter', ON)).toBeNull();
  });
});

describe('a month that has not finished', () => {
  it('spots a rep asking about the month in progress', () => {
    expect(thisMonthAsked('what were their sales this month')).toBe(true);
    expect(thisMonthAsked('how are they doing month to date')).toBe(true);
  });

  it('leaves the last complete month alone', () => {
    expect(thisMonthAsked('what were their sales last month')).toBe(false);
    expect(thisMonthAsked('what were their sales in May')).toBe(false);
  });
});

describe('a count of months past the end of the series', () => {
  it('names the count the rep asked for', () => {
    expect(monthsBeyondSeries('what were their sales in the last 18 months')).toBe(18);
    expect(monthsBeyondSeries('what were their sales in the last 24 months')).toBe(24);
  });

  it('leaves a count the series holds alone', () => {
    expect(monthsBeyondSeries('what were their sales in the last 9 months')).toBeNull();
    expect(monthsBeyondSeries('what were their sales in the last 12 months')).toBeNull();
  });

  it('says how far back the columns go rather than answering about a shorter period', () => {
    const said = noSuchSpan(18, 'June 2025');
    expect(said).toContain('18');
    expect(said).toContain('June 2025');
  });
});

describe('a comparison period that runs off the end of the series', () => {
  // nine months can give a comparison headed January 2024 to September 2024 with only three buckets of data behind it
  it('is dropped rather than summed short under a full label', () => {
    const row = { sales: new Array(12).fill(100), costs: new Array(12).fill(null) };
    const nine = buildPeriodFacts(row, 'last_6_months', ['Revenue'], false, 0, 'nine months', 9);
    expect(nine.find((f) => f.key === 'period_previous_sales')).toBeUndefined();
    expect(nine.find((f) => f.key === 'period_sales')?.display).toBe('$900');
  });

  it('is kept where the whole of it is in the series', () => {
    const row = { sales: new Array(12).fill(100), costs: new Array(12).fill(null) };
    const six = buildPeriodFacts(row, 'last_6_months', ['Revenue'], false, 0, null, 6);
    expect(six.find((f) => f.key === 'period_previous_sales')?.display).toBe('$600');
  });
});

describe('two years', () => {
  it('is told apart from one', () => {
    expect(asksTwoYears('what were their sales in the last 2 years')).toBe(true);
    expect(asksTwoYears('what were their sales in the last 24 months')).toBe(true);
    expect(asksTwoYears('what were their sales over two years')).toBe(true);
  });

  it('leaves a single year alone', () => {
    expect(asksTwoYears('what were their sales last year')).toBe(false);
    expect(asksTwoYears('what were their sales in the last 12 months')).toBe(false);
  });
});
