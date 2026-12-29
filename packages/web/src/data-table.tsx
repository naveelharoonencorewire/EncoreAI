import { useEffect, useRef, useState } from 'react';
import type { SourceColumn, SourceRow } from '@nudge/shared';
import { readTablePreferences, saveTablePreferences } from './table-preferences';

export function DataTable({
  columns,
  rows,
  preferenceKey,
  label,
  onSort,
}: {
  columns: SourceColumn[];
  rows: SourceRow[];
  preferenceKey: string;
  label: string;
  onSort?: (column: string) => void;
}) {
  const [preferences, setPreferences] = useState(() => readTablePreferences(preferenceKey, columns));
  const region = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(800);
  const [menu, setMenu] = useState<{ id: string; left: number; top: number } | null>(null);
  const closeMenus = (): void => {
    region.current?.querySelectorAll('details[open]').forEach((element) => element.removeAttribute('open'));
    setMenu(null);
  };
  useEffect(() => {
    if (!menu) return;
    const outside = (event: PointerEvent) => {
      if (!(event.target as Element).closest('.column-menu')) closeMenus();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [menu]);
  useEffect(() => {
    const element = region.current;
    if (!element) return;
    const refresh = () => setAvailable(element.clientWidth || 800);
    refresh();
    const observer = new ResizeObserver(refresh);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => saveTablePreferences(preferenceKey, preferences), [preferenceKey, preferences]);
  const maxFreeze = Math.max(1, Math.floor((available * 0.6) / 96));
  const frozen = Math.max(0, Math.min(preferences.freeze, columns.length - 1, maxFreeze));
  const widths = columns.map((c, i) =>
    i < frozen ? Math.max(96, Math.min(preferences.widths[c.id] ?? 180, (available * 0.6) / frozen)) : (preferences.widths[c.id] ?? 180),
  );
  const offsets = widths.map((_, i) => widths.slice(0, i).reduce((a, b) => a + b, 0));
  return (
    <div className="data-table-box">
      <div className="data-table-tools">
        <span>
          {frozen ? `${frozen} frozen ${frozen === 1 ? 'column' : 'columns'}` : 'No frozen columns'} · Scroll sideways for more columns
        </span>
        <button type="button" disabled={!preferences.freeze} onClick={() => setPreferences((p) => ({ ...p, freeze: 0 }))}>
          Unfreeze columns
        </button>
      </div>
      <div
        className="data-table-scroll"
        ref={region}
        role="region"
        aria-label={`${label}; scroll horizontally to see more columns`}
        tabIndex={0}
        onScroll={() => {
          if (menu) closeMenus();
        }}
      >
        <table className="data-table" style={{ width: widths.reduce((a, b) => a + b, 0) }}>
          <caption className="sr-only">{label}</caption>
          <colgroup>
            {columns.map((c, i) => (
              <col key={c.id} style={{ width: widths[i] }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th
                  key={c.id}
                  scope="col"
                  className={`${i < frozen ? 'pinned' : ''} ${i === frozen - 1 ? 'pane-edge' : ''}`}
                  style={i < frozen ? { left: offsets[i] } : undefined}
                >
                  <span>{c.label}</span>
                  <details
                    className="column-menu"
                    onToggle={(event) => {
                      const details = event.currentTarget;
                      if (!details.open) {
                        setMenu((current) => (current?.id === c.id ? null : current));
                        return;
                      }
                      region.current?.querySelectorAll('details[open]').forEach((other) => {
                        if (other !== details) other.removeAttribute('open');
                      });
                      const summary = details.querySelector('summary')!.getBoundingClientRect();
                      const popup = details.querySelector('.column-pop')!.getBoundingClientRect();
                      setMenu({
                        id: c.id,
                        left: Math.max(12, Math.min(summary.left, window.innerWidth - popup.width - 12)),
                        top: Math.max(12, Math.min(summary.bottom + 6, window.innerHeight - popup.height - 12)),
                      });
                    }}
                  >
                    <summary aria-label={`Options for ${c.label}`}>⋯</summary>
                    <div className="column-pop" style={menu?.id === c.id ? { left: menu.left, top: menu.top } : undefined}>
                      <button
                        type="button"
                        disabled={i + 1 > maxFreeze || i === columns.length - 1}
                        onClick={(e) => {
                          setPreferences((p) => ({ ...p, freeze: i + 1 }));
                          e.currentTarget.closest('details')?.removeAttribute('open');
                        }}
                      >
                        Freeze through this column
                      </button>
                      {onSort && (
                        <button
                          type="button"
                          onClick={(e) => {
                            onSort(c.id);
                            e.currentTarget.closest('details')?.removeAttribute('open');
                          }}
                        >
                          Sort by this column
                        </button>
                      )}
                      <label>
                        Column width
                        <input
                          type="range"
                          min={96}
                          max={600}
                          step={8}
                          aria-label={`Width of ${c.label}`}
                          value={preferences.widths[c.id] ?? 180}
                          onChange={(e) => setPreferences((p) => ({ ...p, widths: { ...p.widths, [c.id]: Number(e.target.value) } }))}
                        />
                      </label>
                    </div>
                  </details>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                {columns.map((c, i) => (
                  <td
                    key={c.id}
                    className={`${i < frozen ? 'pinned' : ''} ${i === frozen - 1 ? 'pane-edge' : ''} ${row.highlighted?.includes(c.id) ? 'source-highlight' : ''}`}
                    style={i < frozen ? { left: offsets[i] } : undefined}
                  >
                    {row.cells[c.id] ?? '-'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
