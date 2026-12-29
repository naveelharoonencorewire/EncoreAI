import { describe, expect, it, vi } from 'vitest';
import { pipeline } from './support/pipeline';
import { scopeFromToken } from '../src/auth/permission';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { calendarYearsAsked } from '../src/pipeline/calendar-year-sales';

function ledger(heldFrom = '2024-01-01', heldTo = '2026-02-15') {
  const data = new MockDataProvider();
  vi.spyOn(data, 'getCoverageDate').mockResolvedValue('2026-02-15');
  vi.spyOn(data, 'getAsOf').mockResolvedValue('February 2026');
  const read = vi.spyOn(data, 'getAccountSalesBetween').mockImplementation(async (_id, from, to) => ({
    sales: from === '2025-01-01' ? (to === '2025-12-31' ? 12000 : 800) : from === '2024-01-01' ? 9000 : 1000,
    orders: 3,
    heldFrom,
    heldTo,
  }));
  const monthly = vi.spyOn(data, 'getMonthlySales');
  return { data, read, monthly };
}

describe('calendar-year sales through the account pipeline', () => {
  it.each(['graph their yearly sales?', 'chart their annual sales', 'graph their sales by year', 'compare sales in 2025 and 2026'])(
    'retains the account and reads calendar-year totals: %s',
    async (question) => {
      const { data, read, monthly } = ledger();
      const p = pipeline({ data });
      const scope = scopeFromToken('dana');
      await p.run('years', scope, 'Brief me on Williams Collective', 'first');
      const result = await p.run(
        'years',
        scope,
        question.includes('graph') || question.includes('chart') ? question : `${question} as a chart`,
        'second',
      );
      expect(result.resolvedCustId).toBe(1);
      expect(result.answer?.chart?.kind, JSON.stringify(result)).toBe('bar');
      expect(result.answer?.chart?.title).toContain('sales by calendar year');
      const comparing = question.startsWith('compare');
      expect(result.answer?.chart?.points).toEqual([
        comparing
          ? { label: '2025 YTD through 15 February 2025', value: 800, display: '$800' }
          : { label: '2025', value: 12000, display: '$12,000' },
        { label: '2026 YTD through 15 February 2026', value: 1000, display: '$1,000' },
      ]);
      expect(result.answer?.chart?.partial).toBe(true);
      expect(result.answer?.chart?.period).toContain(comparing ? 'Matching year-to-date periods' : 'not like-for-like');
      expect(read).toHaveBeenCalledWith(1, '2025-01-01', comparing ? '2025-02-15' : '2025-12-31');
      expect(read).toHaveBeenCalledWith(1, '2026-01-01', '2026-02-15');
      expect(monthly).not.toHaveBeenCalled();
    },
  );
  it('honors explicitly named years rather than substituting the latest pair', async () => {
    const { data, read } = ledger();
    const result = await pipeline({ data }).run(
      'named',
      scopeFromToken('dana'),
      'Graph sales for Williams Collective in 2024 and 2025',
      'named',
    );
    expect(result.answer?.chart?.points.map((p) => p.label)).toEqual(['2024', '2025']);
    expect(result.answer?.chart?.partial).toBe(false);
    expect(read).toHaveBeenCalledWith(1, '2024-01-01', '2024-12-31');
  });
  it('compares completed years in full even when the latest ledger year is partial', async () => {
    const { data, read } = ledger();
    const result = await pipeline({ data }).run(
      'complete',
      scopeFromToken('dana'),
      'Compare sales for Williams Collective in 2024 and 2025 as a chart',
      'complete',
    );
    expect(result.answer?.chart?.points.map((p) => p.label)).toEqual(['2024', '2025']);
    expect(read).toHaveBeenCalledWith(1, '2024-01-01', '2024-12-31');
    expect(read).toHaveBeenCalledWith(1, '2025-01-01', '2025-12-31');
  });
  it('explains missing full-year coverage and offers monthly history without inventing a total', async () => {
    const { data } = ledger('2025-07-01');
    const result = await pipeline({ data }).run('missing', scopeFromToken('dana'), 'Graph yearly sales for Williams Collective', 'missing');
    expect(result.answer?.chart).toBeUndefined();
    expect(result.answer?.written).toContain('coverage is unavailable for 2025');
    expect(result.answer?.written).toContain('monthly sales chart instead');
    expect(result.answer?.written).not.toContain('$12,000');
  });
  it('never reads sales without Revenue permission', async () => {
    const { data, read } = ledger();
    const result = await pipeline({ data }).run(
      'denied',
      { ...scopeFromToken('dana'), allowedCategories: [] },
      'Graph yearly sales for Williams Collective',
      'denied',
    );
    expect(result.answer?.chart).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });
  it('keeps the rolling-year chart monthly', async () => {
    const result = await pipeline().run(
      'rolling',
      scopeFromToken('dana'),
      'Graph sales for Williams Collective over the last year',
      'rolling',
    );
    expect(result.answer?.chart?.kind).toBe('line');
    expect(result.answer?.chart?.points).toHaveLength(12);
  });
  it('keeps ordinary yearly answers text-only, with a chart available on follow-up', async () => {
    const { data } = ledger();
    const p = pipeline({ data });
    const scope = scopeFromToken('dana');
    const first = await p.run('text', scope, 'Show yearly sales for Williams Collective', 'text');
    expect(first.answer?.chart).toBeUndefined();
    expect(first.answer?.written).toContain('2025: $12,000');
    expect(first.answer?.tableSnapshots?.[0].table).toBe('MainSlsHist');
    const second = await p.run('text', scope, 'Chart that', 'chart');
    expect(second.answer?.chart?.kind).toBe('bar');
  });
});

describe('calendar years only where sales by year were asked', () => {
  const ask = (text: string) => pipeline().run(`years-${text}`, scopeFromToken('dana'), text, 'years');

  it('leaves a briefing that names two years to the routes it had before', async () => {
    const r = await ask('brief me on Williams Collective, how were sales in 2024 and 2025');
    expect(r.answer?.written).toContain('Williams Collective');
    expect(r.answer?.written.split(/\n/)[0]).not.toContain('sales by calendar year');
  });

  it('answers two years by month without a yearly total', async () => {
    const r = await ask('Williams Collective sales for 2023 and 2024 by month');
    expect(r.answer?.written ?? '').not.toContain('sales by calendar year');
  });

  it.each(['How did Williams Collective sales change from 2024 to 2025?', 'compare Williams Collective sales 2024 vs 2025'])(
    'compares both years to the same date: %s',
    async (text) => {
      const r = await ask(text);
      expect(r.answer?.written).toContain('2024 YTD through 30 June 2024');
      expect(r.answer?.written).toContain('2025 YTD through 30 June 2025');
    },
  );
});

describe('calendar year recognition', () => {
  it.each([
    'Sales for 2023 and 2024 by month',
    'Sales for 2023 and 2024 by quarter',
    'Sales for 2023 and 2024 month by month',
    'Show monthly sales',
    'Graph sales over the last year',
    'Sales in January 2025',
    'Sales on 2025-01-01',
    'Graph yearly sales by product',
  ])('leaves other interpretations alone: %s', (text) => expect(calendarYearsAsked(text)).toBeNull());
  it('expands explicit calendar year ranges', () => {
    expect(calendarYearsAsked('Graph sales from 2024 to 2026')).toEqual([2024, 2025, 2026]);
  });
  it('honors counts and rejects backwards ranges', () => {
    expect(calendarYearsAsked('Graph yearly sales over the last five years')).toEqual({ latest: 5 });
    expect(calendarYearsAsked('Graph sales from 2026 to 2024')).toEqual([]);
  });
});
