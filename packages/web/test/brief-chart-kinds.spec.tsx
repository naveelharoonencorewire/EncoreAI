// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AnswerChart, VisitBrief } from '@nudge/shared';
import { AnswerVisualization } from '../src/answer-visualization';
import { BriefCard } from '../src/brief-card';

afterEach(cleanup);

const base = {
  title: 'Acme Plant',
  measure: 'Sales',
  unit: 'money' as const,
  period: 'Last two years',
  source: 'Their own transaction data',
  asOf: '2026-11-01',
  partial: false,
};
const bridge: AnswerChart = {
  ...base,
  kind: 'waterfall',
  title: 'Acme Plant · from last year to this year',
  points: [
    { label: '12 months before', value: 500, display: '$500' },
    { label: 'Pipe', value: 30, display: '+$30' },
    { label: 'Lighting', value: -60, display: '-$60' },
    { label: 'Everything else', value: -20, display: '-$20' },
    { label: 'Last 12 months', value: 450, display: '$450' },
  ],
  note: 'Everything else is the product groups not shown.',
};
const strip: AnswerChart = {
  ...base,
  kind: 'strip',
  unit: 'count',
  title: 'Acme Plant · items bought against their type',
  points: [
    { label: 'Acme Plant', value: 412, display: '412' },
    { label: 'Typical for their type', value: 380, display: '380' },
    { label: 'Strong for their type', value: 640, display: '640' },
  ],
  highlight: 'Acme Plant',
};
const spark: AnswerChart = {
  ...base,
  kind: 'sparkline',
  title: 'Acme Plant · sales by quarter',
  points: ['Q1', 'Q2', 'Q3', 'Q4'].map((label, i) => ({ label, value: [10, 30, 20, 40][i], display: `$${[10, 30, 20, 40][i]}` })),
};

describe('the brief chart kinds', () => {
  it('floats each waterfall step from the running total before it, with the totals as markers and the note under the chart', () => {
    const { container } = render(<AnswerVisualization chart={bridge} />);
    expect(container.querySelectorAll('rect.chart-total')).toHaveLength(2);
    const steps = [...container.querySelectorAll('path.chart-step')];
    expect(steps).toHaveLength(3);
    expect(steps.filter((s) => s.classList.contains('down'))).toHaveLength(2);
    for (const s of steps) expect(s.getAttribute('d')).not.toMatch(/NaN|Infinity/);
    expect(screen.getByText('Everything else is the product groups not shown.')).toBeTruthy();
    expect(container.querySelector('desc')?.textContent).toContain('not zero');
    fireEvent.click(screen.getByText('View chart data'));
    expect(screen.getByRole('columnheader', { name: 'Step' })).toBeTruthy();
  });

  it("marks the account's own point on the strip apart from the benchmarks", () => {
    const { container } = render(<AnswerVisualization chart={strip} />);
    expect(container.querySelectorAll('circle.chart-pin')).toHaveLength(3);
    expect(container.querySelectorAll('circle.chart-pin.own')).toHaveLength(1);
    expect(container.querySelector('desc')?.textContent).toContain('Acme Plant: 412, against');
    const marks = container.querySelectorAll('.chart-mark');
    fireEvent.focus(marks[2]);
    expect(container.querySelector('.chart-tip strong')?.textContent).toBe('640');
  });

  it('draws the sparkline with the first and last periods and values written under it', () => {
    const { container } = render(<AnswerVisualization chart={spark} />);
    expect(container.querySelector('polyline')?.getAttribute('points')?.split(' ')).toHaveLength(4);
    expect(container.querySelector('polygon')).toBeNull();
    const ends = [...container.querySelectorAll('svg > text')].map((t) => t.textContent);
    expect(ends).toEqual(['Q1$10', 'Q4$40']);
  });

  it('names each figure by its kind with no class its plot uses inside, since a stroke on the figure would reach every mark', () => {
    const line: AnswerChart = { ...spark, kind: 'line' };
    const pie: AnswerChart = { ...spark, kind: 'pie' };
    for (const c of [bridge, strip, spark, line, pie]) {
      const { container, unmount } = render(<AnswerVisualization chart={c} />);
      const figure = container.querySelector('figure')!;
      const inside = new Set([...figure.querySelectorAll('[class]')].flatMap((el) => [...el.classList]));
      expect([...figure.classList].filter((name) => inside.has(name))).toEqual([]);
      unmount();
    }
  });

  it('shows every chart of a section, and still shows the single chart a saved brief holds', () => {
    const brief: VisitBrief = {
      account: 'Acme Plant',
      custId: 7,
      customerType: null,
      playbook: null,
      job: null,
      header: [],
      sections: [
        { id: 'account', title: 'The account in one look', lines: ['Sales'], charts: [spark, strip] },
        { id: 'changed', title: 'What changed', lines: ['Pipe grew'], chart: bridge },
      ],
      toFindOut: [],
      asOf: '2026-11-01',
      partial: false,
    };
    render(<BriefCard brief={brief} />);
    expect(screen.getAllByRole('img').map((i) => i.getAttribute('aria-labelledby') && i.querySelector('title')?.textContent)).toEqual([
      spark.title,
      strip.title,
      bridge.title,
    ]);
  });
});
