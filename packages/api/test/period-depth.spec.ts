import { router } from './support/pipeline';
import { describe, it, expect } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { randomUUID } from 'node:crypto';
import { periodPhrase, PERIOD_DAYS } from '@nudge/shared';
import type { PermissionScope, RealtimeToolCallRequest, RevenueFocus, ToolName } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { buildRealtimeToolSchemas } from '../src/realtime/realtime.tools';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';

const SCOPE: PermissionScope = {
  tenantId: '1002',
  userId: 'u-test',
  displayName: 'Test',
  roles: ['rep'],
  custIds: [1, 165, 184],
  allowedCategories: ['Revenue', 'Operations', 'Pricing', 'Trending', 'Monthly', 'Briefing', 'Inventory'],
};

const CUSTOMER = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

const answers = (): AnswerGenerationService => new AnswerGenerationService(new FakeLlmProvider());

const displayOf = (facts: { key: string; display: string }[], key: string): string | undefined => facts.find((f) => f.key === key)?.display;

// the failure this file exists for: a rep asks about a month, the rollup only holds a year, and the year is served without saying so
describe('a revenue question that names a period', () => {
  it('does not answer a month with the annual order count', async () => {
    const year = await router().runRevenue({ customer: CUSTOMER, focus: 'orders', scope: SCOPE });
    const month = await router().runRevenue({ customer: CUSTOMER, focus: 'orders', scope: SCOPE, window: 'last_month' });
    expect(displayOf(year.facts, 'total_orders')).toBeTruthy();
    expect(displayOf(month.facts, 'total_orders')).toBeUndefined();
    expect(displayOf(month.facts, 'period_orders')).toBeTruthy();
  });

  it('counts fewer orders in a month than in six', async () => {
    const month = await router().runRevenue({ customer: CUSTOMER, focus: 'orders', scope: SCOPE, window: 'last_month' });
    const half = await router().runRevenue({ customer: CUSTOMER, focus: 'orders', scope: SCOPE, window: 'last_6_months' });
    const n = (r: typeof month): number => r.facts.find((f) => f.key === 'period_orders')?.value ?? 0;
    expect(n(month)).toBeLessThan(n(half));
  });

  it('carries the window on the summary so the answer can say which span it is', async () => {
    const month = await router().runRevenue({ customer: CUSTOMER, focus: 'orders', scope: SCOPE, window: 'last_month' });
    expect(month.window).toBe('last_month');
    const year = await router().runRevenue({ customer: CUSTOMER, focus: 'orders', scope: SCOPE });
    expect(year.window).toBeNull();
  });

  // their thresholds define the bands, so rebuilding them from the ledger would be inventing a rule that is theirs
  it('names the figures it could not cut to the window rather than dropping them in silence', async () => {
    const month = await router().runRevenue({ customer: CUSTOMER, focus: 'orders', scope: SCOPE, window: 'last_month' });
    expect(month.annualOnly ?? []).not.toEqual([]);
    const written = answers().revenue(month).written;
    expect(written).toContain('only exist over the year');
  });

  it('claims nothing extra when the window returned no figures at all', async () => {
    const nobody = { custId: 9999, name: 'Nobody', customerType: 'Industrial' };
    const none = await router().runRevenue({ customer: nobody, focus: 'orders', scope: SCOPE, window: 'last_month' });
    expect(none.facts).toEqual([]);
    expect(none.annualOnly).toEqual([]);
  });

  it('keeps the margin behind the Pricing feed inside a window, as it is outside one', async () => {
    const blocked = { ...SCOPE, allowedCategories: ['Revenue', 'Operations'] } as PermissionScope;
    const month = await router().runRevenue({ customer: CUSTOMER, focus: 'margin', scope: blocked, window: 'last_month' });
    expect(month.facts.map((f) => f.key)).not.toContain('period_gross_margin_pct');
  });

  it('gives each focus its own slice of the window rather than every figure', async () => {
    const seen: Record<string, string[]> = {};
    for (const focus of ['orders', 'margin'] as RevenueFocus[]) {
      const r = await router().runRevenue({ customer: CUSTOMER, focus, scope: SCOPE, window: 'last_month' });
      seen[focus] = r.facts.map((f) => f.key);
    }
    expect(seen.orders).toContain('period_orders');
    expect(seen.margin).not.toContain('period_orders');
    expect(seen.margin).toContain('period_gross_margin_pct');
  });
});

describe('a product group question that names a period', () => {
  it('reads a different figure for a quarter than for the year', async () => {
    const year = await router().runGroupPerformance({ customer: CUSTOMER, scope: SCOPE, view: 'size' });
    const quarter = await router().runGroupPerformance({ customer: CUSTOMER, scope: SCOPE, view: 'size', window: 'last_quarter' });
    expect(quarter.window).toBe('last_quarter');
    expect(JSON.stringify(quarter.groups)).not.toEqual(JSON.stringify(year.groups));
  });

  it('says the span in the heading, so a quarter is never read as a year', async () => {
    const quarter = await router().runGroupPerformance({ customer: CUSTOMER, scope: SCOPE, view: 'size', window: 'last_quarter' });
    const written = answers().groupPerformance(quarter).written;
    expect(written).toContain('over the last quarter');
  });
});

describe('a pricing split question that names a period', () => {
  it('reads a different total for a month than for the year', async () => {
    const year = await router().runPriceMethod({ customer: CUSTOMER, scope: SCOPE });
    const month = await router().runPriceMethod({ customer: CUSTOMER, scope: SCOPE, window: 'last_month' });
    expect(month.window).toBe('last_month');
    expect(displayOf(month.facts, 'price_total_sales')).not.toEqual(displayOf(year.facts, 'price_total_sales'));
  });
});

describe('the span is stated once rather than on every figure', () => {
  it('reads as a year when nothing narrower was asked for', () => {
    expect(periodPhrase(null)).toBe('over the last year');
    expect(periodPhrase(undefined)).toBe('over the last year');
  });

  it('reads as the window when one was', () => {
    expect(periodPhrase('last_month')).toBe('over the last month');
    expect(periodPhrase('last_quarter')).toBe('over the last quarter');
    expect(periodPhrase('last_6_months')).toBe('over the last six months');
  });

  // the written form is read by a rep and the spoken form is heard, and neither may leave the span implied
  it('appears in both renderings of a revenue answer', async () => {
    const month = await router().runRevenue({ customer: CUSTOMER, focus: 'orders', scope: SCOPE, window: 'last_month' });
    const a = answers().revenue(month);
    expect(a.written).toContain('over the last month');
    expect(a.spoken).toContain('over the last month');
  });

  it('says the year out loud too, since a bare figure is what caused this', async () => {
    const year = await router().runRevenue({ customer: CUSTOMER, focus: 'orders', scope: SCOPE });
    const a = answers().revenue(year);
    expect(a.written).toContain('over the last year');
    expect(a.spoken).toContain('over the last year');
  });

  it('hangs no period off the individual labels, which is unreadable at sixteen figures', async () => {
    const month = await router().runRevenue({ customer: CUSTOMER, focus: 'orders', scope: SCOPE, window: 'last_month' });
    expect(month.facts.map((f) => f.label)).not.toContain('Orders in the last month');
  });
});

describe('the window never widens what a cache serves', () => {
  it('keeps a windowed answer out of the annual answer entry', async () => {
    const r = router();
    const year = await r.runRevenue({ customer: CUSTOMER, focus: 'orders', scope: SCOPE });
    const month = await r.runRevenue({ customer: CUSTOMER, focus: 'orders', scope: SCOPE, window: 'last_month' });
    const again = await r.runRevenue({ customer: CUSTOMER, focus: 'orders', scope: SCOPE });
    expect(again.facts).toEqual(year.facts);
    expect(month.facts).not.toEqual(year.facts);
  });

  it('keeps two windows apart from each other', async () => {
    const r = router();
    const month = await r.runPriceMethod({ customer: CUSTOMER, scope: SCOPE, window: 'last_month' });
    const quarter = await r.runPriceMethod({ customer: CUSTOMER, scope: SCOPE, window: 'last_quarter' });
    expect(displayOf(month.facts, 'price_total_sales')).not.toEqual(displayOf(quarter.facts, 'price_total_sales'));
  });
});

describe('the spoken door, which can break while the typed one works', () => {
  const voice = (): RealtimeService =>
    new RealtimeService(
      new EntityResolutionService(new MockDataProvider(), new CacheService()),
      router(),
      answers(),
      new ValidationService(),
    );

  const spoken = async (name: RealtimeToolCallRequest['name'], args: RealtimeToolCallRequest['arguments']) => {
    const { result } = await voice().executeToolCall(
      scopeFromToken('dana'),
      { sessionId: 's', callId: 'c1', name, arguments: args },
      randomUUID(),
    );
    return result;
  };

  it('offers the period on every tool whose source is a year', () => {
    const offers = new Map(buildRealtimeToolSchemas().map((s) => [s.name, Object.keys(s.parameters.properties)]));
    const annualSources: ToolName[] = ['GetRevenueSummary', 'GetProductGroupPerformance', 'GetPriceMethodMix', 'GetCustomerReturns'];
    for (const tool of annualSources) {
      expect(offers.get(tool)).toContain('period');
    }
  });

  it('takes a period on a revenue question rather than ignoring it', async () => {
    const all = await spoken('GetRevenueSummary', { customerName: 'Williams Collective', focus: 'orders' });
    const month = await spoken('GetRevenueSummary', { customerName: 'Williams Collective', focus: 'orders', period: 'last_month' });
    expect(JSON.stringify(month.figures)).not.toEqual(JSON.stringify(all.figures));
    expect(month.spoken).toContain('over the last month');
    expect(all.spoken).toContain('over the last year');
  });

  it('takes a period on a product group question', async () => {
    const month = await spoken('GetProductGroupPerformance', { customerName: 'Williams Collective', view: 'size', period: 'last_month' });
    expect(month.spoken).toContain('over the last month');
  });

  it('takes a period on a pricing split question', async () => {
    const all = await spoken('GetPriceMethodMix', { customerName: 'Williams Collective' });
    const month = await spoken('GetPriceMethodMix', { customerName: 'Williams Collective', period: 'last_month' });
    expect(JSON.stringify(month.figures)).not.toEqual(JSON.stringify(all.figures));
    expect(month.spoken).toContain('over the last month');
  });

  // an argument the browser drops is easy to miss, so a missing one has to stay the annual answer
  it('falls back to the year when the argument never arrives', async () => {
    const none = await spoken('GetRevenueSummary', { customerName: 'Williams Collective', focus: 'orders', period: '' });
    expect(none.spoken).toContain('over the last year');
  });
});

describe('the day counts the ledger is asked for', () => {
  it('never asks for a window wider than the rollup it replaces', () => {
    for (const days of Object.values(PERIOD_DAYS)) expect(days).toBeLessThan(365);
  });
});
