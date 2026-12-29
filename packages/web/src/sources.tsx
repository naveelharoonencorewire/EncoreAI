import { useState } from 'react';
import type { JSX } from 'react';
import { hostLabel } from '@nudge/shared';
import type { SourceLink, SourceLocation, TableSourceRef } from '@nudge/shared';
import { LinkIcon } from './icons';
import { usePopover } from './popover';
import { isNativeApp, openDeviceLink } from './device-actions';
import { SourceViewer } from './source-viewer';

export function SourcePill({
  sources,
  tableSources = [],
  token = '',
  location,
}: {
  sources: SourceLink[];
  tableSources?: TableSourceRef[];
  token?: string;
  location?: SourceLocation;
}): JSX.Element | null {
  const [open, setOpen] = useState(false);
  const [linkError, setLinkError] = useState(false);
  const [selected, setSelected] = useState<TableSourceRef | null>(null);
  const { box, trigger, pop, onKeyDown } = usePopover(open, () => setOpen(false), { menu: true });

  const tables = tableSources.filter((source) => source.location || location);
  const count = sources.length + tables.length;
  if (count === 0) return null;

  return (
    <div className="sources" ref={box}>
      <button
        ref={trigger}
        type="button"
        className="source-pill"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => {
          setLinkError(false);
          setOpen((v) => !v);
        }}
      >
        <LinkIcon />
        <span>{count === 1 ? '1 source' : `${count} sources`}</span>
      </button>
      {open && (
        <div className="source-menu" role="menu" ref={pop} onKeyDown={onKeyDown}>
          {tables.map((source) => (
            <button
              type="button"
              role="menuitem"
              className="source-table-link"
              key={source.id}
              onClick={() => {
                setOpen(false);
                setSelected(source);
              }}
            >
              <span className="source-name">{source.title}</span>
              <span className="source-host">
                {source.rowCount} evidence rows · {source.asOf}
              </span>
            </button>
          ))}
          {sources.map((s) => (
            <a
              key={s.url}
              role="menuitem"
              href={s.url}
              target="_blank"
              // noopener so the page that opens cannot reach back into this one
              rel="noopener noreferrer"
              onClick={(event) => {
                if (!isNativeApp()) {
                  setOpen(false);
                  return;
                }
                event.preventDefault();
                setLinkError(false);
                void openDeviceLink(s.url)
                  .then(() => setOpen(false))
                  .catch(() => setLinkError(true));
              }}
            >
              <span className="source-name">{s.name}</span>
              <span className="source-host">{hostLabel(s.url)}</span>
            </a>
          ))}
          {linkError && <p role="status">Could not open this source. Please try again.</p>}
        </div>
      )}
      {selected && (
        <SourceViewer
          key={selected.id}
          source={selected}
          token={token}
          location={(selected.location ?? location)!}
          onClose={() => {
            setSelected(null);
            trigger.current?.focus();
          }}
        />
      )}
    </div>
  );
}
