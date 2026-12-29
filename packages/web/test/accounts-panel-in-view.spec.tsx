// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AccountSearchListing } from '@nudge/shared';
import { AccountsPanel } from '../src/accounts-panel';

const AMADA: AccountSearchListing = { id: '4272', name: 'AMADA MARVEL INC', accountNumber: '4272', customerType: 'OEM' };

vi.mock('../src/api', () => ({
  searchAccounts: vi.fn(async () => ({ accounts: [AMADA], totalAccounts: 1, nextOffset: null })),
}));

afterEach(cleanup);

const row = async (): Promise<HTMLElement> => screen.findByRole('button', { name: /AMADA MARVEL INC/ });

describe('an open row in the Accounts list', () => {
  it('closes on a click while its account is the one in view', async () => {
    const onView = vi.fn();
    render(<AccountsPanel token="t" onAsk={() => {}} onView={onView} inViewId={AMADA.id} />);
    fireEvent.click(await row());
    fireEvent.click(await row());
    expect(onView).toHaveBeenLastCalledWith(null);
  });

  it('puts its account back in view on one click once the chip has cleared, and stays open', async () => {
    const onView = vi.fn();
    const { rerender } = render(<AccountsPanel token="t" onAsk={() => {}} onView={onView} inViewId={null} />);
    fireEvent.click(await row());
    expect(onView).toHaveBeenLastCalledWith(AMADA);
    // a new conversation clears the chip and leaves the row open
    rerender(<AccountsPanel token="t" onAsk={() => {}} onView={onView} inViewId={null} />);
    fireEvent.click(await row());
    expect(onView).toHaveBeenLastCalledWith(AMADA);
    expect((await row()).getAttribute('aria-expanded')).toBe('true');
  });
});
