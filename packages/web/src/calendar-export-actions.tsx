import { useMemo, useState } from 'react';
import type { CalendarDraft } from '@nudge/shared';
import { calendarExport, downloadCalendar } from './calendar-export';

export type CalendarApp = 'outlook' | 'google' | 'file';

const APPS: { id: CalendarApp; name: string; button: string }[] = [
  { id: 'outlook', name: 'Outlook on the web', button: 'Open in Outlook on the web' },
  { id: 'google', name: 'Google Calendar', button: 'Add to Google Calendar' },
  { id: 'file', name: 'Outlook desktop or another calendar app (.ics)', button: 'Download calendar file' },
];
const OPENED: Record<'outlook' | 'google', string> = {
  outlook: 'Save the draft in Outlook on the web. If you land in your inbox, use the calendar file below.',
  google: 'Opened in Google Calendar. Click Save there to add it.',
};
const FILE_DONE = {
  downloaded: 'Calendar file downloaded. Open or import it in your calendar app to add the event.',
  shared: 'Open the file you saved to add it to your calendar.',
  // the share sheet on Android can close without saying whether anything was saved
  dismissed: 'If you saved the file, open it to add it to your calendar.',
};
const KEY = 'nudge.calendar-app';

export function savedCalendarApp(): CalendarApp {
  try {
    const value = localStorage.getItem(KEY);
    if (value === 'google' || value === 'file') return value;
  } catch {
    // storage can be unavailable in private windows; Outlook is the default
  }
  return 'outlook';
}

function saveCalendarApp(app: CalendarApp) {
  try {
    localStorage.setItem(KEY, app);
  } catch {
    // the choice still applies for this card
  }
}

// one button that hands the event to the rep's own calendar, with no connection and nothing booked by the app
export function AddToCalendar({ draft, onInvalid }: { draft: CalendarDraft; onInvalid?: () => void }) {
  const [app, setApp] = useState<CalendarApp>(savedCalendarApp);
  const [choosing, setChoosing] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const prepared = useMemo<ReturnType<typeof calendarExport> | null>(() => {
    try {
      return calendarExport(draft);
    } catch {
      return null;
    }
  }, [draft]);
  const current = APPS.find((a) => a.id === app)!;
  const validate = () => {
    try {
      const result = calendarExport(draft);
      setError('');
      return result;
    } catch (e) {
      setDone('');
      setError((e as Error).message);
      onInvalid?.();
      return null;
    }
  };
  const download = async () => {
    const result = validate();
    if (!result) return;
    setDone('');
    try {
      const outcome = await downloadCalendar(result.ics);
      if (outcome !== 'cancelled') {
        setDone(
          app === 'outlook'
            ? 'In Outlook on the web, go to Calendar, select Add calendar, then Upload from file. Choose the calendar file and select Import.'
            : FILE_DONE[outcome],
        );
      }
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const link = prepared && app !== 'file' ? (app === 'outlook' ? prepared.outlook : prepared.google) : null;
  const opened = (e: React.MouseEvent) => {
    if (validate() && app !== 'file') setDone(OPENED[app]);
    else e.preventDefault();
  };
  return (
    <section className="add-to-calendar" aria-label="Add to your calendar">
      <div className="calendar-actions">
        {link ? (
          <a
            className="calendar-primary"
            href={link}
            target="_blank"
            rel="noreferrer"
            onClick={opened}
            onAuxClick={(e) => {
              if (e.button === 1) opened(e);
            }}
          >
            {current.button}
          </a>
        ) : app === 'file' ? (
          <button type="button" className="calendar-primary" onClick={() => void download()}>
            {current.button}
          </button>
        ) : (
          <button type="button" className="calendar-primary" onClick={() => validate()}>
            {current.button}
          </button>
        )}
        <button type="button" className="calendar-link" aria-expanded={choosing} onClick={() => setChoosing((c) => !c)}>
          Calendar options
        </button>
      </div>
      {choosing && (
        <fieldset className="calendar-choice">
          <legend>Add events with</legend>
          {APPS.map((a) => (
            <label key={a.id}>
              <input
                type="radio"
                name={`calendar-app-${draft.id}`}
                checked={app === a.id}
                onChange={() => {
                  setApp(a.id);
                  saveCalendarApp(a.id);
                  setChoosing(false);
                  setDone('');
                }}
              />
              {a.name}
            </label>
          ))}
        </fieldset>
      )}
      {done && !error && <p role="status">{done}</p>}
      {done === OPENED.outlook && !error && (
        <button type="button" className="calendar-link" onClick={() => void download()}>
          Download calendar file for Outlook
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
