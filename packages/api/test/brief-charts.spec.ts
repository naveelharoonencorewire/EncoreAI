import { describe, expect, it } from 'vitest';
import { isAnswerChart, sectionCharts } from '@nudge/shared';
import type {
  AccountMetrics,
  AccountScorecard,
  AnswerChart,
  GroupPerformance,
  GroupPerformanceList,
  MetricFact,
  RevenueSummary,
} from '@nudge/shared';
import { briefFrame } from '../src/answer/visit-brief-answer';
import type { BriefReads } from '../src/answer/visit-brief-answer';
import { selectChartType } from '../src/pipeline/chart-type';

const customer = { custId: 7, name: 'Acme Plant', customerType: 'Industrial' };
const fact = (key: string, display: string, value: number): MetricFact => ({ key, label: key, value, display });
const money = (n: number): string => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US')}`;

const card = (before: number, now: number): AccountScorecard => ({
  customer,
  facts: [fact('sales_this_year', money(now), now), fact('sales_previous_year', money(before), before)],
  topGroup: null,
});
const moved = (name: string, change: number): GroupPerformance => ({
  name,
  sales: 1000,
  changeValue: change,
  facts: [fact('group_change', money(change), change)],
});
const performance = (view: 'growth' | 'decline', list: GroupPerformance[]): GroupPerformanceList => ({
  customer,
  view,
  groups: list,
  groupCount: list.length,
  totals: [],
  asOf: '2026-11-01',
  partial: false,
});
const quarters: AccountMetrics = {
  customer,
  source: 'Ledger',
  asOf: '2026-11-01',
  partial: false,
  facts: [fact('quarter_1', '$10', 10), fact('quarter_2', '$20', 20), fact('quarter_3', '$15', 15), fact('quarter_4', '$30', 30)].map(
    (f, i) => ({ ...f, label: `Sales in ${['January', 'April', 'July', 'October'][i]} to x 2025` }),
  ),
} as AccountMetrics;
const breadth = (facts: MetricFact[]): RevenueSummary => ({
  customer,
  focus: 'product_breadth',
  facts: facts as RevenueSummary['facts'],
  asOf: '2026-11-01',
  partial: false,
});
const reads = (over: Partial<BriefReads>): BriefReads => ({
  customer,
  card: null,
  quarters: null,
  grew: null,
  fell: null,
  gaps: null,
  opportunity: null,
  lapsed: null,
  job: null,
  ...over,
});
const charts = (r: BriefReads, id: string): AnswerChart[] => sectionCharts(briefFrame(r).sections.find((s) => s.id === id) ?? {});
const lines = (r: BriefReads, id: string): string[] => briefFrame(r).sections.find((s) => s.id === id)?.lines ?? [];

const bridge = (points: [string, number][]): AnswerChart => ({
  kind: 'waterfall',
  title: 'Acme Plant · bridge',
  measure: 'Sales',
  unit: 'money',
  period: 'Two years',
  source: 'Ledger',
  asOf: '2026-11-01',
  partial: false,
  points: points.map(([label, value]) => ({ label, value, display: money(value) })),
});

describe('the chart contract', () => {
  it('takes a waterfall only when its steps carry the first total to the last', () => {
    expect(
      isAnswerChart(
        bridge([
          ['Before', 100],
          ['Up', 30],
          ['Down', -10],
          ['Now', 120],
        ]),
      ),
    ).toBe(true);
    expect(
      isAnswerChart(
        bridge([
          ['Before', 100],
          ['Up', 30],
          ['Down', -10],
          ['Now', 130],
        ]),
      ),
    ).toBe(false);
    expect(
      isAnswerChart(
        bridge([
          ['Before', 100],
          ['Now', 100],
        ]),
      ),
    ).toBe(false);
  });

  it("takes a strip only with the account's own point marked, and a mark on nothing else", () => {
    const strip: AnswerChart = {
      ...bridge([
        ['Acme Plant', 40],
        ['Typical', 30],
      ]),
      kind: 'strip',
      unit: 'count',
    };
    expect(isAnswerChart(strip)).toBe(false);
    expect(isAnswerChart({ ...strip, highlight: 'Acme Plant' })).toBe(true);
    expect(isAnswerChart({ ...strip, highlight: 'Someone else' })).toBe(false);
    expect(isAnswerChart({ ...strip, kind: 'bar', highlight: 'Acme Plant' })).toBe(false);
  });

  it('refuses an empty note, and reads a saved single chart as a list of one', () => {
    const ok = bridge([
      ['Before', 100],
      ['Up', 20],
      ['Now', 120],
    ]);
    expect(isAnswerChart({ ...ok, note: ' ' })).toBe(false);
    expect(isAnswerChart({ ...ok, note: 'What the rest holds.' })).toBe(true);
    expect(sectionCharts({ chart: ok })).toEqual([ok]);
    expect(sectionCharts({})).toEqual([]);
  });

  it('never redraws a waterfall, strip or sparkline as another kind', () => {
    const ok = bridge([
      ['Before', 100],
      ['Up', 20],
      ['Now', 120],
    ]);
    const asked = selectChartType(ok, 'bar');
    expect(asked.chart?.kind).toBe('waterfall');
    expect(asked.notice).toContain("can't be redrawn");
  });
});

describe("the brief's charts", () => {
  it("bridges section 1's two sales figures, with the remainder worked out in code and said what it holds", () => {
    const r = reads({
      card: card(500_000, 450_000),
      grew: performance('growth', [moved('Pipe', 30_000), moved('Valves', 5_000)]),
      fell: performance('decline', [moved('Lighting', -60_000)]),
    });
    const [chart] = charts(r, 'changed');
    expect(chart.kind).toBe('waterfall');
    expect(chart.points.map((p) => [p.label, p.value, p.display])).toEqual([
      ['12 months before', 500_000, '$500,000'],
      ['Pipe', 30_000, '+$30,000'],
      ['Valves', 5_000, '+$5,000'],
      ['Lighting', -60_000, '-$60,000'],
      ['Everything else', -25_000, '-$25,000'],
      ['Last 12 months', 450_000, '$450,000'],
    ]);
    expect(chart.note).toContain('product groups not shown');
  });

  it('bridges the groups the lists leave out as a step each way, counted, before anything is left over', () => {
    const movement = { rose: { groups: 4, change: 50_000 }, fell: { groups: 3, change: -95_000 }, untyped: 3_000 };
    const r = reads({
      card: card(500_000, 450_000),
      grew: { ...performance('growth', [moved('Pipe', 30_000)]), movement },
      fell: { ...performance('decline', [moved('Lighting', -60_000)]), movement },
    });
    const [chart] = charts(r, 'changed');
    expect(chart.points.map((p) => [p.label, p.value, p.display])).toEqual([
      ['12 months before', 500_000, '$500,000'],
      ['Pipe', 30_000, '+$30,000'],
      ['Lighting', -60_000, '-$60,000'],
      ['Other 3 groups that grew', 20_000, '+$20,000'],
      ['Other 2 groups that fell', -35_000, '-$35,000'],
      ['No product type', 3_000, '+$3,000'],
      ['Everything else', -8_000, '-$8,000'],
      ['Last 12 months', 450_000, '$450,000'],
    ]);
    expect(chart.note).toContain('difference between the product group figures');
    expect(chart.note).not.toContain('not shown');
  });

  it('puts the cents the two tables round apart by into the last step, never a step of a dollar', () => {
    const movement = { rose: { groups: 2, change: 50_000 }, fell: { groups: 1, change: -60_000 }, untyped: 0 };
    const r = reads({
      card: card(500_000, 490_000.6),
      grew: { ...performance('growth', [moved('Pipe', 30_000)]), movement },
      fell: { ...performance('decline', [moved('Lighting', -60_000)]), movement },
    });
    const [chart] = charts(r, 'changed');
    expect(chart.points.map((p) => p.label)).toEqual(['12 months before', 'Pipe', 'Lighting', 'Other 1 group that grew', 'Last 12 months']);
    expect(chart.points[3].value).toBeCloseTo(20_000.6);
    expect(chart.note).toBeUndefined();
  });

  it('calls a dollar or two left over with every group shown rounding, with no note', () => {
    const movement = { rose: { groups: 1, change: 30_000 }, fell: { groups: 1, change: -60_000 }, untyped: 0 };
    const r = reads({
      card: card(500_000, 470_001),
      grew: { ...performance('growth', [moved('Pipe', 30_000)]), movement },
      fell: { ...performance('decline', [moved('Lighting', -60_000)]), movement },
    });
    const [chart] = charts(r, 'changed');
    expect(chart.points.map((p) => [p.label, p.value])).toEqual([
      ['12 months before', 500_000],
      ['Pipe', 30_000],
      ['Lighting', -60_000],
      ['Rounding', 1],
      ['Last 12 months', 470_001],
    ]);
    expect(chart.note).toBeUndefined();
  });

  it('leaves nothing over when every group is in the bridge, and says one group as one', () => {
    const movement = { rose: { groups: 2, change: 50_000 }, fell: { groups: 1, change: -60_000 }, untyped: 0 };
    const r = reads({
      card: card(500_000, 490_000),
      grew: { ...performance('growth', [moved('Pipe', 30_000)]), movement },
      fell: { ...performance('decline', [moved('Lighting', -60_000)]), movement },
    });
    const [chart] = charts(r, 'changed');
    expect(chart.points.map((p) => p.label)).toEqual(['12 months before', 'Pipe', 'Lighting', 'Other 1 group that grew', 'Last 12 months']);
    expect(chart.note).toBeUndefined();
  });

  it('leaves the remainder out when the groups account for the whole change', () => {
    const r = reads({ card: card(100_000, 120_000), grew: performance('growth', [moved('Pipe', 20_000)]) });
    const [chart] = charts(r, 'changed');
    expect(chart.points.map((p) => p.label)).toEqual(['12 months before', 'Pipe', 'Last 12 months']);
    expect(chart.note).toBeUndefined();
  });

  it('falls back to the groups side by side without the scorecard', () => {
    const r = reads({
      grew: performance('growth', [moved('Pipe', 30_000)]),
      fell: performance('decline', [moved('Lighting', -60_000)]),
    });
    expect(charts(r, 'changed').map((c) => c.kind)).toEqual(['bar']);
  });

  it('draws the quarters as a sparkline in section 1', () => {
    const r = reads({ card: card(100, 120), quarters });
    expect(charts(r, 'account').map((c) => c.kind)).toEqual(['sparkline']);
  });

  it("sets the account's items bought against the published benchmark for its type, with a line saying the same", () => {
    const r = reads({
      card: card(100, 120),
      breadth: breadth([
        fact('num_items_purchased', '412', 412),
        fact('peer_average_items', '380', 380),
        fact('peer_good_items', '640', 640),
      ]),
    });
    const strip = charts(r, 'account').find((c) => c.kind === 'strip');
    expect(strip?.highlight).toBe('Acme Plant');
    expect(strip?.points.map((p) => [p.label, p.value])).toEqual([
      ['Acme Plant', 412],
      ['Typical for their type', 380],
      ['Strong for their type', 640],
    ]);
    expect(lines(r, 'account')).toContain(
      'Items bought over the last two years: 412, against 380 for a typical account of their type and 640 for a strong one',
    );
  });

  it('draws no strip and writes no line without a benchmark to set the account against', () => {
    const r = reads({ card: card(100, 120), breadth: breadth([fact('num_items_purchased', '412', 412)]) });
    expect(charts(r, 'account').some((c) => c.kind === 'strip')).toBe(false);
    expect(lines(r, 'account').some((l) => l.startsWith('Items bought'))).toBe(false);
  });
});
