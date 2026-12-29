import { describe, it, expect } from 'vitest';
import { asksBookTrend } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

const ASKED =
  'Is my business growing or shrinking the year over year/last 12 months compared to the previous 12 months? Again in total, by product group, down to sku.';

describe('how the whole book is moving', () => {
  it('reads the book asked about as a whole, and not one account', () => {
    expect(asksBookTrend(ASKED)).toBe(true);
    expect(asksBookTrend('How is my business doing?')).toBe(true);
    expect(asksBookTrend('Is Williams Collective growing?')).toBe(false);
  });

  it('answers in total, by product group and by item, from the whole book rather than asking which customer', async () => {
    const r = await pipeline().run('t1', scopeFromToken('dana'), ASKED, 'c1');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetPortfolio');
    const w = r.answer?.written ?? '';
    expect(w).toContain('## Your whole book, the last 12 months against the 12 months before');
    expect(w).toContain('Your book is down on the year.');
    expect(w).toContain('## The product groups that moved it most');
    expect(w).toContain('- Plumbing Supplies - Change on last year');
    expect(w).toContain('## The items that moved it most');
    expect(w).toContain('- 4325394 (Plumbing Supplies) - Change on last year');
    expect(w).toContain('Sales the 12 months before, 2 July 2023 to 30 June 2024:');
  });

  it('passes validation, every figure in it served by the read', async () => {
    const answers = new AnswerGenerationService(new FakeLlmProvider());
    const trend = await new MockDataProvider().getBookTrend([1, 2]);
    const { answer, facts } = answers.bookTrend(trend);
    expect(new ValidationService().validateFacts(answer, facts, 'June 2025', null).ok).toBe(true);
  });
});
