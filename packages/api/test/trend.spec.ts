import { describe, it, expect } from 'vitest';
import type { CustomerRef, PermissionScope } from '@nudge/shared';
import { buildTrendFacts } from '../src/data/trend-facts';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

const williams: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

// a rep with account access but only the Revenue feed, no Trending
const revenueOnly: PermissionScope = {
  tenantId: '1001',
  userId: 'u-rev-only',
  displayName: 'Revenue feed only',
  roles: ['rep'],
  custIds: [1, 165],
  allowedCategories: ['Revenue'],
};

const answers = new AnswerGenerationService(new FakeLlmProvider());
const validator = new ValidationService();

describe('trend provider', () => {
  it('returns year-over-year and month-over-month sales, agreeing with the revenue seeds', async () => {
    const facts = await new MockDataProvider().getTrend(1);
    const byKey = Object.fromEntries(facts.map((f) => [f.key, f.display]));
    expect(byKey.sales_this_year).toBe('$323,081');
    expect(byKey.yoy_sales_change).toBe('-$28,859'); // a signed dollar delta
    expect(facts).toHaveLength(8);
  });

  it('is empty for an account with no trend row', async () => {
    expect(await new MockDataProvider().getTrend(999)).toEqual([]);
  });
});

// many accounts have no earlier year and most have no earlier month, so this is the common shape, far from an edge
describe('a period with nothing behind it is not quoted as a comparison', () => {
  const newAccount = {
    lastYearSales: 50_000,
    previousYearSales: 0,
    yoySalesChange: 50_000,
    lastMonthSales: 4_000,
    previousMonthSales: 0,
    momSalesChange: 4_000,
  };

  it('says nothing is on record rather than quoting a rise equal to the whole period', () => {
    const byKey = Object.fromEntries(buildTrendFacts(newAccount).map((f) => [f.key, f.display]));
    expect(byKey.sales_this_year).toBe('$50,000');
    expect(byKey.no_previous_year).toBe('nothing on record');
    expect(byKey.no_previous_month).toBe('nothing on record');
    expect(byKey.yoy_sales_change).toBeUndefined();
    expect(byKey.mom_sales_change).toBeUndefined();
    expect(byKey.sales_previous_year).toBeUndefined();
  });

  it('does not let the current period reappear as the change', () => {
    const shown = buildTrendFacts(newAccount).map((f) => f.display);
    expect(shown.filter((d) => d === '$50,000')).toHaveLength(1);
  });

  it('keeps both figures when the earlier period really has sales', () => {
    const facts = buildTrendFacts({ ...newAccount, previousYearSales: 40_000, yoySalesChange: 10_000 });
    const byKey = Object.fromEntries(facts.map((f) => [f.key, f.display]));
    expect(byKey.sales_previous_year).toBe('$40,000');
    expect(byKey.yoy_sales_change).toBe('$10,000');
    expect(byKey.no_previous_year).toBeUndefined();
  });

  it('a zero current period is still said, since no sales at all is an answer', () => {
    const facts = buildTrendFacts({ ...newAccount, lastYearSales: 0, yoySalesChange: 0 });
    const byKey = Object.fromEntries(facts.map((f) => [f.key, f.display]));
    expect(byKey.sales_this_year).toBe('$0');
    expect(byKey.no_previous_year).toBe('nothing on record');
  });

  it('reads as no comparison rather than as growth, and stays grounded', () => {
    const group = {
      customer: williams,
      source: 'NudgeTrend',
      facts: buildTrendFacts(newAccount),
      asOf: 'February 2026',
      partial: false,
    };
    const answer = answers.trend(group);
    expect(answer.spoken.includes('nothing on record')).toBe(true);
    expect(answer.written.includes('Previous year: nothing on record')).toBe(true);
    expect(validator.validateMetrics(answer, group).ok).toBe(true);
  });
});

describe('trend is gated on the Trending feed', () => {
  it('serves the figures to a rep with the Trending feed', async () => {
    const g = await router().runTrend({ customer: williams, scope: scopeFromToken('priya') });
    expect(g.facts.length).toBe(8);
    expect(g.source).toBe('NudgeTrend');
  });

  it('hides every figure from a rep without it', async () => {
    const g = await router().runTrend({ customer: williams, scope: revenueOnly });
    expect(g.facts).toHaveLength(0);
    expect(JSON.stringify(g).includes('323,081')).toBe(false);
  });
});

describe('trend answer is grounded and validated', () => {
  it('quotes the figures verbatim and passes validation', async () => {
    const g = await router().runTrend({ customer: williams, scope: scopeFromToken('dana') });
    const answer = answers.trend(g);
    expect(answer.written.includes('-$28,859')).toBe(true);
    expect(validator.validateMetrics(answer, g).ok).toBe(true);
  });

  it('rejects a figure that does not trace to the trend data', async () => {
    const g = await router().runTrend({ customer: williams, scope: scopeFromToken('dana') });
    const good = answers.trend(g);
    const tampered = { ...good, written: `${good.written}\n- Invented: $999,999` };
    expect(validator.validateMetrics(tampered, g).ok).toBe(false);
  });
});
