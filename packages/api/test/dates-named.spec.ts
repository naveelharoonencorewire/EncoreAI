import { describe, it, expect } from 'vitest';
import { asksForDates, datesNamed, monthlyGrainNote, periodDates } from '@nudge/shared';
import type { Classification, PeriodSummary } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { readPeriod } from '../src/tools/period-span';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { pipeline } from './support/pipeline';

// their data runs to the end of March 2026
const COVERAGE = '2026-03-31';
const AS_OF = 'March 2026';

describe('a date written out is read as a day', () => {
  it('reads the usual ways of writing one', () => {
    expect(datesNamed('sales on January 1, 2026').map((d) => [d.year, d.month, d.day])).toEqual([[2026, 1, 1]]);
    expect(datesNamed('sales on 1 January 2026').map((d) => [d.year, d.month, d.day])).toEqual([[2026, 1, 1]]);
    expect(datesNamed('sales on 2026-01-01').map((d) => [d.year, d.month, d.day])).toEqual([[2026, 1, 1]]);
    expect(datesNamed('sales on 12/31/2025').map((d) => [d.year, d.month, d.day])).toEqual([[2025, 12, 31]]);
    expect(datesNamed('sales on February 29, 2024 only').map((d) => [d.year, d.month, d.day])).toEqual([[2024, 2, 29]]);
  });

  it('leaves a month and a year alone, and a date that does not exist', () => {
    expect(datesNamed('sales in March 2026')).toEqual([]);
    expect(datesNamed('orders from February 30, 2026')).toEqual([]);
    expect(datesNamed('the last 7 days')).toEqual([]);
  });
});

describe('a period named by its days is answered by its months, and says so', () => {
  it('serves the month of a single day and names the day it could not break out', () => {
    // asked for 1 January only, the whole month must not come back with nothing said
    const r = readPeriod('What were POWER SOLUTIONS LLC sales from January 1, 2026 through January 1, 2026, inclusive?', COVERAGE, AS_OF);
    expect(r.span).toEqual({ from: 2, count: 1 });
    expect(r.finerThanAMonth).toContain('January 1, 2026');
  });

  it('refuses a day outside the months held rather than serving last month', () => {
    // asked for 29 February 2024, the answer must not be March 2026
    const r = readPeriod('What were POWER SOLUTIONS LLC sales on February 29, 2024 only?', COVERAGE, AS_OF);
    expect(r.span).toBeNull();
    expect(r.refusal).toContain('February 29, 2024');
  });

  it('answers two days in neighbouring months with the later month beside the one before', () => {
    const r = readPeriod(
      'Compare POWER SOLUTIONS LLC sales on December 31, 2025 versus January 1, 2026. Label each date and amount.',
      COVERAGE,
      AS_OF,
    );
    expect(r.span).toEqual({ from: 2, count: 1 });
    expect(r.finerThanAMonth).toContain('December 31, 2025');
    expect(r.finerThanAMonth).toContain('January 1, 2026');
  });

  it('reads a range given end first as the month it sits in and says the days were not broken out', () => {
    const r = readPeriod('Show POWER SOLUTIONS LLC sales from March 31, 2026 through March 1, 2026.', COVERAGE, AS_OF);
    expect(r.span).toEqual({ from: 0, count: 1 });
    expect(r.finerThanAMonth).not.toBeNull();
  });

  it('takes days that start and end whole months as those months with nothing to say', () => {
    expect(readPeriod('sales from January 1, 2026 to January 31, 2026', COVERAGE, AS_OF)).toMatchObject({
      span: { from: 2, count: 1 },
      finerThanAMonth: null,
    });
    expect(readPeriod('sales from 1 February 2026 to 31 March 2026', COVERAGE, AS_OF)).toMatchObject({
      span: { from: 0, count: 2 },
      finerThanAMonth: null,
    });
  });

  it('leaves the words it already read alone', () => {
    expect(readPeriod('sales last week', COVERAGE, AS_OF).finerThanAMonth).toBe('last week');
    expect(readPeriod('sales in February 2026', COVERAGE, AS_OF).span).toEqual({ from: 1, count: 1 });
  });
});

describe('the exact dates are stated when the rep asks for them', () => {
  it('names the first and last day of the months served and where their data ends', () => {
    // asked for february with the exact date range, the answer carries the dates and not February 2026 alone
    expect(periodDates(COVERAGE, 1, 1)).toBe('1 February 2026 to 28 February 2026, and their data runs to 31 March 2026');
    expect(periodDates(COVERAGE, 0, 3)).toBe('1 January 2026 to 31 March 2026, and their data runs to 31 March 2026');
  });

  it('hears an ask for dates and leaves an ordinary period question alone', () => {
    expect(asksForDates("What were DYNALECTRIC COMPANY's sales in February 2026? Give the exact date range.")).toBe(true);
    expect(asksForDates("define exactly what 'last month' means in your data, including start date, end date, and data cutoff")).toBe(true);
    expect(asksForDates('Include exact periods.')).toBe(true);
    expect(asksForDates('What were their sales last month?')).toBe(false);
    expect(asksForDates('sales on January 1, 2026')).toBe(false);
  });

  it('puts the dates under the heading of the period answer', () => {
    const answer = new AnswerGenerationService(new FakeLlmProvider()).period({
      customer: { custId: 1, name: 'DYNALECTRIC COMPANY', customerType: 'CONTRACTOR' },
      window: 'last_month',
      named: true,
      covers: 'February 2026',
      dates: '1 February 2026 to 28 February 2026, and their data runs to 31 March 2026',
      facts: [{ key: 'period_sales', label: 'Sales in February 2026', value: 1673068, display: '$1,673,068' }],
      groups: [],
      asOf: 'March 2026',
      partial: false,
    } as PeriodSummary);
    expect(answer.written).toContain('Dates covered: 1 February 2026 to 28 February 2026, and their data runs to 31 March 2026.');
  });
});

describe('a period asked by its dates is answered rather than asked back', () => {
  class AskedBack extends FakeLlmProvider {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      return {
        ...c,
        intent: 'clarification_required',
        requiresClarification: true,
        clarificationQuestion: "I can't define the exact start date from the routing layer.",
        entities: { ...c.entities, customerName: 'Williams Collective' },
      };
    }
  }
  it('answers the dates of last month instead of asking', async () => {
    // the live model can ask this back, saying the routing layer cannot define the dates
    const r = await pipeline({ llm: new AskedBack() }).run(
      'd1',
      scopeFromToken('dana'),
      "For Williams Collective, define exactly what 'last month' means in your data, including start date, end date, and data cutoff, then give sales.",
      'c1',
    );
    expect(r.intent).toBe('period_sales');
    expect(r.outcome).not.toBe('clarify');
  });

  it('still asks back about a date that does not exist', async () => {
    const r = await pipeline({ llm: new AskedBack() }).run(
      'd2',
      scopeFromToken('dana'),
      'Show Williams Collective orders from February 30, 2026.',
      'c1',
    );
    expect(r.outcome).toBe('clarify');
  });
});

describe('the note names the months served for a span of them', () => {
  it('names two months rather than falling back to the last full month', () => {
    expect(monthlyGrainNote('December 31, 2025 and March 1, 2026', 'December 2025 to March 2026', true)).toContain(
      'This is December 2025 to March 2026.',
    );
    expect(monthlyGrainNote('yesterday', 'April 2025 to June 2025')).toContain('the last full month');
  });
});
