import { useState } from 'react';
import type { JSX } from 'react';
import { TEXT_SIZES, stepTextSize } from './display';
import type { DisplaySettings, ThemeChoice } from './display';
import { DisplayIcon } from './icons';
import { onArrows, usePopover } from './popover';

interface Props {
  settings: DisplaySettings;
  onChange: (next: DisplaySettings) => void;
}

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: 'system', label: 'Device' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function DisplaySettingsMenu({ settings, onChange }: Props): JSX.Element {
  const [open, setOpen] = useState(false);
  const { box, trigger, pop } = usePopover(open, () => setOpen(false), { menu: false });

  const smallest = settings.textSize === TEXT_SIZES[0];
  const largest = settings.textSize === TEXT_SIZES[TEXT_SIZES.length - 1];

  return (
    <div className="display-menu" ref={box}>
      <button
        ref={trigger}
        type="button"
        className="side-action"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
      >
        <DisplayIcon />
        <span>Display</span>
      </button>
      {open && (
        <div className="display-pop" role="dialog" aria-label="Display settings" ref={pop}>
          <div className="display-row">
            <span className="display-label" id="theme-label">
              Theme
            </span>
            <div
              className="segmented"
              role="radiogroup"
              aria-labelledby="theme-label"
              onKeyDown={(e) => onArrows(e, '[role="radio"]', (i) => onChange({ ...settings, theme: THEMES[i].value }))}
            >
              {THEMES.map((th) => (
                <button
                  type="button"
                  role="radio"
                  key={th.value}
                  aria-checked={settings.theme === th.value}
                  tabIndex={settings.theme === th.value ? 0 : -1}
                  onClick={() => onChange({ ...settings, theme: th.value })}
                >
                  {th.label}
                </button>
              ))}
            </div>
          </div>
          <div className="display-row">
            <span className="display-label" id="size-label">
              Text size
            </span>
            <div className="stepper" role="group" aria-labelledby="size-label">
              <button
                type="button"
                aria-label="Smaller text"
                disabled={smallest}
                onClick={() => onChange({ ...settings, textSize: stepTextSize(settings.textSize, -1) })}
              >
                <span className="stepper-a small">A</span>
              </button>
              <output aria-live="polite">{settings.textSize}%</output>
              <button
                type="button"
                aria-label="Larger text"
                disabled={largest}
                onClick={() => onChange({ ...settings, textSize: stepTextSize(settings.textSize, 1) })}
              >
                <span className="stepper-a large">A</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
