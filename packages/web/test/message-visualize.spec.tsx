// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { AnswerChart } from '@nudge/shared';
import { Message } from '../src/message';
import type { DisplayMessage } from '../src/message';

afterEach(cleanup);
const chart: AnswerChart = {
  kind: 'bar',
  title: 'First account',
  measure: 'Sales',
  unit: 'money',
  period: 'Purchase period',
  source: 'Ledger',
  asOf: '2026-01-31',
  partial: false,
  points: [
    { label: 'A', value: 100, display: '$100' },
    { label: 'B', value: 50, display: '$50' },
  ],
};
const message: DisplayMessage = {
  role: 'assistant',
  text: 'The results.',
  outcome: 'answered',
  correlationId: 'answer',
  availableChart: chart,
};
const props = { token: 'token', onAsk: vi.fn() };

describe('Visualize on a response', () => {
  it('keeps Copy and expands only the selected answer', () => {
    const { container } = render(
      <>
        <Message {...props} message={message} />
        <Message {...props} message={{ ...message, availableChart: { ...chart, title: 'Second account' } }} />
      </>,
    );
    expect(screen.queryByRole('button', { name: /^(read aloud|helpful|not helpful)$/i })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Copy' })).toHaveLength(2);
    expect(screen.queryByRole('img')).toBeNull();
    const first = within(container.children[0] as HTMLElement);
    const second = within(container.children[1] as HTMLElement);
    fireEvent.click(first.getByRole('button', { name: 'Visualize' }));
    expect(first.getByRole('img', { name: 'First account' })).toBeTruthy();
    expect(second.queryByRole('img')).toBeNull();
    expect(first.getByRole('button', { name: 'Hide visual' }).getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(first.getByRole('button', { name: 'Hide visual' }));
    expect(first.queryByRole('img')).toBeNull();
  });

  it.each([
    { ...message, availableChart: undefined },
    { ...message, streaming: true },
    { ...message, outcome: 'stopped' as const },
    { ...message, availableChart: { ...chart, points: [] } },
  ])('does not show an unusable or unfinished visualization action', (m) => {
    render(<Message {...props} message={m} />);
    expect(screen.queryByRole('button', { name: 'Visualize' })).toBeNull();
  });

  it('keeps explicitly requested charts visible without another Visualize button', () => {
    render(<Message {...props} message={{ ...message, chart }} />);
    expect(screen.getByRole('img', { name: chart.title })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Visualize' })).toBeNull();
  });

  it('does not carry an expanded chart into an edited answer', () => {
    const view = render(<Message {...props} message={message} />);
    fireEvent.click(screen.getByRole('button', { name: 'Visualize' }));
    view.rerender(<Message {...props} message={{ ...message, availableChart: { ...chart, title: 'Corrected account' } }} />);
    expect(screen.queryByRole('img')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Visualize' }));
    expect(screen.getByRole('img', { name: 'Corrected account' })).toBeTruthy();
  });
});
