import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { buildReturnsFacts, buildReturnsDetailFacts } from '../src/data/returns-facts';
import { namedPeriodWindow, windowForDays, PERIOD_DAYS } from '@nudge/shared';
import type { AccountMetrics, PermissionScope, RealtimeToolCallRequest } from '@nudge/shared';
import { RealtimeService } from '../src/realtime/realtime.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

const SCOPE: PermissionScope = {
  tenantId: '1002',
  userId: 'u-test',
  displayName: 'Test',
  roles: ['rep'],
  custIds: [1, 165, 184],
  allowedCategories: ['Revenue', 'Operations', 'Pricing', 'Trending', 'Monthly', 'Briefing', 'Inventory'],
};

const CUSTOMER = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

const displayOf = (facts: { key: string; display: string }[], key: string): string | undefined => facts.find((f) => f.key === key)?.display;

const answerFor = (group: AccountMetrics) => new AnswerGenerationService(new FakeLlmProvider()).returns(group);

describe('a returns question that names a period', () => {
  // the whole point: the rollup is a year, and answering a month with it gives a wrong number, which is worse than a missing one
  it('does not answer a month with the year figure', async () => {
    const year = await router().runReturns({ customer: CUSTOMER, scope: SCOPE });
    const month = await router().runReturns({ customer: CUSTOMER, scope: SCOPE, window: 'last_month' });
    expect(displayOf(year.facts, 'returns_count')).not.toEqual(displayOf(month.facts, 'returns_count'));
  });

  // the span sits in the answer heading, so it is said once, and the annual case says it too
  it('says which period the figure covers', async () => {
    const month = await router().runReturns({ customer: CUSTOMER, scope: SCOPE, window: 'last_month' });
    expect(month.window).toBe('last_month');
    expect(answerFor(month).written).toContain('over the last month');
  });

  it('says it is a year when no period was asked for, rather than leaving it bare', async () => {
    const all = await router().runReturns({ customer: CUSTOMER, scope: SCOPE });
    expect(all.window).toBeNull();
    expect(all.facts.find((f) => f.key === 'returns_count')?.label).toBe('Returns');
    expect(answerFor(all).written).toContain('over the last year');
  });

  // a narrower window can only ever count fewer of the same lines
  it('never reports more in a month than in six', async () => {
    const month = await router().runReturns({ customer: CUSTOMER, scope: SCOPE, window: 'last_month' });
    const half = await router().runReturns({ customer: CUSTOMER, scope: SCOPE, window: 'last_6_months' });
    const n = (r: typeof month): number => r.facts.find((f) => f.key === 'returns_count')?.value ?? 0;
    expect(n(month)).toBeLessThanOrEqual(n(half));
  });
});

describe('a returns question about what came back', () => {
  it('names the most returned product and how often', async () => {
    const r = await router().runReturns({ customer: CUSTOMER, scope: SCOPE });
    expect(displayOf(r.facts, 'returns_top_product')).toBe('Contactor 40A');
    expect(displayOf(r.facts, 'returns_top_product_count')).toBe('28');
  });

  it('says when the last one was', async () => {
    const r = await router().runReturns({ customer: CUSTOMER, scope: SCOPE });
    expect(displayOf(r.facts, 'returns_last')).toBeTruthy();
  });

  it('names the line table as a source once it has used it', async () => {
    const r = await router().runReturns({ customer: CUSTOMER, scope: SCOPE });
    expect(r.source).toContain('WebCustRtn');
  });

  // the date is text, and a validator that tried to trace it to a number would reject a true answer
  it('carries no numeric value on the date fact', async () => {
    const r = await router().runReturns({ customer: CUSTOMER, scope: SCOPE });
    expect(r.facts.find((f) => f.key === 'returns_last')?.value).toBeNull();
  });
});

describe('the permission gate still holds', () => {
  it('returns nothing when operations is not allowed', async () => {
    const blocked = { ...SCOPE, allowedCategories: ['Revenue'] } as PermissionScope;
    const r = await router().runReturns({ customer: CUSTOMER, scope: blocked, window: 'last_month' });
    expect(r.facts).toEqual([]);
  });
});

describe('mapping a spoken period onto a bucket the tables hold', () => {
  it('reads the classifier own period names', () => {
    expect(namedPeriodWindow('last_30_days')).toBe('last_month');
    expect(namedPeriodWindow('last_quarter')).toBe('last_quarter');
  });

  // the rollup already covers a year, so narrowing it would answer a wider question with a smaller figure
  it('treats a year as the whole rollup rather than a window', () => {
    expect(namedPeriodWindow('last_year')).toBeNull();
    expect(namedPeriodWindow('this_year')).toBeNull();
    expect(namedPeriodWindow(null)).toBeNull();
    expect(namedPeriodWindow({ from: '2025-01-01', to: '2025-03-01' })).toBeNull();
  });

  it('turns a day count back into the window it came from', () => {
    for (const w of ['last_month', 'last_quarter', 'last_6_months'] as const) {
      expect(windowForDays(PERIOD_DAYS[w])).toBe(w);
    }
  });
});

describe('the facts builders on their own', () => {
  it('builds nothing from an empty detail', () => {
    expect(buildReturnsDetailFacts({ lastReturn: null, products: [] })).toEqual([]);
  });

  it('omits a figure that is not a number rather than printing one', () => {
    expect(buildReturnsFacts({ numReturns: null, valueReturns: null })).toEqual([]);
  });

  it('counts distinct products only when there is more than one', () => {
    const one = buildReturnsDetailFacts({
      lastReturn: null,
      products: [{ productId: 1, name: 'A', group: null, count: 2, value: 10 }],
    });
    expect(one.find((f) => f.key === 'returns_distinct_products')).toBeUndefined();
  });
});

describe('the spoken path, which is a second front door and proves nothing about the typed one', () => {
  const voice = (): RealtimeService =>
    new RealtimeService(
      new EntityResolutionService(new MockDataProvider(), new CacheService()),
      router(),
      new AnswerGenerationService(new FakeLlmProvider()),
      new ValidationService(),
    );

  const ask = (args: RealtimeToolCallRequest['arguments']): RealtimeToolCallRequest => ({
    sessionId: 's',
    callId: 'c1',
    name: 'GetCustomerReturns',
    arguments: args,
  });

  const spoken = async (args: RealtimeToolCallRequest['arguments']) => {
    const { result } = await voice().executeToolCall(scopeFromToken('dana'), ask(args), randomUUID());
    return result;
  };

  it('answers a returns question at all', async () => {
    const r = await spoken({ customerName: 'Williams Collective' });
    expect(r.outcome).toBe('answered');
    expect(r.refused).toBe(false);
  });

  // the failure this whole file exists for, on the door that is easiest to forget
  it('takes a period from the model rather than ignoring it', async () => {
    const all = await spoken({ customerName: 'Williams Collective' });
    const month = await spoken({ customerName: 'Williams Collective', period: 'last_month' });
    expect(JSON.stringify(month.figures)).not.toEqual(JSON.stringify(all.figures));
    expect(month.spoken).toContain('over the last month');
    expect(all.spoken).toContain('over the last year');
  });

  it('speaks what came back, not just how many', async () => {
    const r = await spoken({ customerName: 'Williams Collective' });
    expect(JSON.stringify(r.figures)).toContain('Contactor 40A');
  });
});
