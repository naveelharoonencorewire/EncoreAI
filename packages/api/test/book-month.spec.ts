import { describe, it, expect } from 'vitest';
import { asksBookMonth, asksBookTrend } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// "how's my book doing this month" asks about a month, so the year alone would answer a different question than the one asked

const scope = scopeFromToken('dana');
const money = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`;

describe('how the whole book did this month', () => {
  it('reads how is, how’s and hows as asking how the book is doing', () => {
    expect(asksBookTrend("How's my book doing this month?")).toBe(true);
    expect(asksBookTrend('How’s my book doing?')).toBe(true);
    expect(asksBookTrend('Hows my territory looking this month')).toBe(true);
    expect(asksBookTrend("How's Williams Collective doing this month?")).toBe(false);
  });

  it('reads a month in the words, and not a month of a year', () => {
    expect(asksBookMonth("How's my book doing this month?")).toBe(true);
    expect(asksBookMonth('How did my book do last month?')).toBe(true);
    expect(asksBookMonth("How's my book doing?")).toBe(false);
    expect(asksBookMonth('How is my book doing over the last 12 months?')).toBe(false);
  });

  it('leads with the last complete month against the month before and the same month last year, the year beneath', async () => {
    const book = await new MockDataProvider().getBookTrend(scope.custIds);
    const r = await pipeline().run('m1', scope, "How's my book doing this month?", 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetPortfolio');
    const w = r.answer?.written ?? '';
    expect(w).toContain('## Your whole book in June 2025, the last complete month in your data');
    expect(w).toContain(`Sales in June 2025: ${money(book.month?.now.sales ?? 0)}`);
    expect(w).toContain(`Orders in June 2025: ${book.month?.now.orders}`);
    expect(w).toContain(`Sales in May 2025: ${money(book.month?.before.sales ?? 0)}`);
    expect(w).toContain(`Sales in June 2024: ${money(book.month?.lastYear.sales ?? 0)}`);
    expect(w.indexOf('## Your whole book in June 2025')).toBeLessThan(w.indexOf('## Your whole book, the last 12 months'));
    expect(r.answer?.spoken ?? '').toContain('In June 2025, the last complete month,');
  });

  it('leaves the year alone when no month is asked', async () => {
    const r = await pipeline().run('m2', scope, "How's my book doing?", 'c2');
    const w = r.answer?.written ?? '';
    expect(w).toContain('## Your whole book, the last 12 months against the 12 months before');
    expect(w).not.toContain('the last complete month');
  });

  it('passes validation with the month figures in it', async () => {
    const answers = new AnswerGenerationService(new FakeLlmProvider());
    const trend = await new MockDataProvider().getBookTrend([1, 2]);
    const { answer, facts } = answers.bookTrend(trend, true);
    expect(answer.written).toContain('Orders in June 2025');
    expect(new ValidationService().validateFacts(answer, facts, 'June 2025', null).violations).toEqual([]);
  });
});
