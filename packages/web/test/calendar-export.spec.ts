// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CalendarDraft } from '@nudge/shared';
import { calendarExport, downloadCalendar } from '../src/calendar-export';

const device = vi.hoisted(() => ({ native: false, share: vi.fn() }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => device.native } }));
vi.mock('../src/native-files', () => ({ shareFile: device.share }));

const draft: CalendarDraft = {
  id: 'export-test-123456',
  title: 'Follow-up: A & B',
  date: '2026-11-03',
  time: '10:00',
  durationMinutes: 30,
  timeZone: 'America/Chicago',
  description: 'Review orders, pricing; and next steps.\nBring notes.',
  location: 'Office 1',
};
const now = Date.parse('2026-10-30T12:00:00Z');

afterEach(() => {
  device.native = false;
  device.share.mockReset();
});

describe('calendar exports without a connection', () => {
  it('uses the save and share sheet in the phone app', async () => {
    device.native = true;
    device.share.mockResolvedValue('shared');
    expect(await downloadCalendar('BEGIN:VCALENDAR')).toBe('shared');
    expect(device.share).toHaveBeenCalledWith(expect.any(Blob), 'nudge-follow-up.ics', 'calendar file');
  });
  it('converts reviewed wall times to UTC across DST and encodes provider links', () => {
    const result = calendarExport(draft, now);
    expect(result.start).toBe('2026-11-03T16:00:00.000Z');
    expect(result.end).toBe('2026-11-03T16:30:00.000Z');
    const outlook = new URL(result.outlook);
    expect(outlook.origin).toBe('https://outlook.cloud.microsoft');
    expect(outlook.pathname).toBe('/calendar/0/deeplink/compose');
    expect(outlook.searchParams.get('subject')).toBe(draft.title);
    expect(outlook.searchParams.get('startdt')).toBe(result.start);
    expect(outlook.searchParams.get('enddt')).toBe(result.end);
    expect(outlook.searchParams.get('allday')).toBe('false');
    expect(outlook.searchParams.get('body')).toBe(draft.description);
    const google = new URL(result.google);
    expect(google.searchParams.get('dates')).toBe('20261103T160000Z/20261103T163000Z');
    expect(google.searchParams.get('ctz')).toBe('America/Chicago');
    expect(calendarExport({ ...draft, date: '2026-10-31' }, now).start).toBe('2026-10-31T15:00:00.000Z');
  });
  it('rejects invalid inputs and nonexistent or ambiguous DST times', () => {
    expect(() => calendarExport({ ...draft, date: '2026-02-30' }, now)).toThrow(/valid date/);
    expect(() => calendarExport({ ...draft, timeZone: 'bad' }, now)).toThrow(/timezone/);
    expect(() => calendarExport({ ...draft, date: '2026-10-29' }, now)).toThrow(/future/);
    expect(() => calendarExport({ ...draft, date: '2026-11-01', time: '01:30' }, now)).toThrow(/clocks change/);
    expect(() => calendarExport({ ...draft, date: '2027-03-14', time: '02:30' }, now)).toThrow(/clocks change/);
    expect(() => calendarExport({ ...draft, durationMinutes: -30 }, now)).toThrow(/duration/);
    expect(() => calendarExport({ ...draft, title: '  ' }, now)).toThrow(/title/);
  });
  it('creates a portable UTC calendar file, escapes content, and folds Unicode lines at 75 bytes', () => {
    const result = calendarExport(
      { ...draft, title: '\u{1F600}'.repeat(80), description: 'Note\r\nEND:VEVENT\r\nBEGIN:VEVENT\nA;B,C\\D' },
      now,
    );
    const unfolded = result.ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('DTSTART:20261103T160000Z\r\nDTEND:20261103T163000Z');
    expect(unfolded).toContain('DESCRIPTION:Note\\nEND:VEVENT\\nBEGIN:VEVENT\\nA\\;B\\,C\\\\D');
    expect(unfolded.match(/^BEGIN:VEVENT\r?$/gm)).toHaveLength(1);
    expect(unfolded).not.toMatch(/ATTENDEE|ORGANIZER|METHOD:REQUEST/);
    expect(unfolded).toContain(`UID:${draft.id}@nudge`);
    for (const line of result.ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});
