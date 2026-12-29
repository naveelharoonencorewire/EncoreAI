import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { amountBounds, asksSalesBetween, withinBounds } from '@nudge/shared';
import { PipelineService } from '../src/pipeline/pipeline.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// two days written on a whole-book question are the days the list is read for, or the swap is said before anything else

const ask = (p: PipelineService, text: string, session = randomUUID()): ReturnType<PipelineService['run']> =>
  p.run(session, scopeFromToken('dana'), text, 'corr');

describe('reading an amount range', () => {
  it('reads both ends and whether each counts', () => {
    const b = amountBounds('total sales were greater than $0 but less than $1');
    expect(b).toMatchObject({ min: 0, minIncluded: false, max: 1, maxIncluded: false, said: 'over $0 and under $1' });
    expect(withinBounds(0.5, b!)).toBe(true);
    expect(withinBounds(0, b!)).toBe(false);
    expect(withinBounds(1, b!)).toBe(false);
    expect(amountBounds('between $10k and $5,000')).toMatchObject({ min: 5000, max: 10000, said: 'between $5,000 and $10,000' });
    expect(amountBounds('sales of at least $1 million')).toMatchObject({ min: 1_000_000, minIncluded: true, max: null });
  });

  it('never reads a day or a year as an amount', () => {
    expect(amountBounds('from April 1, 2025 through March 31, 2026')).toBeNull();
    expect(asksSalesBetween('Which customer had exactly one order from April 1, 2024 through March 31, 2026?')).toBe(false);
  });

  it('knows a question about sales between two dates as a range across the book', () => {
    expect(
      asksSalesBetween(
        'Find a United Electric Supply customer whose total sales from April 1, 2025 through March 31, 2026 were greater than $0 but less than $1. Give the customer name, ID, and exact sales.',
      ),
    ).toBe(true);
  });
});

describe('a whole-book list read for the days written', () => {
  it('lists the accounts with no sales between the two days, titled with them', async () => {
    const r = await ask(
      pipeline(),
      'Find five customers with exactly zero sales from January 1, 2025 through March 31, 2025. Show customer name and ID.',
    );
    const w = r.answer?.written ?? '';
    expect(w).toContain('accounts with no sales from 1 January 2025 to 31 March 2025');
    expect(w).not.toContain('last 12 months');
  });

  it('lists the accounts with exactly one order between the two days, by that order', async () => {
    const r = await ask(pipeline(), 'Which customers had exactly one order from June 1, 2025 through June 3, 2025?');
    const w = r.answer?.written ?? '';
    expect(w).toContain('exactly one order from 1 June 2025 to 3 June 2025');
    expect(w).not.toContain('last 24 months');
  });

  it('ranks the largest between the two days', async () => {
    const r = await ask(pipeline(), 'Rank my largest customers by sales from June 1, 2025 through June 30, 2025');
    expect(r.answer?.written ?? '').toContain('your largest accounts by sales from 1 June 2025 to 30 June 2025');
  });

  it('says first that a list it cannot cut to the days covers its own period', async () => {
    const r = await ask(pipeline(), 'Which customers returned the most from January 1, 2025 through March 31, 2025?');
    expect(r.answer?.written ?? '').toMatch(/^You asked for 1 January 2025 to 31 March 2025\. This list can't be cut to those days/);
  });

  it('says a range written backwards rather than answering another', async () => {
    const r = await ask(pipeline(), 'Which customers had exactly one order from March 31, 2025 through March 1, 2025?');
    expect(r.outcome).toBe('clarify');
    expect(r.answer?.written ?? '').toContain('That range runs backwards');
  });

  it('says where their data stops when the days run past it', async () => {
    const r = await ask(pipeline(), 'Rank my largest customers by sales from June 1, 2025 through March 31, 2026');
    expect(r.answer?.written ?? '').toContain('Their data runs to 30 June 2025, so the list covers up to then.');
  });
});

describe('sales between two amounts across the book', () => {
  it('keeps only the accounts inside the band, between the days written', async () => {
    const r = await ask(
      pipeline(),
      'Which customers had sales greater than $1 and less than $10 million from June 1, 2025 through June 30, 2025?',
    );
    expect(r.intent).toBe('portfolio');
    const w = r.answer?.written ?? '';
    expect(w).toContain('accounts with sales over $1 and under $10,000,000 from 1 June 2025 to 30 June 2025');
    for (const m of w.matchAll(/Sales from 1 June 2025 to 30 June 2025 \$([\d,]+)/g)) {
      const n = Number(m[1].replace(/,/g, ''));
      expect(n).toBeGreaterThan(1);
      expect(n).toBeLessThan(10_000_000);
    }
  });

  it('says plainly when no account falls in the band', async () => {
    const r = await ask(
      pipeline(),
      'Find a customer whose total sales from June 1, 2025 through June 30, 2025 were greater than $0 but less than $1.',
    );
    expect(r.answer?.written ?? '').toMatch(
      /^None of your \d+ accounts had sales over \$0 and under \$1 from 1 June 2025 to 30 June 2025\./,
    );
  });
});
