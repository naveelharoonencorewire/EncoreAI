import { useState } from 'react';
import type { JSX } from 'react';
import type { ExportFormat } from './chat-export';
import { DownloadIcon } from './icons';
import { usePopover } from './popover';

const CHOICES: { format: ExportFormat; label: string }[] = [
  { format: 'pdf', label: 'PDF' },
  { format: 'word', label: 'Word document' },
  { format: 'text', label: 'Text file' },
];

interface Props {
  onSave: (format: ExportFormat) => void;
  inTopBar?: boolean;
}

export function SaveMenu({ onSave, inTopBar = false }: Props): JSX.Element {
  const [open, setOpen] = useState(false);
  const { box, trigger, pop, onKeyDown } = usePopover(open, () => setOpen(false), { menu: true });

  return (
    <div className="save-menu" ref={box}>
      <button
        ref={trigger}
        type="button"
        className={inTopBar ? 'icon-button' : 'side-action'}
        aria-label="Save this conversation"
        title="Save this conversation"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
      >
        <DownloadIcon />
        {!inTopBar && <span>Save</span>}
      </button>
      {open && (
        <div className={inTopBar ? 'save-pop down' : 'save-pop'} role="menu" aria-label="Save as" ref={pop} onKeyDown={onKeyDown}>
          {CHOICES.map((c) => (
            <button
              type="button"
              role="menuitem"
              key={c.format}
              onClick={() => {
                setOpen(false);
                onSave(c.format);
              }}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
