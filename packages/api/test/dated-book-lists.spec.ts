import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { bookWindowFromText, rangeForWindow, yearEarlier } from '@nudge/shared';
import type { BookWindow, Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { QuietRow, WindowSalesRow } from '../src/data/data-provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a quarter, or a count of days, is read for those days off the dated ledger, so it is never answered with the rolling year and nothing said

describe('a counted span as days', () => {
  const quarter = bookWindowFromText('last quarter') as BookWindow;

  it('counts the days back from where their data ends', () => {
    const r = rangeForWindow(bookWindowFromText('in the last 90 days') as BookWindow, '2025-06-30');
    expect(r).toMatchObject({ from: '2025-04-02', to: '2025-06-30' });
    expect(r?.said).toBe('the last 90 days, 2 April 2025 to 30 June 2025');
  });

  it('takes the quarter their data ends on when it is whole, and the one before when it is not', () => {
    expect(rangeForWindow(quarter, '2025-06-30')).toMatchObject({ from: '2025-04-01', to: '2025-06-30' });
    expect(rangeForWindow(quarter, '2025-06-15')).toMatchObject({ from: '2025-01-01', to: '2025-03-31' });
    expect(rangeForWindow(quarter, '2026-01-31')).toMatchObject({ from: '2025-10-01', to: '2025-12-31' });
  });

  // a list cut to last month once read the trailing month back from the data's last day, under a label saying the last full month
  it('reads last month as the last whole calendar month, as the book windows do', () => {
    const month = bookWindowFromText('declining last month') as BookWindow;
    expect(rangeForWindow(month, '2026-09-30')).toMatchObject({ from: '2026-09-01', to: '2026-09-30' });
    expect(rangeForWindow(month, '2026-02-09')).toMatchObject({ from: '2026-01-01', to: '2026-01-31' });
    expect(rangeForWindow(bookWindowFromText('in the last 3 months') as BookWindow, '2026-02-09')).toMatchObject({
      from: '2025-11-01',
      to: '2026-01-31',
    });
  });

  // a null here once dropped the list back to the year with nothing said
  it('gives this month and the year to date a span rather than nothing', () => {
    expect(rangeForWindow(bookWindowFromText('stopped this month') as BookWindow, '2026-09-30')).toMatchObject({
      from: '2026-09-01',
      to: '2026-09-30',
    });
    expect(rangeForWindow(bookWindowFromText('declining year to date') as BookWindow, '2026-09-30')).toMatchObject({
      from: '2026-01-01',
      to: '2026-09-30',
    });
  });

  it('sets the same days a year earlier beside them', () => {
    expect(yearEarlier({ from: '2025-04-01', to: '2025-06-30', said: '' })).toMatchObject({ from: '2024-04-01', to: '2024-06-30' });
  });
});

// two of the fixture's accounts, one falling in the quarter and one growing, and the third quiet in both
class TwoQuarters extends MockDataProvider {
  override async getSalesBetween(from: string): Promise<WindowSalesRow[]> {
    const thisYear = from >= '2025-01-01';
    return [
      { custId: 1, name: 'Williams Collective', sales: thisYear ? 40_000 : 100_000, orders: 4, lastDay: '2025-06-20' },
      { custId: 165, name: 'Hollis Partners', sales: thisYear ? 90_000 : 60_000, orders: 6, lastDay: '2025-06-25' },
    ];
  }
  override async getQuietBetween(from: string): Promise<QuietRow[]> {
    return from >= '2025-04-01'
      ? [{ custId: 184, name: 'Singleton Company', onRecord: 8_000, inSpan: 0, before: 8_000, lastDay: '2025-03-10' }]
      : [];
  }
}

class ReadsTheBook extends FakeLlmProvider {
  constructor(private readonly view: 'declines' | 'stopped') {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return { ...c, intent: 'portfolio', portfolioView: this.view, requiresClarification: false, missingRequiredFields: [] };
  }
}

function ask(view: 'declines' | 'stopped', text: string) {
  const data = new TwoQuarters();
  const llm = new ReadsTheBook(view);
  const p = pipeline({ llm, data });
  return p.run(randomUUID(), scopeFromToken('dana'), text, 'c1');
}

describe('the falling list for a quarter', () => {
  it('sets the quarter against the same quarter a year before and lists only the accounts that fell', async () => {
    const r = await ask('declines', 'Which accounts had the biggest sales drop last quarter compared with the same quarter last year?');
    const w = r.answer?.written ?? '';
    expect(w).toContain(
      '## accounts falling the most in the last full quarter, 1 April 2025 to 30 June 2025, against the same days a year before',
    );
    expect(w).toContain(
      'Williams Collective (209245-03) - Sales in the quarter $40,000, Sales in the same quarter a year before $100,000, Change -$60,000, Change in percent -60.0%',
    );
    expect(w).not.toContain('Hollis Partners');
    expect(w).not.toContain('last 12 months');
    expect(r.outcome).toBe('answered');
  });

  // a span that isn't a quarter once read "Sales in the same those days a year before"
  it('labels a count of days against the same days a year before', async () => {
    const r = await ask('declines', 'Which accounts had the biggest sales drop in the last 90 days?');
    const w = r.answer?.written ?? '';
    expect(w).toContain(
      'Williams Collective (209245-03) - Sales in those days $40,000, Sales in the same days a year before $100,000, Change -$60,000',
    );
    expect(w).not.toContain('same those days');
  });
});

describe('no orders in a count of days', () => {
  it('lists the accounts with nothing net in those days that bought in the year before them', async () => {
    const r = await ask('stopped', "Which accounts haven't ordered in the last 90 days?");
    const w = r.answer?.written ?? '';
    expect(w).toContain('## accounts with no sales in the last 90 days, 2 April 2025 to 30 June 2025');
    expect(w).toContain('Singleton Company');
    expect(w).toContain('Sales the 12 months before $8,000');
  });

  // the model reads this as the falling list, where only an account down to nothing answers it
  it.each([
    'Which accounts in my book have not ordered this month?',
    'Which customers did not order this month?',
    "Which of my accounts hasn't placed an order this month?",
  ])('lists the accounts with no sales for "%s", whatever view the model picked', async (text) => {
    const r = await ask('declines', text);
    const w = r.answer?.written ?? '';
    expect(w).toContain('## accounts with no sales in the month to date');
    expect(w).toContain('Singleton Company');
    expect(w).not.toContain('falling');
  });
});
