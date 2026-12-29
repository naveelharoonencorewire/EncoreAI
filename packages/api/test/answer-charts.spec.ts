import { describe, expect, it } from 'vitest';
import { isAnswerChart } from '@nudge/shared';
import type { AccountMetrics, AccountItemList, GroupPerformanceList, MetricFact } from '@nudge/shared';
import { salesSeriesChart, itemsChart, groupsChart, portfolioChart } from '../src/answer/answer-charts';
import type { PortfolioResult } from '@nudge/shared';
import { pipeline } from './support/pipeline';
import { scopeFromToken } from '../src/auth/permission';
import { ThreadStore } from '../src/conversation/thread.store';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { ConversationStateStore } from '../src/conversation/state.store';
import { stateFromSaved, stateToSave } from '../src/conversation/saved-state';
import { chartRequest, NO_CHART } from '../src/pipeline/chart-request';

const customer = { custId: 1, name: 'Account A', customerType: null };
const fact = (key: string, value: number | null, label = key): MetricFact => ({
  key,
  label,
  value,
  display: value === null ? 'Unavailable' : `$${value}`,
});
const monthly = (facts: MetricFact[]): AccountMetrics => ({
  customer,
  facts,
  source: 'Ledger',
  covers: 'January to March 2026',
  asOf: '2026-03-31',
  partial: false,
});
const items = (): AccountItemList => ({
  customer,
  sort: 'sales',
  title: 'Last 12 months',
  source: 'Invoice ledger',
  asOf: '2026-03-31',
  partial: true,
  items: [
    { label: 'A', facts: [fact('item_sales', 120)] },
    { label: 'B', facts: [fact('item_sales', -20)] },
  ],
});

describe('charts from scoped tool figures', () => {
  it('uses only the monthly sales facts, in time order, with their authoritative display', () => {
    const c = salesSeriesChart(
      monthly([
        fact('month_sales_0', 30, 'Sales in March 2026'),
        fact('total_orders', 99),
        fact('month_sales_1', 0, 'Sales in February 2026'),
        fact('month_sales_2', 20, 'Sales in January 2026'),
      ]),
    );
    expect(c?.points).toEqual([
      { label: 'January 2026', value: 20, display: '$20' },
      { label: 'February 2026', value: 0, display: '$0' },
      { label: 'March 2026', value: 30, display: '$30' },
    ]);
    expect(c).toMatchObject({ kind: 'line', source: 'Ledger', asOf: '2026-03-31', period: 'January 2026 to March 2026' });
  });
  it.each(
    [
      [],
      [fact('month_sales_0', 10)],
      [fact('month_sales_1', null), fact('month_sales_0', 10)],
      [fact('month_sales_1', Infinity), fact('month_sales_0', 10)],
    ].map((facts) => ({ facts })),
  )('omits an empty, lone or invalid series', ({ facts }) => {
    expect(salesSeriesChart(monthly(facts))).toBeUndefined();
  });
  it('does not draw a continuous line over missing months or quarters', () => {
    expect(salesSeriesChart(monthly([fact('month_sales_2', 10), fact('month_sales_0', 30)]))).toBeUndefined();
    expect(
      salesSeriesChart(
        monthly([fact('quarter_0', 10, 'Sales in January to March 2026'), fact('quarter_1', 30, 'Sales in July to September 2026')]),
        true,
      ),
    ).toBeUndefined();
  });
  it('sorts contiguous quarters chronologically, ignoring aggregate facts', () => {
    const c = salesSeriesChart(
      monthly([
        fact('quarter_1', 30, 'Sales in April to June 2026'),
        fact('quarter_mean', 20),
        fact('quarter_0', 10, 'Sales in January to March 2026'),
      ]),
      true,
    );
    expect(c?.points.map((p) => p.value)).toEqual([10, 30]);
  });
  it('retains negative figures and the partial-result notice', () => {
    expect(itemsChart(items())).toMatchObject({ kind: 'bar', partial: true, points: [{ value: 120 }, { value: -20 }] });
  });
  it('does not substitute sales when the requested units are unavailable', () => {
    expect(itemsChart({ ...items(), sort: 'units' })).toBeUndefined();
  });
  it('does not omit an unavailable ranking row or combine different metrics', () => {
    const list = items();
    list.items[1].facts = [fact('item_units', 20)];
    expect(itemsChart(list)).toBeUndefined();
  });
  it('does not leak raw group figures when permission filtering removed the facts', () => {
    const list: GroupPerformanceList = {
      customer,
      view: 'size',
      groups: [
        { name: 'A', facts: [], sales: 100, changeValue: null },
        { name: 'B', facts: [], sales: 200, changeValue: null },
      ],
      totals: [],
      groupCount: 2,
      asOf: '2026-03-31',
      partial: false,
    };
    expect(groupsChart(list)).toBeUndefined();
  });
  it('keeps popular-product charts on account counts rather than sales', () => {
    const result: PortfolioResult = {
      view: 'group_items',
      entries: [
        { name: 'A', rank: 1, facts: [fact('item_sales', 300), { ...fact('item_accounts', 4), display: '4' }] },
        { name: 'B', rank: 2, facts: [fact('item_sales', 900), { ...fact('item_accounts', 2), display: '2' }] },
      ],
      accountsConsidered: 10,
      accountsWithoutData: 0,
      startAt: 1,
      nextStartAt: 3,
      asOf: '2026-03-31',
      partial: false,
    };
    expect(portfolioChart(result)).toMatchObject({
      measure: 'Accounts buying',
      unit: 'count',
      partial: true,
      points: [{ value: 4 }, { value: 2 }],
    });
    expect(portfolioChart({ ...result, view: 'assignments' })).toBeUndefined();
  });
  it('caps large rankings and explicitly marks the displayed subset', () => {
    const list = items();
    list.items = Array.from({ length: 15 }, (_, i) => ({ label: `Product ${i}`, facts: [fact('item_sales', i + 1)] }));
    const result = itemsChart({ ...list, partial: false });
    expect(result?.points).toHaveLength(10);
    expect(result?.partial).toBe(true);
  });
  it('rejects duplicate labels and malformed saved chart payloads', () => {
    const c = itemsChart(items())!;
    expect(isAnswerChart({ ...c, points: [c.points[0], c.points[0]] })).toBe(false);
    expect(isAnswerChart({ ...c, source: '' })).toBe(false);
  });
  it('returns the chart through the pipeline and saves it with the answer', async () => {
    const r = await pipeline().run('charts', scopeFromToken('dana'), 'Show monthly sales for Williams Collective as a chart', 'chart-test');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.chart?.kind).toBe('line');
    expect(r.answer?.written).toBe(`Here is the chart: ${r.answer?.chart?.title}.`);
    const store = new ThreadStore(new InMemoryThreadRepository());
    const owner = { userId: 'dana', tenantId: 'test' };
    const thread = await store.ensure(owner, 'charts', undefined, 'Monthly sales');
    await store.addAssistant(thread.id, r.answer!.written, r.answer, r.outcome, r.asOf);
    expect((await store.get(thread.id, owner))?.messages[0].answer?.chart).toEqual(r.answer?.chart);
  });
  it('keeps the evidence tables when the chart stands in for the text', async () => {
    const r = await pipeline().run('charts', scopeFromToken('dana'), 'Chart Williams Collective top items', 'chart-test');
    expect(r.answer?.chart).toBeDefined();
    expect(r.answer?.written).toBe(`Here is the chart: ${r.answer?.chart?.title}.`);
    expect(r.answer?.tableSnapshots?.length).toBeGreaterThan(0);
  });
  it('keeps every part of a two-part question and attaches the chart under it', async () => {
    const r = await pipeline().run(
      'charts',
      scopeFromToken('dana'),
      'Chart Williams Collective monthly sales and tell me their top items',
      'chart-test',
    );
    expect(r.answer?.chart).toBeDefined();
    expect(r.answer?.written).toContain('top items by sales');
    expect(r.answer?.written).toContain('There are more items than the ones listed here.');
    expect(r.answer?.written.endsWith(`Here is the chart: ${r.answer?.chart?.title}.`)).toBe(true);
    expect(r.answer?.tableSnapshots?.length).toBeGreaterThan(0);
  });
  it('leaves unsupported questions without a chart', async () => {
    const r = await pipeline().run('no-chart', scopeFromToken('dana'), 'How do I bake a cake?', 'chart-test');
    expect(r.answer?.chart).toBeUndefined();
  });
  it.each(['can you graph their sales over the last year'])(
    'graphs a contextual annual sales request as twelve monthly points: %s',
    async (question) => {
      const p = pipeline();
      const scope = scopeFromToken('dana');
      await p.run('annual-chart', scope, 'Brief me on Williams Collective', 'first');
      const r = await p.run('annual-chart', scope, question, 'second');
      expect(r.outcome).toBe('answered');
      expect(r.answer?.chart?.kind).toBe('line');
      expect(r.answer?.chart?.points).toHaveLength(12);
      expect(r.answer?.written).not.toContain(NO_CHART);
      expect(r.tool).toBe('GetPeriodSales');
    },
  );
  it.each(['over the last year', 'during the past year', 'for the last twelve months', 'in the past 12 months'])(
    'requests a monthly series for a sales graph %s',
    (period) => {
      expect(chartRequest(`Graph sales for Williams Collective ${period}`).question).toContain('monthly sales');
    },
  );
  it.each([
    'Graph sales by product over the last year',
    'Graph quarterly sales over the last year',
    'Compare sales over the last year against the previous year as a chart',
    'Show sales over the last year without a chart',
    'Graph yearly sales over the last five years',
    'Graph annual sales for 2024',
    'Graph yearly sales year-over-year',
  ])('preserves explicit breakdowns, comparisons and text requests: %s', (text) => {
    expect(chartRequest(text).question).not.toContain('monthly sales');
  });
  it('keeps normal answers text-only and serves the exact chart in a separate follow-up', async () => {
    const state = new ConversationStateStore();
    const p = pipeline({ state });
    const scope = scopeFromToken('dana');
    const first = await p.run('on-demand', scope, 'Show monthly sales for Williams Collective', 'first');
    expect(first.outcome).toBe('answered');
    expect(first.answer?.chart).toBeUndefined();
    const candidate = state.getOrCreate('on-demand', scope).pendingChart?.chart;
    expect(candidate?.kind).toBe('line');
    const followUp = await p.run('on-demand', scope, 'Can you chart that?', 'second');
    expect(followUp.answer?.chart).toEqual(candidate);
    expect(followUp.answer?.written).not.toBe(first.answer?.written);
    expect(followUp.llmCalls).toEqual([]);
    expect(followUp.asOf).toBe(candidate?.asOf);
  });
  it('does not reuse an older chart after an unrelated answer', async () => {
    const p = pipeline();
    const scope = scopeFromToken('dana');
    await p.run('changed-topic', scope, 'Show monthly sales for Williams Collective', 'first');
    await p.run('changed-topic', scope, 'How do I bake a cake?', 'second');
    const r = await p.run('changed-topic', scope, 'Chart that', 'third');
    expect(r.outcome).toBe('unsupported');
    expect(r.answer?.chart).toBeUndefined();
    expect(r.answer?.written).toBe(NO_CHART);
  });
  it('explains an unchartable follow-up without inventing data', async () => {
    const r = await pipeline().run('empty', scopeFromToken('dana'), 'Show me that as a graph', 'chart-test');
    expect(r.outcome).toBe('unsupported');
    expect(r.answer?.chart).toBeUndefined();
    expect(r.answer?.written).toBe(NO_CHART);
    expect(r.llmCalls).toEqual([]);
  });
  it('retains chart context across a saved conversation and clears it when access narrows', async () => {
    const state = new ConversationStateStore();
    const scope = scopeFromToken('dana');
    await pipeline({ state }).run('saved', scope, 'Show monthly sales for Williams Collective', 'first');
    // the chart is saved with the conversation, and a fresh process reads it back
    const json = stateToSave(state.getOrCreate('saved', scope));
    const restored = new ConversationStateStore();
    restored.save(stateFromSaved(json, 'restored', scope)!);
    const r = await pipeline({ state: restored }).run('restored', scope, 'Graph it', 'second');
    expect(r.answer?.chart?.kind).toBe('line');
    const narrowed = { ...scope, allowedCategories: [] };
    expect(stateFromSaved(json, 'narrowed', narrowed)?.pendingChart).toBeUndefined();
    const denied = await pipeline({ state: restored }).run('restored', narrowed, 'Chart that', 'third');
    expect(denied.answer?.chart).toBeUndefined();
    expect(denied.outcome).toBe('unsupported');
  });
  it('never shares chart context between users or sessions', async () => {
    const p = pipeline();
    const scope = scopeFromToken('dana');
    await p.run('private', scope, 'Show monthly sales for Williams Collective', 'first');
    for (const [session, otherScope] of [
      ['other', scope],
      ['private', { ...scope, userId: 'another-user' }],
    ] as const) {
      const r = await p.run(session, otherScope, 'Chart that', 'next');
      expect(r.answer?.chart).toBeUndefined();
    }
  });
  it('handles an explicit chart request for an unsupported measure honestly', async () => {
    const r = await pipeline().run('no-series', scopeFromToken('dana'), 'Brief me on Williams Collective as a chart', 'chart-test');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.chart).toBeUndefined();
    expect(r.answer?.written).toContain(NO_CHART);
  });
  it.each([
    'Chart that',
    'Show me that as a graph',
    'Can you plot those figures?',
    'Visualize it',
    'Make a bar chart',
    'can you graph them',
  ])('recognizes a chart follow-up: %s', (text) => {
    expect(chartRequest(text)).toMatchObject({ requested: true, followUp: true });
  });
  it('graphs the last account comparison when asked "can you graph them"', async () => {
    const state = new ConversationStateStore();
    const p = pipeline({ state });
    const scope = scopeFromToken('dana');
    const first = await p.run('compare-chart', scope, 'Compare Williams Collective and Hollis Partners', 'first');
    expect(first.outcome).toBe('answered');
    const candidate = state.getOrCreate('compare-chart', scope).pendingChart?.chart;
    expect(candidate?.points).toHaveLength(2);
    const next = await p.run('compare-chart', scope, 'can you graph them', 'second');
    expect(next.outcome).toBe('answered');
    expect(next.answer?.chart).toEqual(candidate);
    expect(next.answer?.chart?.title).toBe('Account sales comparison');
    expect(next.tool).toBeNull();
    expect(next.llmCalls).toEqual([]);
  });
  it.each(['Graph their yearly sales', 'Graph sales for Hollis Partners', 'Graph them by month'])(
    'keeps a substantive chart question on normal routing: %s',
    (text) => {
      expect(chartRequest(text).followUp).toBe(false);
    },
  );
  it.each([
    'Show monthly sales',
    'Show monthly sales without a chart',
    "Don't graph monthly sales",
    "Don't show me any charts",
    'Show monthly sales with no bar chart',
  ])('does not enable charts: %s', (text) => {
    expect(chartRequest(text).requested).toBe(false);
  });
  it('does not produce charts when the scope has no entitlement to sales', async () => {
    const r = await pipeline().run(
      'no-sales',
      { ...scopeFromToken('dana'), allowedCategories: [] },
      'Show monthly sales for Williams Collective as a chart',
      'chart-test',
    );
    expect(r.answer?.chart).toBeUndefined();
  });
});
