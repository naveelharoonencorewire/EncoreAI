import { useEffect, useId, useRef, useState } from 'react';

const clockPositions = Array.from({ length: 12 }, (_, index) => index);
const twoDigits = (value: number) => String(value).padStart(2, '0');

export function CalendarTimePicker({ time, onChange }: { time: string; onChange: (time: string) => void }) {
  const [open, setOpen] = useState(false);
  const [hours, minutes] = time.split(':').map(Number);
  const hour = hours % 12 || 12;
  const period = hours >= 12 ? 'PM' : 'AM';
  const label = `${hour}:${twoDigits(minutes)} ${period}`;
  return (
    <div className="calendar-time-field">
      <button
        type="button"
        className="calendar-time-trigger"
        aria-label={`Time ${label}`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span>Time</span>
        <strong>{label}</strong>
      </button>
      {open && (
        <TimeDialog
          initialHour={hour}
          initialMinute={minutes}
          initialPeriod={period}
          onClose={() => setOpen(false)}
          onConfirm={(time) => {
            onChange(time);
            setOpen(false);
          }}
        />
      )}
    </div>
  );
}

function TimeDialog({
  initialHour,
  initialMinute,
  initialPeriod,
  onClose,
  onConfirm,
}: {
  initialHour: number;
  initialMinute: number;
  initialPeriod: 'AM' | 'PM';
  onClose: () => void;
  onConfirm: (time: string) => void;
}) {
  const [hour, setHour] = useState(initialHour);
  const [minute, setMinute] = useState(initialMinute);
  const [period, setPeriod] = useState(initialPeriod);
  const [choosingMinute, setChoosingMinute] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const minuteButton = useRef<HTMLButtonElement>(null);
  const title = useId();
  const degrees = choosingMinute ? minute * 6 : hour * 30;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const close = () => {
    dialog.current?.close();
    onClose();
  };

  return (
    <dialog ref={dialog} className="calendar-time-dialog" aria-labelledby={title} onCancel={close}>
      <h2 id={title}>Select time</h2>
      <div className="calendar-time-display">
        <button type="button" aria-label={`Hours, ${hour}`} aria-pressed={!choosingMinute} onClick={() => setChoosingMinute(false)}>
          {twoDigits(hour)}
        </button>
        <span aria-hidden="true">:</span>
        <button
          ref={minuteButton}
          type="button"
          aria-label={`Minutes, ${twoDigits(minute)}`}
          aria-pressed={choosingMinute}
          onClick={() => setChoosingMinute(true)}
        >
          {twoDigits(minute)}
        </button>
        <div className="calendar-time-period" role="group" aria-label="AM or PM">
          {(['AM', 'PM'] as const).map((part) => (
            <button key={part} type="button" aria-pressed={period === part} onClick={() => setPeriod(part)}>
              {part}
            </button>
          ))}
        </div>
      </div>
      <div className="calendar-clock" role="group" aria-label={choosingMinute ? 'Choose minute' : 'Choose hour'}>
        <span className="calendar-clock-hand" style={{ transform: `rotate(${degrees}deg)` }} aria-hidden="true" />
        {clockPositions.map((index) => {
          const value = choosingMinute ? index * 5 : index || 12;
          const angle = (index * Math.PI) / 6;
          return (
            <button
              key={index}
              type="button"
              style={{ left: `${50 + 37 * Math.sin(angle)}%`, top: `${50 - 37 * Math.cos(angle)}%` }}
              aria-pressed={value === (choosingMinute ? minute : hour)}
              onClick={() => {
                if (choosingMinute) setMinute(value);
                else {
                  setHour(value);
                  setChoosingMinute(true);
                  minuteButton.current?.focus();
                }
              }}
            >
              {choosingMinute ? twoDigits(value) : value}
            </button>
          );
        })}
      </div>
      {choosingMinute && (
        <div className="calendar-time-adjust" role="group" aria-label="Adjust by one minute">
          <button type="button" aria-label="Subtract one minute" disabled={minute === 0} onClick={() => setMinute(minute - 1)}>
            −1 min
          </button>
          <button type="button" aria-label="Add one minute" disabled={minute === 59} onClick={() => setMinute(minute + 1)}>
            +1 min
          </button>
        </div>
      )}
      <div className="calendar-time-actions">
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="calendar-primary"
          onClick={() => {
            dialog.current?.close();
            onConfirm(`${twoDigits((hour % 12) + (period === 'PM' ? 12 : 0))}:${twoDigits(minute)}`);
          }}
        >
          Set time
        </button>
      </div>
    </dialog>
  );
}
