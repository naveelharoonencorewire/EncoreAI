import { describe, it, expect } from 'vitest';
import { readPeriod } from '../src/tools/period-span';

// the spoken path shares the typed reading of a period, or asking for May out loud returns June

const ON = '2025-06-30';
const AS_OF = 'June 2025';

const read = (text: string) => readPeriod(text, ON, AS_OF);

describe('one reading of a period, whether it was typed or spoken', () => {
  it('takes a month the rep named', () => {
    expect(read('what were their sales in May')).toMatchObject({ span: { from: 1, count: 1 }, spanKind: 'named' });
    expect(read('sales in April 2025')).toMatchObject({ span: { from: 2, count: 1 } });
  });

  it('takes a range', () => {
    expect(read('sales from April to June')).toMatchObject({ span: { from: 0, count: 3 }, spanKind: 'named' });
    expect(read('sales between January and March')).toMatchObject({ span: { from: 3, count: 3 } });
  });

  it('takes a named quarter and a named half', () => {
    expect(read('sales in Q1')).toMatchObject({ span: { from: 3, count: 3 } });
    expect(read('sales in the first half of the year')).toMatchObject({ span: { from: 0, count: 6 } });
  });

  it('takes year to date and says which it is', () => {
    expect(read('sales year to date')).toMatchObject({ span: { from: 0, count: 6 }, spanKind: 'year_to_date' });
  });

  it('takes a count of months exactly', () => {
    expect(read('sales in the last 2 months')).toMatchObject({ span: { from: 0, count: 2 } });
    expect(read('sales in the last 9 months')).toMatchObject({ span: { from: 0, count: 9 } });
  });

  it('refuses a count past the end of the series by name', () => {
    expect(read('sales in the last 18 months').refusal).toContain('18');
    expect(read('sales in the last 18 months').span).toBeNull();
  });

  it('refuses a year the columns cannot cover in full', () => {
    expect(read('sales in 2024').refusal).toContain('2024');
  });

  it('refuses a month outside their figures', () => {
    expect(read('sales in December 2025').refusal).toContain('December 2025');
  });

  it('sends two years to the annual columns rather than to a span', () => {
    expect(read('sales in the last 2 years')).toMatchObject({ twoYears: true, span: null });
    expect(read('sales in the last 24 months')).toMatchObject({ twoYears: true });
  });

  it('names a grain finer than a month rather than swapping one in', () => {
    expect(read('sales last week').finerThanAMonth).toBe('last week');
    expect(read('sales yesterday').finerThanAMonth).toBe('yesterday');
    expect(read('sales this month').finerThanAMonth).toBe('this month');
  });

  // at a February coverage date neither Q1 nor the first half is inside the twelve columns
  it('refuses a quarter or a half the series cannot reach rather than dropping to a window', () => {
    const mid = (t: string) => readPeriod(t, '2026-02-09', 'February 2026');
    expect(mid('sales in Q1').refusal).toContain('quarter');
    expect(mid('sales in Q1').span).toBeNull();
    expect(mid('sales in the first half of the year').refusal).toContain('half of the year');
  });

  it('still takes a quarter and a half the series does reach', () => {
    const mid = (t: string) => readPeriod(t, '2026-02-09', 'February 2026');
    expect(mid('sales in Q4').span).toEqual({ from: 1, count: 3 });
    expect(mid('sales in the second half').span).toEqual({ from: 1, count: 6 });
  });

  it('reads nothing special from a plain window question', () => {
    expect(read('sales last month')).toMatchObject({ span: null, refusal: null, finerThanAMonth: null, twoYears: false });
    expect(read('sales last quarter').span).toBeNull();
  });

  // the voice path passes whatever the model copied across, which may be nothing at all
  it('is safe on an empty question', () => {
    expect(read('')).toMatchObject({ span: null, refusal: null });
    expect(readPeriod('sales in May', null, AS_OF).span).toBeNull();
  });
});
