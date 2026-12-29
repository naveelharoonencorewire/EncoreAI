// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { HistoryPanel } from '../src/history-panel';
import { listThreads, searchThreads } from '../src/api';

vi.mock('../src/api', () => ({ listThreads: vi.fn(), searchThreads: vi.fn(), listThreadsElsewhere: vi.fn() }));
const summary = { id: 'one', title: 'Call preparation', createdAt: '2026-11-01T10:00:00Z', messageCount: 4 };
const result = { ...summary, excerpt: 'Williams gross margin increased.' };
const props = { token: 'token', current: undefined, refresh: 0, onOpen: vi.fn(), others: [] };
const tick = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(260);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(listThreads).mockResolvedValue([summary]);
  vi.mocked(searchThreads).mockResolvedValue({ results: [result], nextOffset: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('conversation search panel', () => {
  it('shows a failed load as an error with Try again, and never as no conversations', async () => {
    vi.mocked(listThreads).mockRejectedValueOnce(new Error('Could not load your conversations.'));
    render(<HistoryPanel {...props} />);
    await tick();
    expect(screen.getByRole('alert').textContent).toContain('Could not load your conversations.');
    expect(screen.queryByText(/will be listed here/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await tick();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Call preparation')).toBeTruthy();
  });

  it('debounces search, highlights an excerpt, and opens the selected conversation', async () => {
    render(<HistoryPanel {...props} />);
    await tick();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Williams margin' } });
    expect(searchThreads).not.toHaveBeenCalled();
    await tick();
    expect(searchThreads).toHaveBeenCalledWith('token', 'Williams margin', 0, expect.any(AbortSignal));
    expect(screen.getByText('Williams').tagName).toBe('MARK');
    expect(screen.getByText('margin').tagName).toBe('MARK');
    fireEvent.click(screen.getByRole('button', { name: /Call preparation/ }));
    expect(props.onOpen).toHaveBeenCalledWith('one');
  });

  it('loads another page and restores ordinary history when cleared', async () => {
    vi.mocked(searchThreads)
      .mockResolvedValueOnce({ results: [result], nextOffset: 20 })
      .mockResolvedValueOnce({ results: [{ ...result, id: 'two', title: 'Second chat' }], nextOffset: null });
    render(<HistoryPanel {...props} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Williams' } });
    await tick();
    fireEvent.click(screen.getByRole('button', { name: 'Show more results' }));
    await tick();
    expect(searchThreads).toHaveBeenLastCalledWith('token', 'Williams', 20, expect.any(AbortSignal));
    expect(screen.getByText('Second chat')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await tick();
    expect(screen.queryByText('Second chat')).toBeNull();
    expect(listThreads).toHaveBeenCalledWith('token');
  });

  it('ignores an old response after the query changes', async () => {
    let finish!: (page: { results: (typeof result)[]; nextOffset: null }) => void;
    vi.mocked(searchThreads).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<HistoryPanel {...props} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'old' } });
    await tick();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Williams' } });
    await tick();
    await act(async () => finish({ results: [{ ...result, title: 'Stale result' }], nextOffset: null }));
    expect(screen.queryByText('Stale result')).toBeNull();
    expect(screen.getByText('Call preparation')).toBeTruthy();
  });

  it('shows search errors with retry and distinguishes no results', async () => {
    vi.mocked(searchThreads)
      .mockRejectedValueOnce(new Error('Search unavailable'))
      .mockResolvedValueOnce({ results: [], nextOffset: null });
    render(<HistoryPanel {...props} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing' } });
    await tick();
    expect(screen.getByRole('alert').textContent).toContain('Search unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await tick();
    expect(screen.getByText(/No conversations match/)).toBeTruthy();
  });
});
