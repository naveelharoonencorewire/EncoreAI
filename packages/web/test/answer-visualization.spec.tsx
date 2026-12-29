// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AnswerChart } from '@nudge/shared';
import { AnswerVisualization } from '../src/answer-visualization';
import { Message } from '../src/message';
import { chartSvg } from '../src/chart-export';

afterEach(cleanup);
const chart: AnswerChart = {
  kind: 'bar',
  title: 'Sales by product',
  measure: 'Sales',
  unit: 'money',
  period: 'January 2026',
  source: 'Invoice ledger',
  asOf: '2026-01-31',
  partial: true,
  points: [
    { label: 'Lighting', value: 100, display: '$100' },
    { label: 'Returns', value: -25, display: '-$25' },
  ],
};

describe('answer visualizations', () => {
  it.each(['line', 'bar'] as const)('renders and exports a flat-zero %s chart with finite geometry', (kind) => {
    const zero = { ...chart, kind, points: chart.points.map((p) => ({ ...p, value: 0, display: '$0' })) };
    const { container } = render(<AnswerVisualization chart={zero} />);
    expect(screen.getByRole('img')).toBeTruthy();
    expect(container.querySelector('svg')?.outerHTML).not.toMatch(/NaN|Infinity/);
    expect(chartSvg(zero).svg).not.toMatch(/NaN|Infinity/);
    expect(chartSvg(zero).svg).toContain('$0');
  });
  it('renders pie slices with exact values and shares', () => {
    const { container } = render(
      <AnswerVisualization
        chart={{
          ...chart,
          kind: 'pie',
          points: [
            { label: 'January', value: 25, display: '$25' },
            { label: 'February', value: 75, display: '$75' },
          ],
        }}
      />,
    );
    expect(container.querySelectorAll('path.chart-slice')).toHaveLength(2);
    expect(screen.getByText('$25 · 25%')).toBeTruthy();
    expect(screen.getByText('$75 · 75%')).toBeTruthy();
    expect(container.querySelector('polyline')).toBeNull();
    expect(screen.getByRole('img')).toBeTruthy();
  });
  it('draws a full circle for one nonzero month and retains zeros in the legend and table', () => {
    const { container } = render(
      <AnswerVisualization
        chart={{
          ...chart,
          kind: 'pie',
          points: [
            { label: 'January', value: 0, display: '$0' },
            { label: 'February', value: 145, display: '$145' },
          ],
        }}
      />,
    );
    expect(container.querySelectorAll('circle.chart-slice')).toHaveLength(1);
    expect(screen.getByText('$145 · 100%')).toBeTruthy();
    expect(screen.getByText('$0 · 0%')).toBeTruthy();
    fireEvent.click(screen.getByText('View chart data'));
    expect(screen.getByRole('cell', { name: '$0' })).toBeTruthy();
  });
  it('keeps pie geometry finite for very large values', () => {
    const { container } = render(
      <AnswerVisualization
        chart={{
          ...chart,
          kind: 'pie',
          points: [
            { label: 'A', value: Number.MAX_VALUE, display: 'Large A' },
            { label: 'B', value: Number.MAX_VALUE, display: 'Large B' },
          ],
        }}
      />,
    );
    for (const path of container.querySelectorAll('path')) expect(path.getAttribute('d')).not.toMatch(/NaN|Infinity/);
  });
  it('does not render a saved pie with negative values', () => {
    const { container } = render(<AnswerVisualization chart={{ ...chart, kind: 'pie' }} />);
    expect(container.childElementCount).toBe(0);
  });
  it('renders a labelled chart, exact data table and source/coverage notes', () => {
    render(<AnswerVisualization chart={chart} />);
    expect(screen.getByRole('img', { name: chart.title })).toBeTruthy();
    expect(screen.getByText(/not the complete dataset/)).toBeTruthy();
    expect(screen.getByText(/Invoice ledger/)).toBeTruthy();
    fireEvent.click(screen.getByText('View chart data'));
    expect(screen.getByRole('table')).toBeTruthy();
    expect(screen.getByRole('cell', { name: '-$25' })).toBeTruthy();
  });
  it('draws positive and negative bars from the zero line out to opposite sides', () => {
    const { container } = render(<AnswerVisualization chart={chart} />);
    const zero = Number(container.querySelector('.chart-zero')!.getAttribute('x1'));
    const ends = [...container.querySelectorAll('path.chart-bar')].map((bar) => {
      const [, start, end] = /^M ([\d.]+) [\d.]+ H ([\d.]+)/.exec(bar.getAttribute('d') ?? '') ?? [];
      return { start: Number(start), end: Number(end) };
    });
    expect(ends).toHaveLength(2);
    for (const e of ends) expect(e.start).toBe(zero);
    expect(ends[0].end).toBeGreaterThan(zero);
    expect(ends[1].end).toBeLessThan(zero);
    expect(container.querySelector('path.chart-bar.negative')).toBeTruthy();
  });
  it('shows the value and its label on focus and on hover, and hides it after', () => {
    const { container } = render(<AnswerVisualization chart={chart} />);
    const marks = container.querySelectorAll('.chart-mark');
    expect(marks).toHaveLength(2);
    fireEvent.focus(marks[1]);
    const tip = container.querySelector('.chart-tip');
    expect(tip?.querySelector('strong')?.textContent).toBe('-$25');
    expect(tip?.textContent).toContain('Returns');
    fireEvent.blur(marks[1]);
    expect(container.querySelector('.chart-tip')).toBeNull();
    fireEvent.pointerEnter(marks[0]);
    expect(container.querySelector('.chart-tip strong')?.textContent).toBe('$100');
  });
  it('labels axis ticks with clean steps', () => {
    const { container } = render(
      <AnswerVisualization
        chart={{
          ...chart,
          points: [
            { label: 'A', value: 37_000, display: '$37,000' },
            { label: 'B', value: 12_500, display: '$12,500' },
          ],
        }}
      />,
    );
    expect([...container.querySelectorAll('.chart-grid text')].map((t) => t.textContent)).toEqual(['$0', '$10K', '$20K', '$30K', '$40K']);
  });
  it('colours slices in the fixed slot order and folds a ninth into one neutral slice', () => {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct'];
    const { container } = render(
      <AnswerVisualization
        chart={{ ...chart, kind: 'pie', points: months.map((label, i) => ({ label, value: i + 1, display: `$${i + 1}` })) }}
      />,
    );
    const slices = [...container.querySelectorAll('.chart-slice')];
    expect(slices).toHaveLength(8);
    expect(slices[0].classList.contains('slot-1')).toBe(true);
    expect(slices[6].classList.contains('slot-7')).toBe(true);
    expect(slices[7].classList.contains('slot-rest')).toBe(true);
    expect(slices[7].getAttribute('aria-label')).toMatch(/^3 more: Aug, Sep, Oct: /);
    expect(container.querySelectorAll('.chart-pie-legend li')).toHaveLength(10);
    expect(container.querySelectorAll('.chart-pie-swatch.slot-rest')).toHaveLength(3);
  });
  it('renders a line with the original point count, including zero', () => {
    const { container } = render(
      <AnswerVisualization
        chart={{
          ...chart,
          kind: 'line',
          points: [
            { label: 'January', value: 0, display: '$0' },
            { label: 'February', value: 100, display: '$100' },
          ],
        }}
      />,
    );
    expect(container.querySelectorAll('.chart-mark')).toHaveLength(2);
    expect(container.querySelector('polyline')?.getAttribute('points')?.split(' ')).toHaveLength(2);
    expect(container.querySelector('polyline')?.getAttribute('points')).not.toMatch(/NaN|Infinity/);
    expect(container.querySelectorAll('circle.chart-dot')).toHaveLength(1);
    expect(container.querySelector('text.chart-value')?.textContent).toBe('$100');
  });
  it('omits invalid or uninformative data without breaking the answer', () => {
    const { container } = render(<AnswerVisualization chart={{ ...chart, points: [] }} />);
    expect(container.childElementCount).toBe(0);
  });
  it('shows charts only on completed assistant answers', () => {
    const props = { token: 'test', onAsk: vi.fn() };
    const { rerender } = render(<Message {...props} message={{ role: 'assistant', text: 'Sales figures', outcome: 'answered', chart }} />);
    expect(screen.getByRole('img')).toBeTruthy();
    rerender(<Message {...props} message={{ role: 'assistant', text: 'Still writing', streaming: true, chart }} />);
    expect(screen.queryByRole('img')).toBeNull();
    rerender(<Message {...props} message={{ role: 'user', text: 'Question', chart }} />);
    expect(screen.queryByRole('img')).toBeNull();
  });
});
