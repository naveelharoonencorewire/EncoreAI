import { randomUUID } from 'node:crypto';
import type { CalendarDraft } from '@nudge/shared';

export function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone }).format();
    return typeof zone === 'string' && zone.length < 100;
  } catch {
    return false;
  }
}
export function wallParts(date: Date, zone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (key: string) => parts.find((p) => p.type === key)!.value;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

// whole-word match, so a short account name like "UL" is not found inside "schedule"
export function mentionsName(text: string, name: string): boolean {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  const pattern = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  return new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

export function prepareDraft(text: string, zone: string, accountName?: string, now = new Date()): CalendarDraft {
  zone = validZone(zone) ? zone : 'UTC';
  const wall = wallParts(now, zone);
  const day = new Date(`${wall.date}T12:00:00Z`);
  const explicit = /\b(\d{4}-\d{2}-\d{2})\b/.exec(text)?.[1];
  const weekday = /\b(next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i.exec(text);
  if (/\btomorrow\b/i.test(text)) day.setUTCDate(day.getUTCDate() + 1);
  else if (weekday) {
    const target = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(weekday[2].toLowerCase());
    // "next Tuesday" is the Tuesday of the coming Monday to Sunday week, and a bare "Tuesday" the first one after today
    const ahead = weekday[1] ? 7 - ((day.getUTCDay() + 6) % 7) + ((target + 6) % 7) : (target - day.getUTCDay() + 7) % 7 || 7;
    day.setUTCDate(day.getUTCDate() + ahead);
  } else if (!/\btoday\b/i.test(text)) day.setUTCDate(day.getUTCDate() + 1);
  // "in 2 hours" is when the event starts, so it sets the day and the time and is never read as the length
  const offset = /\bin\s+(\d{1,3})\s*(minutes?|mins?|hours?|hrs?)\b/i.exec(text);
  const startsAt = offset
    ? wallParts(new Date(now.getTime() + Number(offset[1]) * (/^(hour|hr)/i.test(offset[2]) ? 3_600_000 : 60_000)), zone)
    : null;
  const rest = offset ? text.replace(offset[0], ' ') : text;
  const clock = /\b(?:at\s+)?(\d{1,2})(?::([0-5]\d))?\s*(am|pm)\b/i.exec(text);
  const military = /\b([01]\d|2[0-3]):([0-5]\d)\b/.exec(text);
  let time = /\bafternoon\b/i.test(text) ? '14:00' : '09:00';
  if (clock && Number(clock[1]) >= 1 && Number(clock[1]) <= 12)
    time = `${String((Number(clock[1]) % 12) + (clock[3].toLowerCase() === 'pm' ? 12 : 0)).padStart(2, '0')}:${clock[2] ?? '00'}`;
  else if (military) time = `${military[1]}:${military[2]}`;
  const duration = /\b(\d{1,3})\s*(minutes?|mins?|hours?|hrs?)\b/i.exec(rest);
  const minutes = duration ? Number(duration[1]) * (/^(hour|hr)/i.test(duration[2]) ? 60 : 1) : 30;
  return {
    id: randomUUID(),
    title: `${/\bvisit\b/i.test(text) ? 'Account visit' : /\bcall\b/i.test(text) ? 'Follow-up call' : 'Follow-up'}${accountName ? `: ${accountName}` : ''}`,
    date: startsAt?.date ?? (explicit || day.toISOString().slice(0, 10)),
    time: startsAt?.time ?? time,
    durationMinutes: Math.min(480, Math.max(5, minutes)),
    timeZone: zone,
    location: '',
    description: '',
    ...(accountName ? { accountName } : {}),
  };
}
