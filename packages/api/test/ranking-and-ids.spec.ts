import { describe, it, expect } from 'vitest';
import type { AccountScorecard } from '@nudge/shared';
import { rankingLines } from '../src/answer/scorecard-answer';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// three accounts ranked on a measure must never call 10.7% lower than 8.7%, and whole-book lists carry customer IDs

function card(name: string, growth: number, margin: number, groups: number): AccountScorecard {
  const pct = (v: number): string => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
  return {
    customer: { custId: 1, name, customerType: null },
    facts: [
      { key: 'yoy_sales_change_pct', label: 'Change in sales in percent', value: growth / 100, display: pct(growth) },
      { key: 'gross_margin_pct', label: 'Gross margin in the last 12 months', value: margin / 100, display: `${margin.toFixed(1)}%` },
      { key: 'product_groups_purchased', label: 'Product groups bought', value: groups, display: String(groups) },
    ],
    topGroup: null,
  } as unknown as AccountScorecard;
}

const three = [
  card('POWER SOLUTIONS LLC', 98.1, 8.7, 127),
  card('DYNALECTRIC COMPANY', 41.5, 7.0, 106),
  card('VARCO/MAC ELECTRICAL', -32.5, 10.7, 136),
];

describe('accounts ranked on the measures asked', () => {
  const asked =
    'Compare them on current 12-month sales growth, gross margin, and product-group diversity. Use exact figures, rank them, and recommend which one to prioritize.';

  it('orders each named measure from the figures, highest first', () => {
    const lines = rankingLines(three, asked);
    expect(lines).toContain(
      'Ranked by sales growth: POWER SOLUTIONS LLC +98.1%, then DYNALECTRIC COMPANY +41.5%, then VARCO/MAC ELECTRICAL -32.5%',
    );
    expect(lines).toContain(
      'Ranked by gross margin: VARCO/MAC ELECTRICAL 10.7%, then POWER SOLUTIONS LLC 8.7%, then DYNALECTRIC COMPANY 7.0%',
    );
    expect(lines).toContain(
      'Ranked by product groups bought: VARCO/MAC ELECTRICAL 136, then POWER SOLUTIONS LLC 127, then DYNALECTRIC COMPANY 106',
    );
  });

  it('adds nothing when no ranking was asked for', () => {
    expect(rankingLines(three, 'compare them on sales and margin')).toEqual([]);
  });
});

describe('customer numbers on a whole-book list', () => {
  it('sit beside the name on screen and are never read out', async () => {
    const tools = router();
    const result = await tools.runPortfolio({ view: 'largest', scope: scopeFromToken('dana') });
    const answer = new AnswerGenerationService(new FakeLlmProvider()).portfolio(result);
    expect(answer.written).toContain('Williams Collective (209245-03)');
    expect(answer.spoken).not.toContain('209245-03');
  });
});
