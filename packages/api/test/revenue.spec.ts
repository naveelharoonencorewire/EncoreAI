import { describe, it, expect } from 'vitest';
import type { CustomerRef, PermissionScope } from '@nudge/shared';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

const williams: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

// a rep with account access but only the Revenue feed, no Operations and no Pricing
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

describe('revenue summary provider', () => {
  it('returns the full ungated snapshot, agreeing with the whisper seeds', async () => {
    const facts = await new MockDataProvider().getRevenueSummary(1);
    const byKey = Object.fromEntries(facts.map((f) => [f.key, f.display]));
    expect(byKey.annual_sales).toBe('$323,081');
    expect(byKey.gross_margin_pct).toBe('11.5%'); // 0-1 fraction shown as a percentage
    expect(byKey.total_orders).toBe('486');
    expect(byKey.sales_from_stock).toBe('85.0%');
    expect(facts.length).toBeGreaterThan(20);
  });

  it('is empty for an account with no revenue row', async () => {
    expect(await new MockDataProvider().getRevenueSummary(999)).toEqual([]);
  });
});

describe('a focus narrows the summary to the facts a question needs', () => {
  it('headline returns the revenue snapshot, not orders or margin', async () => {
    const s = await router().runRevenue({ customer: williams, focus: 'headline', scope: scopeFromToken('dana') });
    const keys = s.facts.map((f) => f.key);
    expect(keys).toContain('annual_sales');
    expect(keys).not.toContain('total_orders');
    expect(keys).not.toContain('gross_margin_pct');
  });

  it('orders returns the order breakdown, including loss-making orders', async () => {
    const s = await router().runRevenue({ customer: williams, focus: 'orders', scope: scopeFromToken('dana') });
    const keys = s.facts.map((f) => f.key);
    expect(keys).toContain('total_orders');
    expect(keys).toContain('negative_margin_orders');
    expect(keys).not.toContain('annual_sales');
  });
});

describe('each focus is gated on the feed that governs it', () => {
  it('orders need the Operations feed (a Revenue-only rep gets nothing)', async () => {
    const s = await router().runRevenue({ customer: williams, focus: 'orders', scope: revenueOnly });
    expect(s.facts).toHaveLength(0);
    expect(JSON.stringify(s).includes('486')).toBe(false);
  });

  it('margin needs the Pricing feed (Priya has Revenue + Operations, not Pricing)', async () => {
    const s = await router().runRevenue({ customer: williams, focus: 'margin', scope: scopeFromToken('priya') });
    expect(s.facts).toHaveLength(0);
    expect(JSON.stringify(s).includes('11.5%')).toBe(false);
  });

  it('a full-feed rep sees the margin', async () => {
    const s = await router().runRevenue({ customer: williams, focus: 'margin', scope: scopeFromToken('dana') });
    expect(s.facts.map((f) => f.key)).toContain('gross_margin_pct');
    expect(JSON.stringify(s).includes('11.5%')).toBe(true);
  });

  it('a Revenue-only rep still gets the headline snapshot', async () => {
    const s = await router().runRevenue({ customer: williams, focus: 'headline', scope: revenueOnly });
    expect(s.facts.map((f) => f.key)).toContain('annual_sales');
  });
});

describe('revenue answer is grounded and validated', () => {
  it('quotes the figures verbatim and passes validation', async () => {
    const s = await router().runRevenue({ customer: williams, focus: 'headline', scope: scopeFromToken('dana') });
    const answer = answers.revenue(s);
    expect(answer.written.includes('$323,081')).toBe(true);
    expect(validator.validateRevenue(answer, s).ok).toBe(true);
  });

  it('gives a clean no-data answer when the feed is off, with no numbers', async () => {
    const s = await router().runRevenue({ customer: williams, focus: 'orders', scope: revenueOnly });
    const answer = answers.revenue(s);
    expect(answer.written).toBe("I don't have revenue figures for Williams Collective.");
    expect(validator.validateRevenue(answer, s).ok).toBe(true);
  });

  it('rejects a figure that does not trace to the summary', async () => {
    const s = await router().runRevenue({ customer: williams, focus: 'headline', scope: scopeFromToken('dana') });
    const good = answers.revenue(s);
    const tampered = { ...good, written: `${good.written}\n- Invented: $999,999` };
    const v = validator.validateRevenue(tampered, s);
    expect(v.ok).toBe(false);
    expect(v.violations.some((x) => x.includes('999'))).toBe(true);
  });
});
