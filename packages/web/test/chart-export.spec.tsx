// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AnswerChart } from '@nudge/shared';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { chartSvg } from '../src/chart-export';
import { conversationDoc, conversationText } from '../src/chat-export';
import { Message } from '../src/message';
import type { DisplayMessage } from '../src/message';

const chart: AnswerChart = {
  kind: 'line',
  title: 'Account A · sales by month',
  measure: 'Sales',
  unit: 'money',
  period: 'July to September 2026',
  source: 'Ledger',
  asOf: 'October 2026',
  partial: true,
  points: [
    { label: 'July', value: 0, display: '$0' },
    { label: 'August', value: 1222, display: '$1,222' },
    { label: 'September', value: 0, display: '$0' },
  ],
};
afterEach(cleanup);

describe('charts in saved transcripts', () => {
  it.each(['line', 'bar', 'pie'] as const)('reuses the displayed %s geometry in a self-contained export image', (kind) => {
    const { svg, width, height } = chartSvg({ ...chart, kind });
    const image = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(image.querySelector('parsererror')).toBeNull();
    expect(width).toBe(720);
    expect(height).toBeGreaterThan(0);
    expect(image.querySelector('style')?.textContent).toContain('#007f8b');
    if (kind !== 'line') for (const point of chart.points) expect(image.documentElement.textContent).toContain(point.display);
    if (kind === 'line') expect(image.querySelector('polyline')?.getAttribute('points')?.split(' ')).toHaveLength(chart.points.length);
    expect(image.querySelector(kind === 'line' ? 'polyline' : kind === 'bar' ? '.chart-bar' : '.chart-slice')).toBeTruthy();
  });

  it('keeps explicit charts and their exact values, units, periods, sources and partial labels', () => {
    const messages: DisplayMessage[] = [{ role: 'assistant', text: 'Here is the chart.', via: 'voice', chart }];
    expect(conversationDoc(messages, null).turns[0].chart).toEqual(chart);
    const text = conversationText(messages, null);
    for (const expected of [chart.title, chart.period, chart.source, chart.asOf, 'dollars', 'not the complete dataset', 'August: $1,222'])
      expect(text).toContain(expected);
  });

  it('exports a chart opened with Visualize and removes it when hidden', () => {
    let message: DisplayMessage = { role: 'assistant', text: 'The results.', availableChart: chart };
    expect(conversationDoc([message], null).turns[0].chart).toBeUndefined();
    render(
      <Message
        token="token"
        message={message}
        onAsk={vi.fn()}
        onVisualize={(visualized) => {
          message = { ...message, visualized };
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Visualize' }));
    expect(conversationDoc([message], null).turns[0].chart).toEqual(chart);
    fireEvent.click(screen.getByRole('button', { name: 'Hide visual' }));
    expect(conversationDoc([message], null).turns[0].chart).toBeUndefined();
  });

  it('does not export malformed or unfinished chart payloads', () => {
    for (const message of [
      { role: 'assistant' as const, text: 'Incomplete', chart: { ...chart, points: [] } },
      { role: 'assistant' as const, text: 'Stopped', chart, outcome: 'stopped' as const },
    ])
      expect(conversationDoc([message], null).turns[0].chart).toBeUndefined();
  });
});
