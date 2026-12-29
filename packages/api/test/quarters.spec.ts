import { describe, it, expect } from 'vitest';
import { asksQuarterByQuarter, quarterName } from '@nudge/shared';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

describe('a question about their quarters', () => {
  it('reads the largest quarter and consistency by quarter as the quarters side by side', () => {
    expect(
      asksQuarterByQuarter('What was my largest quarterly sales for Whitten Solutions? How consistent are their purchases by quarter?'),
    ).toBe(true);
    expect(asksQuarterByQuarter("What's their largest quarter?")).toBe(true);
    expect(asksQuarterByQuarter('What were their sales last quarter?')).toBe(false);
  });

  it('names a quarter by its months', () => {
    expect(quarterName('2025-06-30')).toBe('April to June 2025');
    expect(quarterName('2024-12-31')).toBe('October to December 2024');
  });
});

describe('the quarters answered', () => {
  it('lists eight, names the largest and the smallest, and says how far the furthest strays from the average', async () => {
    const scope = scopeFromToken('dana');
    const customer = { custId: scope.custIds[0], name: 'Williams Collective', customerType: null };
    const quarters = await router().runQuarterly({ customer, scope });
    const a = new AnswerGenerationService(new FakeLlmProvider()).quarterly(quarters);
    expect(a.written).toContain('Sales in July to September 2023: $80,000');
    expect(a.written).toContain('Largest quarter, April to June 2025: $120,000');
    expect(a.written).toContain('Smallest quarter, July to September 2024: $70,000');
    expect(a.written).toContain('Average quarter: $93,750');
    // the furthest is the largest, $26,250 above an average of $93,750
    expect(a.written).toContain('The furthest any quarter sits from the average: 28.0%');
    expect(new ValidationService().validateMetrics(a, quarters).ok).toBe(true);
  });
});
