import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { levelAndFall } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { analyseBook } from '../src/data/book-analysis';
import type { PortfolioRow } from '../src/data/data-provider';
import { analysisRows } from '../src/pipeline/book-analysis-turn';
import { pipeline } from './support/pipeline';

const SHARE =
  "Which 20 customers generated the highest sales? Show each customer's sales amount, share of entity sales, prior-period sales, and percentage change.";
const UP =
  'Which customers contributed the most to the increase in total sales? Show current sales, prior-period sales, dollar growth, and contribution to entity growth.';
const DOWN =
  'Which customers contributed the most to the decrease in total sales? Show the sales reduction, percentage decline, and product groups contributing to that decline.';
const TOPS = 'How concentrated are sales among the top 5, 10, and 20 customers? Show their combined sales and percentage of entity sales.';
const LEVEL =
  'Which customers had sales above $100,000 but declined by more than 20%? Show current sales, prior-period sales, and dollar decline.';
const BOTH =
  'Which accounts should receive a sales performance review based on the largest absolute sales changes? Show the top increases and decreases with supporting amounts.';

function row(custId: number, currentSales: number, previousSales: number): PortfolioRow {
  return {
    name: `Account ${custId}`,
    custId,
    rank: currentSales,
    currentSales,
    previousSales,
    change: null,
    opportunity: null,
    accounts: null,
  };
}

// a book that rose by 100 overall: rises of 100 and 20, a fall of 60, and a new account of 40
const BOOK = [row(1, 400, 300), row(2, 120, 100), row(3, 140, 200), row(4, 40, 0)];

const share = (facts: { key: string; value: number | null }[] | undefined, key: string): number | null =>
  facts?.find((f) => f.key === key)?.value ?? null;

describe('analysis a whole-book view mostly holds', () => {
  it('gives each account its share of the book from the one read', () => {
    const read = analyseBook(BOOK, { kind: 'share_of_book' });
    const part = read.parts[0];
    expect(part.view).toBe('largest');
    expect(part.rows.map((r) => r.custId)).toEqual([1, 3, 2, 4]);
    expect(share(part.extra.get(1), 'share_of_book')).toBe(57.1);
    expect(read.bookFacts.find((f) => f.key === 'book_sales')?.value).toBe(700);
  });

  it('shares a rise out over the book change when the book rose, and a fall over all the falls when it did not', () => {
    const up = analyseBook(BOOK, { kind: 'contribution_up' });
    expect(up.parts[0].rows.map((r) => r.custId)).toEqual([1, 2]);
    expect(share(up.parts[0].extra.get(1), 'share_of_rise')).toBe(100);
    expect(share(up.parts[0].extra.get(2), 'share_of_rise')).toBe(20);
    const down = analyseBook(BOOK, { kind: 'contribution_down' });
    expect(down.parts[0].rows.map((r) => r.custId)).toEqual([3]);
    expect(share(down.parts[0].extra.get(3), 'share_of_fall')).toBe(100);
    expect(down.parts[0].extra.get(3)?.[0].label).toBe('Share of all the falls');
    expect(down.bookFacts.some((f) => f.key === 'book_falls')).toBe(true);
  });

  it('counts the top accounts together for concentration', () => {
    const read = analyseBook(BOOK, { kind: 'concentration', tops: [1, 2] });
    expect(read.bookFacts.find((f) => f.key === 'top_2_sales')?.value).toBe(540);
    expect(read.bookFacts.find((f) => f.key === 'top_2_share')?.value).toBe(77.1);
  });

  it('keeps only accounts over the level the year before that fell by more than the percentage', () => {
    const read = analyseBook(BOOK, { kind: 'level_fall', level: { level: 150, fall: 0.2 } });
    expect(read.parts[0].rows.map((r) => r.custId)).toEqual([3]);
    expect(read.parts[0].amounts).toBe('over $150 the year before and down by more than 20%');
  });

  it('sets the level on the last 12 months when the rep names this year', () => {
    expect(analyseBook(BOOK, { kind: 'level_fall', level: { level: 150, fall: 0.2, on: 'current' } }).parts[0].rows).toEqual([]);
    const read = analyseBook(BOOK, { kind: 'level_fall', level: { level: 100, fall: 0.2, on: 'current' } });
    expect(read.parts[0].rows.map((r) => r.custId)).toEqual([3]);
    expect(read.parts[0].amounts).toBe('over $100 in the last 12 months and down by more than 20%');
  });

  it('reads which year the level is on from the sentence it is said in', () => {
    expect(levelAndFall(LEVEL)).toEqual({ level: 100_000, fall: 0.2, on: 'previous', yearNamed: null });
    expect(levelAndFall('Which accounts had sales over $100k this year but are down more than 20%? Show current sales.')?.on).toBe(
      'current',
    );
    expect(levelAndFall('which accounts were over $1.5m in the last 12 months and down by more than 10%')).toMatchObject({
      level: 1_500_000,
      on: 'current',
    });
    expect(levelAndFall('which accounts had sales over $100,000 in 2023 and fell by more than 20%')).toMatchObject({
      on: 'previous',
      yearNamed: '2023',
    });
  });

  it('answers a level on this year, and says a calendar year is not held', async () => {
    const p = pipeline();
    const now = await p.run(
      randomUUID(),
      scopeFromToken('dana'),
      'Which customers had sales above $300,000 this year but declined by more than 10%?',
      randomUUID(),
    );
    expect(now.answer?.written).toContain('## accounts with sales over $300,000 in the last 12 months and down by more than 10%');
    expect(now.answer?.written).toContain('Singleton Company');
    expect(now.spans.find((s) => s.stage === 'validate')?.status).toBe('ok');
    const named = await p.run(
      randomUUID(),
      scopeFromToken('dana'),
      'Which customers had sales above $300,000 in 2023 but declined by more than 10%?',
      randomUUID(),
    );
    expect(named.answer?.written).toContain('## accounts with sales over $300,000 the year before and down by more than 10%');
    expect(named.answer?.written).toContain(
      'I hold the last 12 months and the year before, and no calendar year on its own, so the level is set on the year before.',
    );
    expect(named.spans.find((s) => s.stage === 'validate')?.status).toBe('ok');
  });

  it('reads a count named without a ranking word', () => {
    expect(analysisRows(SHARE)).toBe(20);
    expect(analysisRows('show me the top 5 customers by share of total sales')).toBe(5);
    expect(analysisRows(UP)).toBeNull();
  });

  it('answers each from the book with every figure traced, where each was refused before', async () => {
    const p = pipeline();
    const asked = async (q: string) => {
      const r = await p.run(randomUUID(), scopeFromToken('dana'), q, randomUUID());
      expect(r.tool, q).toBe('GetPortfolio');
      expect(r.intent, q).toBe('portfolio');
      expect(r.spans.find((s) => s.stage === 'validate')?.status, q).toBe('ok');
      expect(r.answer?.written, q).not.toContain("I can't work out");
      return r;
    };
    const top = await asked(SHARE);
    expect(top.outcome).toBe('answered');
    expect(top.answer?.written).toContain("## your largest accounts by sales, with each one's share of your book");
    expect(top.answer?.written).toContain("Share of your book's sales 47.9%");
    expect(top.answer?.written).toContain('Across your book, sales in the last 12 months were $1,278,301');
    const up = await asked(UP);
    expect(up.answer?.written).toContain('Share of all the rises 100.0%');
    expect(up.answer?.written).toContain("Your book fell overall, so each account's part is of all the rises added together, $23,440.");
    const down = await asked(DOWN);
    expect(down.answer?.written).toContain("Share of your book's fall 91.5%");
    expect(down.answer?.written).toContain("I can't yet work out which product groups are behind each account's fall.");
    const tops = await asked(TOPS);
    expect(tops.answer?.written).toContain('Only 3 of your accounts have sales, so your top 5, 10 and 20 are each the whole book.');
    const level = await asked(LEVEL);
    expect(level.outcome).toBe('not_found');
    expect(level.answer?.written).toContain('None of your 3 accounts had sales over $100,000 the year before and down by more than 20%.');
    const both = await asked(BOTH);
    expect(both.answer?.written).toContain('## accounts growing the most year on year');
    expect(both.answer?.written).toContain('## accounts falling the most year on year');
  });

  it('says a smaller top as its own share and a larger one as the whole book', async () => {
    const r = await pipeline().run(
      randomUUID(),
      scopeFromToken('dana'),
      'How concentrated are sales among my top 1, 2 and 5 customers?',
      randomUUID(),
    );
    expect(r.answer?.written).toContain('Your top 1 account sold $612,340, 47.9% of your book.');
    expect(r.answer?.written).toContain('Your top 2 accounts sold $955,220, 74.7% of your book.');
    expect(r.answer?.written).toContain('so your top 5 is the whole book.');
    expect(r.spans.find((s) => s.stage === 'validate')?.status).toBe('ok');
  });

  it("answers one account's share of the book with that account alone", async () => {
    const r = await pipeline().run(
      randomUUID(),
      scopeFromToken('dana'),
      'What share of my book does Hollis Partners make up?',
      randomUUID(),
    );
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBe('Hollis Partners');
    expect(r.answer?.written).toContain('Hollis Partners makes up 47.9% of your book, $612,340 of $1,278,301 in the last 12 months.');
    expect(r.spans.find((s) => s.stage === 'validate')?.status).toBe('ok');
  });
});
