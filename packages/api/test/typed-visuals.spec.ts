import { describe, expect, it } from 'vitest';
import type { AccountItemList } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';
import { spokenApp } from './support/spoken-app';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { itemsChart } from '../src/answer/answer-charts';
import { selectChartType } from '../src/pipeline/chart-type';
import { NO_SEPARATE_CHARTS } from '../src/pipeline/chart-request';
import { MockDataProvider } from '../src/data/mock-data.provider';

const scope = scopeFromToken('dana');
const question = 'Show monthly sales for Williams Collective';

describe('production typed visualizations', () => {
  it('saves the optional chart on its own answer when the account changes', async () => {
    const app = spokenApp(new InMemoryThreadRepository(), scope);
    const first = await app.type(question);
    expect(first.answer?.chart).toBeUndefined();
    expect(first.answer?.availableChart?.kind).toBe('line');
    expect(first.answer?.spoken).not.toContain('Would you like');
    await app.type('Show monthly sales for Hollis Partners', first.threadId);
    const saved = await app.threads.get(first.threadId, { tenantId: scope.tenantId, userId: scope.userId });
    const original = saved?.messages.find((m) => m.id === first.messageId);
    expect(original?.answer?.availableChart).toEqual(first.answer?.availableChart);
    expect(original?.answer?.availableChart?.title).toContain('Williams Collective');
  });

  it.each(['Visualize that for me', 'Show me a visual of that', "I can't see the visual, try again"])(
    'reuses the exact scoped figures for a typed follow-up: %s',
    async (words) => {
      const p = pipeline();
      const first = await p.run('follow', scope, question, 'first');
      const next = await p.run('follow', scope, words, 'next');
      expect(next.answer?.chart).toEqual(first.answer?.availableChart);
      expect(next.tool).toBeNull();
      expect(next.llmCalls).toEqual([]);
    },
  );

  it('explains the one-chart limit and preserves the current chart for a retry', async () => {
    const p = pipeline();
    const first = await p.run('separate', scope, question, 'first');
    const rejected = await p.run('separate', scope, 'Show a visual for margin and then a separate visual for product.', 'next');
    expect(rejected.answer?.written).toBe(NO_SEPARATE_CHARTS);
    expect(rejected.tool).toBeNull();
    expect((await p.run('separate', scope, 'Visualize that for me', 'retry')).answer?.chart).toEqual(first.answer?.availableChart);
  });

  it.each(['Can you visualize my largest opportunities for me?', 'Visualize that for me'])(
    'explains an unsupported opportunity chart without repeating figures: %s',
    async (words) => {
      const p = pipeline();
      await p.run('opportunities', scope, 'What are the revenue opportunities for Williams Collective?', 'first');
      const result = await p.run('opportunities', scope, words, 'next');
      expect(result.outcome).toBe('unsupported');
      expect(result.answer?.written).toContain("Opportunity summaries aren't supported as charts yet");
      expect(result.answer?.written).not.toContain('$');
      expect(result.answer?.chart).toBeUndefined();
      if (words === 'Visualize that for me') {
        expect(result.tool).toBeNull();
        expect(result.llmCalls).toEqual([]);
      }
    },
  );

  it('explains unsupported diagrams before looking up data', async () => {
    const result = await pipeline().run('diagram', scope, 'Visualize a continuous-process plant diagram', 'diagram');
    expect(result.outcome).toBe('unsupported');
    expect(result.answer?.written).toContain('process diagrams are not supported');
    expect(result.answer?.written).not.toContain('two valid data points');
    expect(result.llmCalls).toEqual([]);
  });

  it('keeps zero-sales series valid and declines a zero-total pie without changing figures', async () => {
    class Zeros extends MockDataProvider {
      override async getMonthlySales(id: number) {
        const row = await super.getMonthlySales(id);
        return row && { ...row, sales: row.sales.map(() => 0), costs: row.costs.map(() => 0) };
      }
    }
    const result = await pipeline({ data: new Zeros() }).run('zero', scope, `${question} as a chart`, 'zero');
    const chart = result.answer?.chart;
    expect(chart?.kind).toBe('line');
    expect(chart?.points).toHaveLength(12);
    expect(chart?.points.every((p) => p.value === 0)).toBe(true);
    const pie = selectChartType(chart, 'pie');
    expect(pie.chart).toEqual(chart);
    expect(pie.notice).toContain('all-zero series');
  });

  it('charts stopped-buying products using purchase-period amounts and coverage', () => {
    const list: AccountItemList = {
      customer: { custId: 1, name: 'Account A', customerType: null },
      sort: 'sales',
      title: 'Purchase period: January to March 2025',
      source: 'Ledger',
      asOf: '2026-03-31',
      partial: true,
      items: [
        { label: 'A', facts: [{ key: 'item_was_worth', label: 'Sales in purchase period', value: 150, display: '$150' }] },
        { label: 'B', facts: [{ key: 'item_was_worth', label: 'Sales in purchase period', value: 75, display: '$75' }] },
      ],
    };
    expect(itemsChart(list, true)).toMatchObject({
      measure: 'Sales in the purchase period',
      period: list.title,
      source: list.source,
      asOf: list.asOf,
      partial: true,
      points: [
        { value: 150, display: '$150' },
        { value: 75, display: '$75' },
      ],
    });
    expect(itemsChart({ ...list, sort: 'units' }, true)).toBeUndefined();
  });
});
