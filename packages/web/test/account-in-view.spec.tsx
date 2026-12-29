// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { MessageResponse } from '@nudge/shared';
import App from '../src/App';
import { getSuggestions, listAccounts, sendStreamMessage, suggestAccounts } from '../src/api';
import { resumeSession, storedToken } from '../src/auth';
import type { SidebarProps } from '../src/sidebar';

// the account open in the Accounts list goes with the next question typed, once, and shows by the message box until then

vi.mock('../src/api', () => ({
  getSuggestions: vi.fn(),
  getThread: vi.fn(),
  getVoiceLab: vi.fn(async () => null),
  listAccounts: vi.fn(),
  sendStreamMessage: vi.fn(),
  stopMessage: vi.fn(),
  suggestAccounts: vi.fn(),
}));
vi.mock('../src/auth', async (original) => ({
  ...(await original<typeof import('../src/auth')>()),
  storedToken: vi.fn(),
  resumeSession: vi.fn(),
}));
const THREE_B = { id: '165216', name: '3B SUPPLY', accountNumber: '40142', customerType: null };
vi.mock('../src/sidebar', () => ({
  Sidebar: (p: SidebarProps) => (
    <>
      <button onClick={() => p.onViewAccount?.(THREE_B)}>Open 3B SUPPLY</button>
      <button onClick={() => p.onViewAccount?.(null)}>Close the row</button>
      <button onClick={p.onNew}>New chat</button>
    </>
  ),
}));
vi.mock('../src/mobile-lifecycle', () => ({ installMobileLifecycle: vi.fn(() => () => {}) }));
vi.mock('../src/update', () => ({ reloadForUpdate: vi.fn(), useUpdateReady: vi.fn(() => false) }));
vi.mock('../src/update-state', () => ({ saveUpdateState: vi.fn(async () => true), takeUpdateState: vi.fn(async () => null) }));
vi.mock('../src/realtime/speech', () => ({ cancelSpeech: vi.fn() }));

const answered = (text: string): MessageResponse => ({
  threadId: 'saved',
  userMessageId: crypto.randomUUID(),
  messageId: crypto.randomUUID(),
  outcome: 'answered',
  answer: { written: text, spoken: text, factualClaims: [], suggestedTalkingPoints: [] },
  clarificationQuestion: null,
  clarificationOptions: [],
  dataAsOf: null,
  spans: [],
  correlationId: 'correlation',
});

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(storedToken).mockResolvedValue('token');
  vi.mocked(resumeSession).mockResolvedValue({
    token: 'token',
    user: { displayName: 'Dana', accounts: 3, assigned: 3, categories: [], entity: null, otherEntities: [], maySwitchEntity: false },
  });
  vi.mocked(listAccounts).mockResolvedValue([]);
  vi.mocked(getSuggestions).mockResolvedValue(null);
  vi.mocked(suggestAccounts).mockResolvedValue([]);
  vi.mocked(sendStreamMessage).mockImplementation(async (_t, _s, _th, text) => answered(`Answer to ${text}`));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const type = async (text: string) => {
  fireEvent.change(screen.getByRole('combobox'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send', exact: true }));
  await screen.findByText(`Answer to ${text}`);
};
// the account sent with each question, by the position sendStreamMessage takes it in
const sentInView = () => vi.mocked(sendStreamMessage).mock.calls.map((c) => c[10]);
const chip = () => screen.queryByRole('button', { name: 'Stop asking about 3B SUPPLY' });

describe('the account open in the Accounts list', () => {
  it('shows by the message box and goes with the next question typed, then clears', async () => {
    render(<App />);
    await screen.findByRole('combobox');
    fireEvent.click(screen.getByRole('button', { name: 'Open 3B SUPPLY' }));
    expect(chip()?.textContent).toContain('About 3B SUPPLY · 40142');
    await type('Briefing');
    await type('graph it');
    expect(sentInView()).toEqual([165216, undefined]);
    expect(chip()).toBeNull();
  });

  it('is not sent once the chip is removed, the row is closed or a new conversation starts', async () => {
    render(<App />);
    await screen.findByRole('combobox');
    fireEvent.click(screen.getByRole('button', { name: 'Open 3B SUPPLY' }));
    fireEvent.click(chip()!);
    expect(chip()).toBeNull();
    await type('Briefing');
    fireEvent.click(screen.getByRole('button', { name: 'Open 3B SUPPLY' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close the row' }));
    expect(chip()).toBeNull();
    await type('Briefing again');
    fireEvent.click(screen.getByRole('button', { name: 'Open 3B SUPPLY' }));
    fireEvent.click(screen.getByRole('button', { name: 'New chat' }));
    await waitFor(() => expect(chip()).toBeNull());
    await type('Briefing once more');
    expect(sentInView()).toEqual([undefined, undefined, undefined]);
  });
});
