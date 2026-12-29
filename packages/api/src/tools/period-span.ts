import {
  asksTwoYears,
  bareMonthBucket,
  bucketForNamedMonth,
  countedMonths,
  datesNamed,
  daySpan,
  halfRange,
  halfNamed,
  quarterNamed,
  noSuchPart,
  monthOutOfRange,
  monthRange,
  monthsBeyondSeries,
  namedYearRange,
  noSuchMonth,
  noSuchSpan,
  noSuchYear,
  quarterRange,
  subMonthAsked,
  thisMonthAsked,
  yearToDateBuckets,
  asksYearToDate,
} from '@nudge/shared';
import type { MonthSpan } from '@nudge/shared';

export interface PeriodReading {
  span: MonthSpan | null;
  spanKind?: 'named' | 'year_to_date';
  refusal: string | null;
  finerThanAMonth: string | null;
  twoYears: boolean;
}

export function readPeriod(text: string, coverage: string | null, asOf: string): PeriodReading {
  const empty = { span: null, refusal: null, finerThanAMonth: null, twoYears: false };
  const said = String(text ?? '');
  if (said.trim().length === 0) return empty;

  // a day written out is the most exact thing a rep can name and nothing below reads it, so it goes first or 1 January comes back as January unannounced
  const days = datesNamed(said);
  const onDays = daySpan(days, coverage);
  if (onDays?.outside) return { ...empty, refusal: noSuchMonth(onDays.outside, asOf) };
  if (onDays?.span) {
    const finer = onDays.wholeMonths ? null : [...new Set(days.map((d) => d.said))].join(' and ');
    return { ...empty, span: onDays.span, spanKind: 'named', finerThanAMonth: finer };
  }

  // two years is both annual columns and never a span of theirs, so it is settled before anything counts buckets
  if (asksTwoYears(said)) return { ...empty, twoYears: true };

  const tooMany = monthsBeyondSeries(said);
  if (tooMany) return { ...empty, refusal: noSuchSpan(tooMany, asOf) };

  const missing = monthOutOfRange(said, asOf);
  if (missing) return { ...empty, refusal: noSuchMonth(missing, asOf) };

  const ranged = monthRange(said, coverage) ?? quarterRange(said, coverage) ?? halfRange(said, coverage) ?? namedYearRange(said, coverage);
  if (ranged) return { ...empty, span: ranged, spanKind: 'named' };

  if (quarterNamed(said) !== null) return { ...empty, refusal: noSuchPart('quarter', asOf) };
  if (halfNamed(said) !== null) return { ...empty, refusal: noSuchPart('half', asOf) };

  // a year their columns cannot cover in full, checked only once no range read it, since 2024 in a range is the range's business
  const noYear = noSuchYear(said, asOf);
  if (noYear) return { ...empty, refusal: noYear };

  const bucket = bucketForNamedMonth(said, coverage) ?? bareMonthBucket(said, coverage);
  if (bucket !== null) return { ...empty, span: { from: bucket, count: 1 }, spanKind: 'named' };

  if (asksYearToDate(said)) {
    const count = yearToDateBuckets(coverage);
    if (count) return { ...empty, span: { from: 0, count }, spanKind: 'year_to_date' };
  }

  const counted = countedMonths(said);
  if (counted) return { ...empty, span: { from: 0, count: counted }, spanKind: 'named' };

  return { ...empty, finerThanAMonth: subMonthAsked(said) ?? (thisMonthAsked(said) ? 'this month' : null) };
}
