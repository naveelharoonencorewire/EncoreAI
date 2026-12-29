import { describe, expect, it } from 'vitest';
import { isAnswerChart } from '@nudge/shared';
import type { AnswerChart } from '@nudge/shared';
import { pipeline } from './support/pipeline';
import { scopeFromToken } from '../src/auth/permission';
import { chartRequest } from '../src/pipeline/chart-request';
import { selectChartType } from '../src/pipeline/chart-type';
import { ConversationStateStore } from '../src/conversation/state.store';
import { stateFromSaved, stateToSave } from '../src/conversation/saved-state';

const series: AnswerChart = {
  kind: 'line',
  title: 'Account · sales by month',
  measure: 'Sales',
  unit: 'money',
  period: 'January to February 2026',
  source: 'Ledger',
  asOf: 'February 2026',
  partial: false,
  points: [
    { label: 'January', value: 0, display: '$0' },
    { label: 'February', value: 100, display: '$100' },
  ],
};

describe('explicit chart types', () => {
  it('honors the screenshot wording and preserves the resolved account', async () => {
    const p = pipeline();
    const scope = scopeFromToken('dana');
    await p.run('pie', scope, 'Brief me on Williams Collective', 'first');
    const r = await p.run('pie', scope, 'can you give me a pie chart of their monthly sales', 'pie');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustId).toBe(1);
    expect(r.answer?.chart?.kind).toBe('pie');
    expect(r.answer?.chart?.points).toHaveLength(12);
    expect(r.answer?.written).toContain('share of the displayed total');
  });
  it('changes the presentation of the last answer without fetching different figures', async () => {
    const p = pipeline();
    const scope = scopeFromToken('dana');
    await p.run('follow', scope, 'Show monthly sales for Williams Collective as a chart', 'first');
    const pie = await p.run('follow', scope, 'Make it a pie chart', 'second');
    expect(pie.answer?.chart?.kind).toBe('pie');
    expect(pie.llmCalls).toEqual([]);
    const line = await p.run('follow', scope, 'Show that as a line chart', 'third');
    expect(line.answer?.chart?.kind).toBe('line');
    expect(line.answer?.chart?.points).toEqual(pie.answer?.chart?.points);
  });
  it('retains the chosen type through saved conversation context', async () => {
    const scope = scopeFromToken('dana');
    const state = new ConversationStateStore();
    await pipeline({ state }).run('saved-pie', scope, 'Show monthly sales for Williams Collective as a pie chart', 'first');
    const reopened = new ConversationStateStore();
    reopened.save(stateFromSaved(stateToSave(state.getOrCreate('saved-pie', scope)), 'reopened', scope)!);
    const r = await pipeline({ state: reopened }).run('reopened', scope, 'Chart that', 'second');
    expect(r.answer?.chart?.kind).toBe('pie');
  });
  it('explains unsupported types instead of silently changing them', async () => {
    const r = await pipeline().run(
      'unsupported',
      scopeFromToken('dana'),
      'Show monthly sales for Williams Collective as a scatter chart',
      'scatter',
    );
    expect(r.answer?.chart?.kind).toBe('line');
    expect(r.answer?.written).toContain("don't support scatter charts");
    expect(r.answer?.written).toContain('Showing a line chart instead');
  });
  it('honors a bar request and leaves the default monthly chart as a line', () => {
    expect(selectChartType(series).chart?.kind).toBe('line');
    expect(selectChartType(series, 'bar').chart?.kind).toBe('bar');
  });
  it.each(['without a pie chart', 'with no pie chart', "don't show me a pie chart"])(
    'keeps negative chart instructions text-only: %s',
    (suffix) => {
      expect(chartRequest(`Show monthly sales ${suffix}`).requested).toBe(false);
    },
  );
  it.each(['Make it a pie chart', 'Show that as a pie chart', 'Can you give me a pie chart?'])(
    'recognizes a type-only follow-up: %s',
    (text) => {
      expect(chartRequest(text)).toMatchObject({ requested: true, followUp: true, kind: 'pie' });
    },
  );
  it('rejects negative slices and explains the fallback while preserving the data', () => {
    const negative = { ...series, points: [{ label: 'January', value: -20, display: '-$20' }, series.points[1]] };
    expect(isAnswerChart({ ...negative, kind: 'pie' })).toBe(false);
    const selected = selectChartType(negative, 'pie');
    expect(selected.chart).toEqual(negative);
    expect(selected.notice).toContain('negative values');
  });
  it('rejects percent slices, empty and zero-only pies', () => {
    expect(isAnswerChart({ ...series, kind: 'pie', unit: 'percent' })).toBe(false);
    expect(isAnswerChart({ ...series, kind: 'pie', points: [] })).toBe(false);
    expect(isAnswerChart({ ...series, kind: 'pie', points: series.points.map((p) => ({ ...p, value: 0 })) })).toBe(false);
  });
});
