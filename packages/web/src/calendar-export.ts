import { Capacitor } from '@capacitor/core';
import type { CalendarDraft } from '@nudge/shared';
import { calendarWall } from './calendar-api';

export function calendarExport(draft: CalendarDraft, now = Date.now()) {
  if (
    !draft.title.trim() ||
    draft.title.length > 200 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(draft.date) ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(draft.time) ||
    !Number.isInteger(draft.durationMinutes) ||
    draft.durationMinutes < 5 ||
    draft.durationMinutes > 480 ||
    draft.description.length > 2000 ||
    draft.location.length > 300
  )
    throw new Error('Review the title, date, time and duration before adding this event.');
  const naive = Date.parse(`${draft.date}T${draft.time}:00Z`);
  if (!Number.isFinite(naive) || new Date(naive).toISOString().slice(0, 10) !== draft.date) throw new Error('Choose a valid date.');
  try {
    new Intl.DateTimeFormat('en', { timeZone: draft.timeZone }).format();
  } catch {
    throw new Error('Choose a valid timezone, such as America/Chicago.');
  }
  const matches: number[] = [];
  for (let offset = -14 * 60; offset <= 14 * 60; offset += 15) {
    const at = naive + offset * 60000;
    const wall = calendarWall(new Date(at).toISOString(), draft.timeZone);
    if (wall.date === draft.date && wall.time === draft.time) matches.push(at);
  }
  if (matches.length !== 1) throw new Error('That time is ambiguous or does not exist because the clocks change. Choose another time.');
  if (matches[0] <= now) throw new Error('Choose a date and time in the future.');
  const start = new Date(matches[0]).toISOString();
  const end = new Date(matches[0] + draft.durationMinutes * 60000).toISOString();
  const stamp = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  // Use the Microsoft 365 web host and its primary-mailbox calendar route directly.
  const outlook = new URL('https://outlook.cloud.microsoft/calendar/0/deeplink/compose');
  outlook.search = new URLSearchParams({
    path: '/calendar/action/compose',
    rru: 'addevent',
    subject: draft.title,
    startdt: start,
    enddt: end,
    allday: 'false',
    body: draft.description,
    location: draft.location,
  }).toString();
  const google = new URL('https://calendar.google.com/calendar/render');
  google.search = new URLSearchParams({
    action: 'TEMPLATE',
    text: draft.title,
    dates: `${stamp(start)}/${stamp(end)}`,
    ctz: draft.timeZone,
    details: draft.description,
    location: draft.location,
  }).toString();
  // the RFC 5545 TEXT escaping stops a note from injecting more properties or events
  const escape = (value: string) =>
    value
      .replace(/\\/g, '\\\\')
      .replace(/\r\n|\r|\n/g, '\\n')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,');
  const fold = (line: string) => {
    const lines: string[] = [];
    let current = '';
    let bytes = 0;
    for (const char of line) {
      const size = new TextEncoder().encode(char).length;
      if (bytes + size > 75) {
        lines.push(current);
        current = ' ';
        bytes = 1;
      }
      current += char;
      bytes += size;
    }
    return [...lines, current].join('\r\n');
  };
  const ics =
    [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Nudge//Calendar//EN',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      `UID:${escape(draft.id)}@nudge`,
      `DTSTAMP:${stamp(new Date(now).toISOString())}`,
      `DTSTART:${stamp(start)}`,
      `DTEND:${stamp(end)}`,
      `SUMMARY:${escape(draft.title)}`,
      `DESCRIPTION:${escape(draft.description)}`,
      `LOCATION:${escape(draft.location)}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ]
      .map(fold)
      .join('\r\n') + '\r\n';
  return { outlook: outlook.href, google: google.href, ics, start, end };
}

export async function downloadCalendar(ics: string) {
  const file = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  // the phone app's web view does not save browser downloads, so it uses the save and share sheet
  if (Capacitor.isNativePlatform()) {
    const { shareFile } = await import('./native-files');
    return shareFile(file, 'nudge-follow-up.ics', 'calendar file');
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'nudge-follow-up.ics';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded' as const;
}
