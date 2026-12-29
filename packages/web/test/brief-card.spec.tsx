// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BRIEF_QUESTIONS_NOTE, TO_FIND_OUT_HEADING } from '@nudge/shared';
import type { VisitBrief } from '@nudge/shared';
import { Message } from '../src/message';
import { BRIEF_PARTIAL_NOTE, visitBriefAsk } from '../src/brief-card';

afterEach(cleanup);

const brief: VisitBrief = {
  account: 'Williams Collective',
  custId: 7,
  customerType: 'Government',
  playbook: { label: 'government', provisional: true },
  job: null,
  header: ['Customer type: Government.', 'Selling angle: government (a first guess for this type, still to confirm).'],
  sections: [
    {
      id: 'account',
      title: 'The account in one look',
      lines: ['Sales in the last 12 months: $173,691, down 8.2% from $189,201 the 12 months before'],
      chart: {
        kind: 'line',
        title: 'Williams Collective · sales by quarter',
        measure: 'Sales',
        unit: 'money',
        period: 'Last 8 quarters',
        source: 'Invoice ledger',
        asOf: '2026-10-31',
        partial: false,
        points: [
          { label: 'Q1', value: 40000, display: '$40,000' },
          { label: 'Q2', value: 45000, display: '$45,000' },
        ],
      },
    },
    { id: 'changed', title: 'What changed', lines: [] },
    { id: 'ask', title: 'What to ask', lines: ['What happened to their lighting work?'] },
  ],
  toFindOut: ["The site's ZIP code, to look up utility incentives"],
  asOf: '2026-10-31',
  partial: true,
};

const props = { token: 'test', onAsk: vi.fn() };

describe('a visit brief on screen', () => {
  it('shows the header, each section with lines, its chart, what to find out and the note', () => {
    render(
      <Message {...props} message={{ role: 'assistant', text: '## Williams Collective - visit brief', outcome: 'answered', brief }} />,
    );
    expect(screen.getByRole('heading', { name: 'Williams Collective' })).toBeTruthy();
    expect(screen.getByText('Customer type: Government.')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'The account in one look' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'What changed' })).toBeNull();
    expect(screen.getByRole('img', { name: 'Williams Collective · sales by quarter' })).toBeTruthy();
    expect(screen.getByRole('region', { name: TO_FIND_OUT_HEADING })).toBeTruthy();
    expect(screen.getByText(BRIEF_QUESTIONS_NOTE)).toBeTruthy();
    expect(screen.getByText(BRIEF_PARTIAL_NOTE)).toBeTruthy();
    expect(screen.queryByText('## Williams Collective - visit brief')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Visit brief' })).toBeNull();
  });

  it('shows the card under what Live said when the brief was asked for out loud', () => {
    const said = "Here's your brief for Williams Collective.";
    render(
      <Message
        {...props}
        message={{
          role: 'assistant',
          text: '## Williams Collective - visit brief',
          outcome: 'answered',
          via: 'voice',
          liveTranscript: said,
          brief,
        }}
      />,
    );
    expect(screen.getByText(said)).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Williams Collective' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'The account in one look' })).toBeTruthy();
  });

  it('offers a visit brief under an answer about one account and hands on that account', () => {
    const onBrief = vi.fn();
    const account = { custId: 7, name: 'Adkins' };
    render(<Message {...props} onBrief={onBrief} message={{ role: 'assistant', text: 'Sales are up.', outcome: 'answered', account }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Visit brief' }));
    expect(onBrief).toHaveBeenCalledWith(account);
    expect(visitBriefAsk('Adkins')).toBe('Give me a visit brief for Adkins');
  });

  it('offers none where the answer names no account', () => {
    render(<Message {...props} onBrief={vi.fn()} message={{ role: 'assistant', text: 'Your book is growing.', outcome: 'answered' }} />);
    expect(screen.queryByRole('button', { name: 'Visit brief' })).toBeNull();
  });
});
