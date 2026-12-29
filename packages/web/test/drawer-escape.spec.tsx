// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Sidebar } from '../src/sidebar';
import type { SidebarProps } from '../src/sidebar';

vi.mock('../src/api', () => ({
  accountSearchContext: () => null,
  listThreads: vi.fn(async () => []),
  listThreadsElsewhere: vi.fn(async () => []),
  searchThreads: vi.fn(async () => ({ results: [], nextOffset: null })),
  searchAccounts: vi.fn(async () => ({ accounts: [], nextOffset: null })),
  listAccounts: vi.fn(async () => []),
  listEntities: vi.fn(async () => ({ entities: [] })),
}));

// one escape shuts the innermost layer, so a popover open inside the drawer closes and the drawer stays

function props(onClose: () => void): SidebarProps {
  return {
    session: {
      token: 't',
      user: {
        displayName: 'Dana Rep',
        accounts: 3,
        assigned: 3,
        categories: [],
        entity: null,
        otherEntities: [],
        maySwitchEntity: false,
      },
    } as unknown as SidebarProps['session'],
    open: true,
    modal: true,
    onClose,
    threadId: undefined,
    historyRefresh: 0,
    display: { theme: 'system', textSize: 100 },
    voice: { state: 'idle', mode: null, hint: 'Voice off' } as SidebarProps['voice'],
    onDisplay: vi.fn(),
    onNew: vi.fn(),
    onAsk: vi.fn(),
    onOpenThread: vi.fn(),
    onSwitched: vi.fn(),
    onDevSwitch: vi.fn(),
    onSignOut: vi.fn(),
  };
}

afterEach(() => cleanup());

describe('escape in the drawer', () => {
  it('shuts the display popover alone and gives focus back to its button', async () => {
    const onClose = vi.fn();
    render(<Sidebar {...props(onClose)} />);
    const button = screen.getByRole('button', { name: /Display/ });
    await act(async () => fireEvent.click(button));
    expect(screen.getByRole('dialog', { name: 'Display settings' })).toBeTruthy();
    await act(async () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' }));
    expect(screen.queryByRole('dialog', { name: 'Display settings' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button);
  });

  it('shuts the drawer on the next escape', async () => {
    const onClose = vi.fn();
    render(<Sidebar {...props(onClose)} />);
    await act(async () => fireEvent.keyDown(document.body, { key: 'Escape' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
