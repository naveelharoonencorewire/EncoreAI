// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Composer } from '../src/composer';
import type { ComposerProps } from '../src/composer';
import { Message } from '../src/message';
import { conversationDoc, conversationText } from '../src/chat-export';

afterEach(cleanup);
const props: ComposerProps = {
  live: false,
  voice: { state: 'idle', hint: 'Voice off', mode: null },
  onSay: vi.fn(),
  onToggleVoice: vi.fn(),
  onEndVoice: vi.fn(),
  onInterrupt: vi.fn(),
  onListenOnce: vi.fn(),
  onMute: vi.fn(),
  onPushBegin: vi.fn(),
  onPushEnd: vi.fn(),
  input: '',
  onInput: vi.fn(),
  busy: true,
  live: false,
  voice: { state: 'idle', mode: null, hint: 'Voice off' },
  onSend: vi.fn(),
  onSay: vi.fn(),
  onToggleVoice: vi.fn(),
  onEndVoice: vi.fn(),
  onInterrupt: vi.fn(),
  onListenOnce: vi.fn(),
  onMute: vi.fn(),
  onPushBegin: vi.fn(),
  onPushEnd: vi.fn(),
};

describe('typed Stop and Edit controls', () => {
  it('offers Stop while waiting even with an empty composer, then enables sending', () => {
    const stop = vi.fn();
    const send = vi.fn();
    const { rerender } = render(<Composer {...props} onStop={stop} onSend={send} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop answer' }));
    expect(stop).toHaveBeenCalledOnce();
    rerender(<Composer {...props} busy={false} input="Next question" onStop={stop} onSend={send} />);
    expect(screen.queryByRole('button', { name: 'Stop answer' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send', exact: true }));
    expect(send).toHaveBeenCalledWith('Next question', undefined);
  });

  it('lets the latest message be edited, cancelled, or saved', () => {
    const edit = vi.fn();
    render(<Message token="t" message={{ role: 'user', text: 'Old question' }} onAsk={vi.fn()} onEdit={edit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit message', exact: true }));
    expect(screen.queryByText('Old question', { selector: 'p' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit message', exact: true })).toBeNull();
    const field = screen.getByRole('textbox', { name: 'Edit your latest message' }) as HTMLTextAreaElement;
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe('Old question'.length);
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit your latest message' }), { target: { value: 'Discarded change' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Old question', { selector: 'p' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit message', exact: true }).querySelector('svg')).toBeTruthy();
    expect(edit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Edit message', exact: true }));
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Old question');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'New question' } });
    fireEvent.click(within(screen.getByRole('form', { name: 'Edit message' })).getByRole('button', { name: 'Send', exact: true }));
    expect(edit).toHaveBeenCalledExactlyOnceWith('New question');
  });

  it('hands focus back to the Edit button when an edit is cancelled or escaped', () => {
    render(<Message token="t" message={{ role: 'user', text: 'Old question' }} onAsk={vi.fn()} onEdit={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit message', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit message', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit message', exact: true }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Edit your latest message' }), { key: 'Escape' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit message', exact: true }));
  });

  it('marks a stopped answer in plain text, so opening a conversation announces none of them', () => {
    render(<Message token="t" message={{ role: 'assistant', text: 'Part of it', outcome: 'stopped' }} onAsk={vi.fn()} />);
    expect(screen.getByText('Stopped').getAttribute('role')).toBeNull();
  });

  it('does not show Edit without eligibility and marks even an empty stopped answer', () => {
    const { rerender } = render(<Message token="t" message={{ role: 'user', text: 'Earlier question' }} onAsk={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Edit message' })).toBeNull();
    rerender(<Message token="t" message={{ role: 'assistant', text: '', outcome: 'stopped' }} onAsk={vi.fn()} />);
    expect(screen.getByText('Stopped')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Read aloud' })).toBeNull();
  });

  it('preserves stopped labels in saved exports, including a stop before any text', () => {
    const messages = [{ role: 'assistant' as const, text: '', outcome: 'stopped' as const }];
    expect(conversationText(messages, null)).toContain('Stopped');
    expect(conversationDoc(messages, null).turns[0].meta).toContain('Stopped');
  });
});
