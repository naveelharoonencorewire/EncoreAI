import { describe, it, expect } from 'vitest';
import { twelveMonths } from '../src/tools/sales-tools';

// the last 12 months as Data Whispers counts them, invoice_dt > MaxDate - 365, which is 365 days ending on their last day

describe('the default 12 months of a list across the book', () => {
  it('is the calendar year back where no 29 February falls inside it', () => {
    expect(twelveMonths('2025-06-30')).toMatchObject({ from: '2024-07-01', to: '2025-06-30' });
    expect(twelveMonths('2026-04-30')).toMatchObject({ from: '2025-05-01', to: '2026-04-30' });
  });

  it('is still 365 days where a 29 February falls inside it, as theirs is', () => {
    expect(twelveMonths('2024-06-30')).toMatchObject({ from: '2023-07-02', to: '2024-06-30', said: '2 July 2023 to 30 June 2024' });
    expect(twelveMonths('2028-02-29')).toMatchObject({ from: '2027-03-02', to: '2028-02-29' });
  });

  it('has nothing to count from without a last day', () => {
    expect(twelveMonths(null)).toBeNull();
    expect(twelveMonths('not a day')).toBeNull();
  });
});
