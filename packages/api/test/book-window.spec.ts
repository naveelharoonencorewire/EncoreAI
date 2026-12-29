import { describe, it, expect } from 'vitest';
import { bookWindowCovers, bookWindowFromText, bookWindowSpan } from '@nudge/shared';
import type { BookWindow, Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

// asked who sold the most in the last 7 days, the ranking covers those days and not the 12 months with a note, since the ledger holds every day

const scope = scopeFromToken('dana');

// the live model can ask which customer, so the ranking has to come from the words alone
class AsksBack extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return { ...c, intent: 'clarification_required', requiresClarification: true, entities: { ...c.entities, customerName: null } };
  }
}

function read(text: string): Pick<BookWindow, 'label' | 'count'> | null {
  const w = bookWindowFromText(text);
  return w ? { label: w.label, count: w.count } : null;
}

describe('the span a ranking is asked over', () => {
  it('reads days and weeks however they are said', () => {
    expect(read('wht custmer had the most salez in the las 7 dayz??')).toEqual({ label: 'the last 7 days', count: 7 });
    expect(read('who had the most sales in the last two weeks')).toEqual({ label: 'the last 2 weeks', count: 14 });
    expect(read('who sold the most over the last 3 weeks')).toEqual({ label: 'the last 3 weeks', count: 21 });
    expect(read('my biggest customers in 7 weeks')).toEqual({ label: 'the last 7 weeks', count: 49 });
    expect(read('top accounts for the last day')).toEqual({ label: 'the last day of their data', count: 1 });
    expect(read('who bought the most yesterday')).toEqual({ label: 'the last day of their data', count: 1 });
    expect(read('most sales last week')).toEqual({ label: 'the last 7 days', count: 7 });
    expect(read('most sales this fortnight')).toEqual({ label: 'the last 14 days', count: 14 });
    expect(read('who had the most sales in the past 10 days')).toEqual({ label: 'the last 10 days', count: 10 });
  });

  it('reads whole months, quarters and the year to date', () => {
    expect(read('top accounts last month')).toEqual({ label: 'the last full month', count: 1 });
    expect(read('top accounts over the last 3 months')).toEqual({ label: 'the last 3 full months', count: 3 });
    expect(bookWindowFromText('top accounts year to date')?.unit).toBe('year_to_date');
    expect(bookWindowFromText('top accounts this month')?.unit).toBe('month_to_date');
    expect(bookWindowFromText('top accounts this quarter')?.unit).toBe('quarter_to_date');
    expect(bookWindowFromText('top accounts last qtr')?.unit).toBe('last_quarter');
  });

  it('leaves the book its own 12 months', () => {
    expect(read('what are my top five accounts')).toBeNull();
    expect(read('top accounts over the last 12 months')).toBeNull();
    expect(read('Rank the top five accounts by current 12-month sales')).toBeNull();
    expect(read('top accounts in the last 5 years')).toBeNull();
  });
});

describe('the days a span holds, counted back from where their data ends', () => {
  const at = (text: string, on: string): { from: string; to: string } | null => bookWindowSpan(bookWindowFromText(text) as BookWindow, on);

  it('counts days back to and including the last day', () => {
    expect(at('the last 7 days', '2026-03-31')).toEqual({ from: '2026-03-25', to: '2026-03-31' });
    expect(at('the last day', '2026-03-31')).toEqual({ from: '2026-03-31', to: '2026-03-31' });
    expect(at('the last 3 weeks', '2026-03-31')).toEqual({ from: '2026-03-11', to: '2026-03-31' });
  });

  it('takes whole months only once their data reaches the month end', () => {
    expect(at('last month', '2026-03-31')).toEqual({ from: '2026-03-01', to: '2026-03-31' });
    expect(at('last month', '2026-02-09')).toEqual({ from: '2026-01-01', to: '2026-01-31' });
    expect(at('the last 3 months', '2026-02-09')).toEqual({ from: '2025-11-01', to: '2026-01-31' });
    expect(at('last quarter', '2026-03-31')).toEqual({ from: '2026-01-01', to: '2026-03-31' });
    expect(at('last quarter', '2026-02-09')).toEqual({ from: '2025-10-01', to: '2025-12-31' });
  });

  it('runs a to date span from the start of it', () => {
    expect(at('year to date', '2026-03-31')).toEqual({ from: '2026-01-01', to: '2026-03-31' });
    expect(at('this quarter', '2026-02-09')).toEqual({ from: '2026-01-01', to: '2026-02-09' });
    expect(at('this month', '2026-02-09')).toEqual({ from: '2026-02-01', to: '2026-02-09' });
  });

  it('says the days and where their data ends', () => {
    const w = bookWindowFromText('the last 7 days') as BookWindow;
    expect(bookWindowCovers(w, { from: '2026-03-25', to: '2026-03-31' }, '2026-03-31')).toBe(
      'the last 7 days, 25 March 2026 to 31 March 2026, and their data runs to 31 March 2026',
    );
  });
});

describe('the largest accounts over a span', () => {
  it('ranks the last 7 days and says which days they were', async () => {
    const r = await pipeline({ llm: new AsksBack() }).run('w1', scope, 'wht custmer had the most salez in the las 7 dayz??', 'c1');
    expect(r.tool).toBe('GetPortfolio');
    const written = r.answer?.written ?? '';
    expect(written).toContain('## your largest accounts by sales in the last 7 days');
    expect(written).toContain('Sales in the last 7 days');
    expect(written).toContain('Orders in the last 7 days');
    expect(written).toContain('Dates covered: the last 7 days, 24 June 2025 to 30 June 2025, and their data runs to 30 June 2025.');
    expect(written).not.toContain('12 months');
    expect(r.answer?.spoken ?? '').toContain('is your largest in the last 7 days');
    expect(r.spans.find((s) => s.stage === 'validate')?.status).toBe('ok');
  });

  it('leads with whoever bought most in the span, not the largest of the year', async () => {
    const year = await pipeline({ llm: new AsksBack() }).run('w2', scope, 'what are my top accounts', 'c1');
    const fortnight = await pipeline({ llm: new AsksBack() }).run('w3', scope, 'who had the most sales in the last two weeks', 'c1');
    const lead = (s: string): string => /\n- ([^-]+?) - /.exec(s)?.[1] ?? '';
    expect(lead(fortnight.answer?.written ?? '')).not.toBe(lead(year.answer?.written ?? ''));
    expect(fortnight.answer?.written ?? '').toContain('Sales in the last 2 weeks');
  });

  it('keeps the span on the next page', async () => {
    const tools = router();
    const w = bookWindowFromText('the last 3 weeks');
    const second = await tools.runPortfolio({ scope, view: 'largest', window: w, startAt: 2 });
    expect(second.window).toBe('the last 3 weeks');
    expect(second.entries[0]?.facts[0]?.label).toBe('Sales in the last 3 weeks');
  });
});
