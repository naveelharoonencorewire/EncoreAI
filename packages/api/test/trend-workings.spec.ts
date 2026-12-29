import { describe, it, expect } from 'vitest';
import { asksAboutTheYearOnly, asksToWorkOutShownFigures } from '@nudge/shared';
import type { ConversationState, CustomerRef } from '@nudge/shared';
import { buildTrendFacts, yearFactsOnly } from '../src/data/trend-facts';
import { datedTrend } from '../src/tools/sales-tools';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { ClassificationService } from '../src/classification/classification.service';
import { ConversationStateStore } from '../src/conversation/state.store';
import type { LlmProvider } from '../src/llm/llm.provider';

// growth asked in dollars and percent with the working and the dates gets all four, and a change that agrees with the two figures shown
const dyna: CustomerRef = { custId: 137110, name: 'DYNALECTRIC COMPANY', customerType: 'CONTRACTOR' };
const raw = {
  lastYearSales: 15540558.73,
  previousYearSales: 10980819.31,
  yoySalesChange: 4559739.42,
  lastMonthSales: 1230546,
  previousMonthSales: 1673068,
  momSalesChange: 1230546 - 1673068,
};

describe('the trend answer works out the change it states', () => {
  const facts = datedTrend(buildTrendFacts(raw), '2026-03-31');
  const byKey = Object.fromEntries(facts.map((f) => [f.key, f]));

  it('gives the percentage beside the dollars', () => {
    expect(byKey.yoy_sales_change_pct.display).toBe('+41.5%');
    expect(byKey.mom_sales_change_pct.display).toBe('-26.4%');
  });

  it('takes the change from the two figures shown, so subtracting them agrees', () => {
    expect(byKey.sales_this_year.display).toBe('$15,540,559');
    expect(byKey.sales_previous_year.display).toBe('$10,980,819');
    expect(byKey.yoy_sales_change.display).toBe('$4,559,740');
  });

  it('labels each figure with the dates or month it holds', () => {
    expect(byKey.sales_this_year.label).toBe('Sales in the 12 months 1 April 2025 to 31 March 2026');
    expect(byKey.sales_previous_year.label).toBe('Sales in the 12 months before, 1 April 2024 to 31 March 2025');
    expect(byKey.sales_last_month.label).toBe('Sales in March 2026');
    expect(byKey.sales_previous_month.label).toBe('Sales in February 2026');
  });

  it('writes the working on screen and every number in it is grounded', () => {
    const group = { customer: dyna, source: 'NudgeTrend', facts, asOf: 'March 2026', partial: false };
    const answer = new AnswerGenerationService(new FakeLlmProvider()).trend(group);
    expect(answer.written).toContain('$15,540,559 - $10,980,819 = $4,559,740, and $4,559,740 / $10,980,819 = +41.5%');
    expect(answer.spoken).not.toContain(' / ');
    expect(new ValidationService().validateMetrics(answer, group).ok).toBe(true);
  });

  it('says nothing about a percentage where there is no earlier period', () => {
    const fresh = buildTrendFacts({ ...raw, previousYearSales: 0, previousMonthSales: 0 });
    expect(fresh.some((f) => f.key.endsWith('_pct'))).toBe(false);
  });
});

describe('a question about the year is answered with the year', () => {
  it('reads the long question and its follow-up as about the year alone', () => {
    expect(
      asksAboutTheYearOnly(
        'How much did their sales grow in dollars and percentage versus the previous 12 months? Show the calculation and exact date ranges.',
      ),
    ).toBe(true);
    expect(asksAboutTheYearOnly('Using those two annual figures, what is the percentage increase?')).toBe(true);
    expect(asksAboutTheYearOnly('how are they trending year on year and month on month')).toBe(false);
    expect(asksAboutTheYearOnly('how are they trending')).toBe(false);
  });

  it('keeps the year and its working and drops the month pair', () => {
    const kept = yearFactsOnly(datedTrend(buildTrendFacts(raw), '2026-03-31')).map((f) => f.key);
    expect(kept).toEqual(['sales_this_year', 'sales_previous_year', 'yoy_sales_change', 'yoy_sales_change_pct']);
  });
});

describe('a sum on the figures just shown is not asked back', () => {
  it('reads the long follow-up and a short one', () => {
    expect(asksToWorkOutShownFigures('Using those two annual figures, what is the percentage increase? Please show the arithmetic.')).toBe(
      true,
    );
    expect(asksToWorkOutShownFigures('what is that as a percentage')).toBe(true);
  });

  it('leaves a question that brings its own subject alone', () => {
    expect(asksToWorkOutShownFigures('what percentage of their sales is wire')).toBe(false);
    expect(asksToWorkOutShownFigures('show me those figures again')).toBe(false);
  });

  // the model can ask "which two annual figures" with the account and the trend answer both in play
  const askedBack: LlmProvider = {
    classify: async () => ({
      intent: 'clarification_required',
      confidence: 0.4,
      entities: { customerName: null, productName: null, period: null, region: null },
      missingRequiredFields: ['figures'],
      requiresClarification: true,
      clarificationQuestion: 'Which two annual figures would you like me to compare?',
      candidateIntents: [],
      recommendedTool: null,
    }),
  } as unknown as LlmProvider;

  function stateAfter(lastIntent: ConversationState['lastIntent']): ConversationState {
    const s = new ConversationStateStore().getOrCreate('s', {
      tenantId: '1004',
      userId: 'u',
      displayName: 'u',
      roles: ['rep'],
      custIds: [137110],
      allowedCategories: ['Trending'],
    });
    return { ...s, activeCustomer: dyna, lastIntent };
  }

  it('answers it with the trend figures after a trend answer', async () => {
    const turn = await new ClassificationService(askedBack).classify(
      'Using those two annual figures, what is the percentage increase?',
      stateAfter('trend_facts'),
    );
    expect(turn.classification.intent).toBe('trend_facts');
    expect(turn.classification.requiresClarification).toBe(false);
    expect(turn.customerName).toBe('DYNALECTRIC COMPANY');
  });

  it('still asks back after an answer that showed no pair of years', async () => {
    const turn = await new ClassificationService(askedBack).classify(
      'Using those two figures, what is the percentage increase?',
      stateAfter('item_facts'),
    );
    expect(turn.classification.intent).toBe('clarification_required');
  });
});
