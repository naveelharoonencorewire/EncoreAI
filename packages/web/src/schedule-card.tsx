import { useState } from 'react';
import type { CalendarDraft } from '@nudge/shared';
import { AddToCalendar } from './calendar-export-actions';
import { calendarExport } from './calendar-export';
import { CalendarTimePicker } from './calendar-time-picker';

// the locale is the browser's unless one is given, which a test does so the text is the same on every machine
export function ScheduleCard({ draft: initial, locale }: { draft: CalendarDraft; locale?: string }) {
  const [draft, setDraft] = useState(initial);
  const [editing, setEditing] = useState(false);
  const edit = (next: Partial<CalendarDraft>) => setDraft((d) => ({ ...d, ...next, id: crypto.randomUUID() }));
  return (
    <section className="schedule-card" aria-label="Proposed calendar event">
      <div className="schedule-summary">
        <div>
          <strong>{draft.title.trim() || 'Untitled event'}</strong>
          <p>{describeWhen(draft, locale)}</p>
          {draft.location.trim() && <p>{draft.location}</p>}
        </div>
        <button type="button" className="calendar-link" aria-expanded={editing} onClick={() => setEditing((e) => !e)}>
          {editing ? 'Done' : 'Edit'}
        </button>
      </div>
      {editing && (
        <fieldset>
          <label>
            Title
            <input value={draft.title} maxLength={200} onChange={(e) => edit({ title: e.target.value })} />
          </label>
          <div className="calendar-fields">
            <label>
              Date
              <input type="date" value={draft.date} onChange={(e) => edit({ date: e.target.value })} />
            </label>
            <CalendarTimePicker time={draft.time} onChange={(time) => edit({ time })} />
          </div>
          <div className="calendar-fields">
            <label>
              Duration (minutes)
              <input
                type="number"
                min={5}
                max={480}
                value={draft.durationMinutes}
                onChange={(e) => edit({ durationMinutes: Number(e.target.value) })}
              />
            </label>
            <label>
              Timezone
              <input value={draft.timeZone} onChange={(e) => edit({ timeZone: e.target.value })} />
            </label>
          </div>
          <label>
            Location
            <input value={draft.location} maxLength={300} onChange={(e) => edit({ location: e.target.value })} />
          </label>
          <label>
            Calendar note (optional)
            <textarea value={draft.description} maxLength={2000} onChange={(e) => edit({ description: e.target.value })} />
          </label>
        </fieldset>
      )}
      <AddToCalendar key={draft.id} draft={draft} onInvalid={() => setEditing(true)} />
    </section>
  );
}

// "Tue, Nov 3 · 10:00 AM to 10:30 AM CST" in the event's own time zone, joined with a word since a formatted range carries a dash
function describeWhen(d: CalendarDraft, locale?: string) {
  try {
    const { start, end } = calendarExport(d, 0);
    const format = (iso: string, options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(locale, { timeZone: d.timeZone, ...options }).format(new Date(iso));
    const day = format(start, { weekday: 'short', month: 'short', day: 'numeric' });
    const from = format(start, { hour: 'numeric', minute: '2-digit' });
    const to = format(end, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    return `${day} · ${from} to ${to}`;
  } catch {
    return `${d.date} at ${d.time} · ${d.timeZone}`;
  }
}
