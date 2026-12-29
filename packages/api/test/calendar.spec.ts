import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asksToSchedule } from '@nudge/shared';
import { mentionsName, prepareDraft } from '../src/calendar/calendar-time';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-30T14:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('calendar proposals', () => {
  it('recognizes explicit scheduling without intercepting sales questions', () => {
    expect(asksToSchedule('Schedule a follow-up next Tuesday')).toBe(true);
    expect(asksToSchedule('schedual a call')).toBe(true);
    expect(asksToSchedule('Remind me tomorrow to call')).toBe(true);
    expect(asksToSchedule('What are their purchase orders?')).toBe(false);
  });
  it('prepares a suggestion without copying briefing figures', () => {
    const d = prepareDraft('Schedule a call next Tuesday afternoon', 'America/Chicago', 'Account A');
    expect(d).toMatchObject({ title: 'Follow-up call: Account A', date: '2026-11-03', time: '14:00', description: '' });
  });
  it('handles explicit clock times and durations', () => {
    expect(prepareDraft('book a call tomorrow at 3:15 pm for 45 minutes', 'America/Chicago')).toMatchObject({
      time: '15:15',
      durationMinutes: 45,
    });
  });
});

// "next Tuesday" is the Tuesday of the coming week, Monday to Sunday, and a bare "Tuesday" is the first one after today
describe('the day and time a draft is given', () => {
  const monday = new Date('2026-11-02T15:00:00Z');
  const day = (text: string, now?: Date) => prepareDraft(text, 'America/Chicago', undefined, now).date;

  it('reads a bare weekday as the first one after today', () => {
    expect(day('schedule a call Tuesday', monday)).toBe('2026-11-03');
    expect(day('schedule a call Monday', monday)).toBe('2026-11-09');
  });

  it('reads "next" as that day in the coming week', () => {
    expect(day('schedule a call next Tuesday', monday)).toBe('2026-11-10');
    expect(day('schedule a call next Friday', monday)).toBe('2026-11-13');
    expect(day('schedule a call next Tuesday')).toBe('2026-11-03');
    expect(day('schedule a call next Sunday')).toBe('2026-11-08');
  });

  it('starts the event the given time from now, and keeps its own length', () => {
    expect(prepareDraft('schedule a call in 2 hours', 'America/Chicago')).toMatchObject({
      date: '2026-10-30',
      time: '11:00',
      durationMinutes: 30,
    });
    expect(prepareDraft('book a 45 minute call in 90 minutes', 'America/Chicago')).toMatchObject({
      date: '2026-10-30',
      time: '10:30',
      durationMinutes: 45,
    });
  });
});

describe('mentionsName', () => {
  it('matches account names as whole words only', () => {
    expect(mentionsName('Schedule a test follow-up next Tuesday', 'UL')).toBe(false);
    expect(mentionsName('Schedule a call with UL tomorrow', 'UL')).toBe(true);
    expect(mentionsName('follow up with x-cel   tooling inc.', 'X-CEL TOOLING INC')).toBe(true);
    expect(mentionsName('book time with A.B. Supply', 'A.B. Supply')).toBe(true);
    expect(mentionsName('book time with ABX Supply', 'A.B. Supply')).toBe(false);
    expect(mentionsName('anything', '  ')).toBe(false);
  });
});
