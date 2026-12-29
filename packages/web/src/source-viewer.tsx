import { useEffect, useRef, useState } from 'react';
import type { SourceLocation, SourceTablePage, TableSourceRef } from '@nudge/shared';
import { getSourceTable } from './api';
import { DataTable } from './data-table';
import { tablePreferencesOwner } from './table-preferences';

export function SourceViewer({
  token,
  location,
  source,
  onClose,
}: {
  token: string;
  location: SourceLocation;
  source: TableSourceRef;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState<SourceTablePage | null>(null);
  const [filter, setFilter] = useState('');
  const [offset, setOffset] = useState(0);
  const [sort, setSort] = useState<string>();
  const [direction, setDirection] = useState('asc');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const { threadId, messageId } = location;
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setError('');
    const timer = setTimeout(
      () => {
        void getSourceTable(token, { threadId, messageId }, source.id, { offset, filter, sort, direction }, request.signal)
          .then((result) => {
            if (!request.signal.aborted) {
              setPage(result);
              setLoading(false);
            }
          })
          .catch((e: Error) => {
            if (!request.signal.aborted) {
              setError(e.message);
              setLoading(false);
            }
          });
      },
      filter ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [token, threadId, messageId, source.id, filter, offset, sort, direction, retry]);
  return (
    <dialog ref={dialog} className="source-dialog" aria-labelledby="source-dialog-title" onCancel={onClose}>
      <header className="source-dialog-head">
        <div>
          <h2 id="source-dialog-title">{source.table}</h2>
          <p>Evidence saved with this answer · Data as of {source.asOf}</p>
        </div>
        <button type="button" className="quiet" onClick={onClose}>
          Close
        </button>
      </header>
      <p className="source-snapshot-note">
        Values and calculations supplied to the answer, captured {new Date(source.capturedAt).toLocaleString()}. This view preserves the
        original evidence rather than refreshing the underlying figures.
      </p>
      <div className="source-view-controls">
        <label>
          Find in this source
          <input
            type="search"
            maxLength={120}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setOffset(0);
            }}
            placeholder="Filter source rows"
          />
        </label>
        {sort && (
          <span>
            Sorted by {page?.columns.find((c) => c.id === sort)?.label ?? sort}, {direction === 'asc' ? 'ascending' : 'descending'}
          </span>
        )}
      </div>
      <div className="source-view-body" aria-busy={loading}>
        {loading && <p role="status">Loading source data…</p>}
        {error && (
          <div role="alert">
            <p>{error}</p>
            <button type="button" onClick={() => setRetry((n) => n + 1)}>
              Try again
            </button>
          </div>
        )}
        {!loading && !error && page && (
          <>
            <DataTable
              columns={page.columns}
              rows={page.rows}
              preferenceKey={`${tablePreferencesOwner(token)}:${source.table}:${page.columns.map((c) => c.id).join('|')}`}
              label={source.title}
              onSort={(id) => {
                setDirection(sort === id && direction === 'asc' ? 'desc' : 'asc');
                setSort(id);
                setOffset(0);
              }}
            />
            {page.rows.length === 0 && <p>No rows match this filter.</p>}
            {page.partial && (
              <p>This snapshot contains the evidence supplied to this answer; the underlying dataset has additional records.</p>
            )}
          </>
        )}
      </div>
      <footer className="source-view-pages">
        <button type="button" disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>
          Previous
        </button>
        <span>
          {page?.rows.length ? `${page.offset + 1} to ${page.offset + page.rows.length} of ${page.rowCount} evidence rows` : '0 rows'}
        </span>
        <button
          type="button"
          disabled={loading || error !== '' || page?.nextOffset == null}
          onClick={() => setOffset(page?.nextOffset ?? 0)}
        >
          Next
        </button>
      </footer>
    </dialog>
  );
}
