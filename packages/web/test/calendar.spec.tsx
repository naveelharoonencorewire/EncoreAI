// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { CalendarDraft } from '@nudge/shared';
import { ScheduleCard } from '../src/schedule-card';

const draft: CalendarDraft = {
  id: 'test-proposal-12345',
  title: 'Follow-up: Account A',
  date: '2026-11-03',
  time: '10:00',
  durationMinutes: 30,
  timeZone: 'America/Chicago',
  location: '',
  description: '',
};
const savedFile = async () => (vi.mocked(URL.createObjectURL).mock.lastCall![0] as Blob).text();
const timeControl = () => screen.getByRole('button', { name: /^Time / });
const chooseHour = (hour: number) => {
  fireEvent.click(timeControl());
  const picker = within(screen.getByRole('dialog', { name: 'Select time' }));
  fireEvent.click(picker.getByRole('button', { name: String(hour), exact: true }));
  return picker;
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-02T15:00:00Z'));
  localStorage.clear();
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('schedule card', () => {
  it('opens the Outlook web draft and offers an import when the web draft does not open', async () => {
    render(<ScheduleCard draft={draft} locale="en-US" />);
    expect(screen.getByText('Follow-up: Account A')).toBeTruthy();
    // the range is joined with a word, since Intl puts a dash between the two times
    expect(screen.getByText(/^Tue, Nov 3 · 10:00\sAM to 10:30\sAM CST$/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Time / })).toBeNull();
    const outlook = screen.getByRole('link', { name: 'Open in Outlook on the web' });
    expect(new URL(outlook.getAttribute('href')!).searchParams.get('subject')).toBe(draft.title);
    expect(screen.queryByRole('link', { name: 'Add to Google Calendar' })).toBeNull();
    fireEvent.click(outlook);
    expect(screen.getByRole('status').textContent).toContain('If you land in your inbox');
    fireEvent.click(screen.getByRole('button', { name: 'Download calendar file for Outlook' }));
    expect((await screen.findByText(/Upload from file/)).textContent).toContain('select Import');
    expect(await savedFile()).toContain('SUMMARY:Follow-up: Account A');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('remembers another calendar choice and refreshes the link after an edit', () => {
    render(<ScheduleCard draft={draft} />);
    fireEvent.click(screen.getByRole('button', { name: 'Calendar options' }));
    fireEvent.click(screen.getByLabelText('Google Calendar'));
    expect(localStorage.getItem('nudge.calendar-app')).toBe('google');
    expect(screen.queryByRole('link', { name: 'Open in Outlook on the web' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(chooseHour(11).getByRole('button', { name: 'Set time' }));
    const google = screen.getByRole('link', { name: 'Add to Google Calendar' });
    expect(new URL(google.getAttribute('href')!).searchParams.get('dates')).toContain('170000Z');
  });
  it('selects an exact minute on the clock and discards changes on cancel', () => {
    render(<ScheduleCard draft={{ ...draft, time: '09:03' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(timeControl().textContent).toContain('9:03 AM');
    fireEvent.click(chooseHour(12).getByRole('button', { name: 'Cancel' }));
    expect(timeControl().textContent).toContain('9:03 AM');
    const picker = chooseHour(12);
    fireEvent.click(picker.getByRole('button', { name: 'PM' }));
    fireEvent.click(picker.getByRole('button', { name: '05', exact: true }));
    fireEvent.click(picker.getByRole('button', { name: 'Add one minute' }));
    fireEvent.click(picker.getByRole('button', { name: 'Add one minute' }));
    fireEvent.click(picker.getByRole('button', { name: 'Set time' }));
    expect(timeControl().textContent).toContain('12:07 PM');
    const outlook = screen.getByRole('link', { name: 'Open in Outlook on the web' });
    expect(new URL(outlook.getAttribute('href')!).searchParams.get('startdt')).toBe('2026-11-03T18:07:00.000Z');
  });
  it('downloads edited details for Outlook desktop without opening a web tab', async () => {
    render(<ScheduleCard draft={draft} />);
    fireEvent.click(screen.getByRole('button', { name: 'Calendar options' }));
    fireEvent.click(screen.getByLabelText('Outlook desktop or another calendar app (.ics)'));
    expect(localStorage.getItem('nudge.calendar-app')).toBe('file');
    expect(screen.queryByRole('link', { name: 'Open in Outlook on the web' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(chooseHour(11).getByRole('button', { name: 'Set time' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download calendar file' }));
    expect((await screen.findByRole('status')).textContent).toContain('Open or import it in your calendar app');
    expect(await savedFile()).toContain('DTSTART:20261103T170000Z');
  });
  it.each(['outlook', 'google', 'file'])('rechecks an open card before handing off to %s', (app) => {
    localStorage.setItem('nudge.calendar-app', app);
    render(<ScheduleCard draft={draft} />);
    vi.mocked(Date.now).mockReturnValue(Date.parse('2026-11-03T17:00:00Z'));
    const label = app === 'outlook' ? 'Open in Outlook on the web' : app === 'google' ? 'Add to Google Calendar' : 'Download calendar file';
    const allowed = fireEvent.click(screen.getByRole(app === 'file' ? 'button' : 'link', { name: label }));
    if (app !== 'file') expect(allowed).toBe(false);
    expect(screen.getByRole('alert').textContent).toContain('future');
    expect(timeControl()).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('opens the details when the event cannot be added as entered', () => {
    render(<ScheduleCard draft={{ ...draft, date: '2020-01-01' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open in Outlook on the web' }));
    expect(screen.getByRole('alert').textContent).toContain('future');
    expect(timeControl()).toBeTruthy();
  });
  it('offers no calendar connection', () => {
    render(<ScheduleCard draft={draft} />);
    expect(screen.queryByText(/Check availability|Connect/)).toBeNull();
  });
});
