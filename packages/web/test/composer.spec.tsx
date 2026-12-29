// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Composer } from '../src/composer';
import type { ComposerProps } from '../src/composer';
import { suggestAccounts } from '../src/api';

vi.mock('../src/api', () => ({ suggestAccounts: vi.fn() }));
const accounts = [
  { custId: 1, name: 'Williams Collective', accountNumber: 'W-1', customerType: 'Government' },
  { custId: 165, name: 'Williams Partners', accountNumber: 'W-2', customerType: 'Contractor' },
];
const send = vi.fn();
const say = vi.fn();

function Harness(extra: Partial<ComposerProps> = {}) {
  const [input, onInput] = useState('');
  return (
    <Composer
      input={input}
      onInput={onInput}
      busy={false}
      onSend={send}
      accountToken="distributor-A"
      live={false}
      voice={{ state: 'idle', hint: 'Voice off', mode: null }}
      onSay={say}
      onToggleVoice={vi.fn()}
      onEndVoice={vi.fn()}
      onInterrupt={vi.fn()}
      onListenOnce={vi.fn()}
      onMute={vi.fn()}
      onPushBegin={vi.fn()}
      onPushEnd={vi.fn()}
      {...extra}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(suggestAccounts).mockResolvedValue(accounts);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const box = () => screen.getByRole('combobox');
async function suggest(text = 'Brief @Wil') {
  const user = userEvent.setup();
  await user.type(box(), text);
  await screen.findByRole('option', { name: /Williams Collective/ });
  return user;
}

describe('account selection in the question composer', () => {
  it('supports keyboard selection without sending the question on the first Enter', async () => {
    render(<Harness />);
    const user = await suggest();
    await user.keyboard('{ArrowDown}{Enter}');
    expect((box() as HTMLTextAreaElement).value).toBe('Brief Williams Partners ');
    expect(send).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(send).toHaveBeenCalledWith('Brief Williams Partners ', [{ custId: 165, start: 6, end: 23 }]);
  });
  it('supports mouse selection, removable account chips and a normal send button', async () => {
    render(<Harness />);
    const user = await suggest();
    await user.click(screen.getByRole('button', { name: /Williams Collective.*W-1/ }));
    await user.click(screen.getByRole('button', { name: /Remove account selection/ }));
    await user.click(screen.getByRole('button', { name: 'Send', exact: true }));
    expect(send).toHaveBeenCalledWith('Brief Williams Collective ', undefined);
  });
  it('accepts with Tab and leaves Shift+Enter for multiline questions', async () => {
    render(<Harness />);
    const user = await suggest();
    await user.keyboard('{Tab}{Shift>}{Enter}{/Shift}');
    expect((box() as HTMLTextAreaElement).value).toContain('\n');
    expect(send).not.toHaveBeenCalled();
  });
  it('supports multiple account selections', async () => {
    render(<Harness />);
    const user = await suggest('Compare @Wil');
    await user.keyboard('{Tab}');
    await user.type(box(), 'with @Wil');
    await screen.findByRole('option', { name: /Williams Partners/ });
    await user.keyboard('{ArrowDown}{Enter}{Enter}');
    expect(send.mock.calls[0][1]).toEqual([
      { custId: 1, start: 8, end: 27 },
      { custId: 165, start: 33, end: 50 },
    ]);
  });
  it('keeps the cursor stable when typing before the next animation frame', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
    render(<Harness />);
    const user = await suggest('Compare @Wil');
    await user.keyboard('{Tab}');
    await user.type(box(), 'wi');
    act(() => {
      frames.splice(0).forEach((callback) => callback(0));
    });
    await user.keyboard('th @Wil');
    expect((box() as HTMLTextAreaElement).value).toBe('Compare Williams Collective with @Wil');
    await screen.findByRole('option', { name: /Williams Partners/ });
    await user.keyboard('{ArrowDown}{Enter}{Enter}');
    expect(send).toHaveBeenCalledWith('Compare Williams Collective with Williams Partners ', [
      { custId: 1, start: 8, end: 27 },
      { custId: 165, start: 33, end: 50 },
    ]);
  });
  it('plain words never open suggestions or search for accounts', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.type(box(), 'What is revenue for Williams');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(suggestAccounts).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(send).toHaveBeenCalledWith('What is revenue for Williams', undefined);
  });
  it('Escape closes suggestions and plain text sends normally', async () => {
    render(<Harness />);
    const user = await suggest();
    await user.keyboard('{Escape}{Enter}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(send).toHaveBeenCalledWith('Brief @Wil', undefined);
  });
  it('keeps suggestions open when the scroll container takes focus', async () => {
    render(<Harness />);
    const user = await suggest();
    const list = screen.getByRole('listbox');
    act(() => list.parentElement!.focus());
    expect(screen.getByRole('listbox')).toBe(list);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(box());
  });
  it('edits to a selected name remove its ID before sending', async () => {
    render(<Harness />);
    const user = await suggest();
    await user.keyboard('{Enter}');
    fireEvent.change(box(), { target: { value: 'Brief Williams Collectivx ', selectionStart: 26 } });
    await user.click(screen.getByRole('button', { name: 'Send', exact: true }));
    expect(send).toHaveBeenCalledWith('Brief Williams Collectivx ', undefined);
  });
  it('a failed search does not block typing or ordinary submission', async () => {
    vi.mocked(suggestAccounts).mockRejectedValue(new Error('offline'));
    render(<Harness />);
    const user = userEvent.setup();
    await user.type(box(), '@Wil');
    await screen.findByText(/Suggestions unavailable/);
    await user.keyboard('{Enter}');
    expect(send).toHaveBeenCalledWith('@Wil', undefined);
  });
  it('has an explicit empty state and does not trap Tab', async () => {
    vi.mocked(suggestAccounts).mockResolvedValue([]);
    render(<Harness />);
    const user = userEvent.setup();
    await user.type(box(), '@Nobody');
    await screen.findByText(/No matching accounts/);
    await user.tab();
    expect(document.activeElement).not.toBe(box());
  });
  it('does not send while busy, and leaves live voice submission on the existing path', async () => {
    const rendered = render(<Harness busy />);
    const user = userEvent.setup();
    await user.type(box(), 'hello{Enter}');
    expect(send).not.toHaveBeenCalled();
    expect(suggestAccounts).not.toHaveBeenCalled();
    rendered.rerender(<Harness live busy={false} voice={{ state: 'listening', mode: 'fake', hint: 'Listening' }} />);
    await user.keyboard('{Enter}');
    expect(say).toHaveBeenCalledWith('hello');
    expect(send).not.toHaveBeenCalled();
    expect(suggestAccounts).not.toHaveBeenCalled();
  });
  it('ignores composition Enter so IME text is not accidentally submitted', () => {
    render(<Harness />);
    fireEvent.change(box(), { target: { value: '你好' } });
    fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
    expect(send).not.toHaveBeenCalled();
  });
  it('clears selected IDs and stale suggestions when switching distributor tokens', async () => {
    const rendered = render(<Harness />);
    const user = await suggest();
    await user.keyboard('{Enter}');
    rendered.rerender(<Harness accountToken="distributor-B" />);
    expect(screen.queryByLabelText('Selected accounts')).toBeNull();
    await user.keyboard('{Enter}');
    expect(send).toHaveBeenCalledWith('Brief Williams Collective ', undefined);
  });
  it('aborts outdated searches and never displays late results for the previous query', async () => {
    let finish: (value: typeof accounts) => void = () => undefined;
    vi.mocked(suggestAccounts).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<Harness />);
    const user = userEvent.setup();
    await user.type(box(), '@Old');
    await waitFor(() => expect(suggestAccounts).toHaveBeenCalledTimes(1));
    const signal = vi.mocked(suggestAccounts).mock.calls[0][2];
    await user.clear(box());
    await user.type(box(), '@New');
    await screen.findByRole('option', { name: /Williams Collective/ });
    expect(signal.aborted).toBe(true);
    finish([{ ...accounts[0], name: 'Old account' }]);
    await waitFor(() => expect(screen.queryByText('Old account')).toBeNull());
  });
});
