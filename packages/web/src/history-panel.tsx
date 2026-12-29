import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import type { ThreadsElsewhere, ThreadSummary, ThreadSearchResult, UserEntity } from '@nudge/shared';
import { THREAD_SEARCH_MAX_LENGTH, plainSearchText, threadSearchTerms } from '@nudge/shared';
import { listThreads, listThreadsElsewhere, searchThreads } from './api';
import { elsewhereNote } from './history-note';

interface Props {
  token: string;
  current: string | undefined;
  refresh: number;
  onOpen: (threadId: string) => void;
  // the distributors this rep can switch to, which name the conversations held at them
  others: UserEntity[];
}

function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export function HistoryPanel({ token, current, refresh, onOpen, others }: Props): JSX.Element {
  const [threads, setThreads] = useState<(ThreadSummary | ThreadSearchResult)[] | null>(null);
  const [elsewhere, setElsewhere] = useState<ThreadsElsewhere[]>([]);
  const [query, setQuery] = useState('');
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const request = useRef<AbortController | null>(null);
  const shownFor = useRef<string | null>(null);
  const search = query.trim();

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    // blank the list only when the search changes, not each time a new message refreshes it
    if (shownFor.current !== search) {
      setThreads(null);
      shownFor.current = search;
    }
    setNextOffset(null);
    setError('');
    setBusy(true);
    const timer = window.setTimeout(
      () => {
        void (async () => {
          try {
            if (search) {
              const page = await searchThreads(token, search, 0, controller.signal);
              if (controller.signal.aborted) return;
              setThreads(page.results);
              setNextOffset(page.nextOffset);
            } else {
              const list = await listThreads(token);
              if (!controller.signal.aborted) setThreads(list);
            }
          } catch (e) {
            if (!controller.signal.aborted) setError((e as Error).message);
          } finally {
            if (!controller.signal.aborted) setBusy(false);
          }
        })();
      },
      search ? 250 : 0,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [token, refresh, search, retry]);

  async function loadMore() {
    const controller = request.current;
    if (!controller || controller.signal.aborted || busy || nextOffset === null) return;
    setBusy(true);
    setError('');
    try {
      const page = await searchThreads(token, search, nextOffset, controller.signal);
      if (controller.signal.aborted) return;
      setThreads((previous) => {
        const known = new Set(previous?.map((t) => t.id));
        return [...(previous ?? []), ...page.results.filter((t) => !known.has(t.id))];
      });
      setNextOffset(page.nextOffset);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    if (others.length === 0) return;
    let live = true;
    void listThreadsElsewhere(token).then((counts) => {
      if (live) setElsewhere(counts);
    });
    return () => {
      live = false;
    };
  }, [token, others.length]);

  const note = elsewhereNote(elsewhere, others);

  return (
    <div className="panel">
      <div className="history-search">
        <label htmlFor="conversation-search">Search conversations</label>
        <div className="history-search-input">
          <input
            id="conversation-search"
            type="search"
            value={query}
            maxLength={THREAD_SEARCH_MAX_LENGTH}
            placeholder="Account, topic, or phrase"
            aria-describedby="conversation-search-help"
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" onClick={() => setQuery('')}>
              Clear
            </button>
          )}
        </div>
        <p id="conversation-search-help" className="panel-note">
          Search titles and messages. Use quotes for an exact phrase.
        </p>
      </div>
      <div role="status" aria-live="polite">
        {busy && threads === null && (
          <p className="panel-note">{search ? 'Searching conversations...' : 'Loading your conversations...'}</p>
        )}
        {!busy && !error && search && (
          <p className="panel-note">
            {threads?.length ?? 0}{' '}
            {nextOffset !== null ? 'results shown' : threads?.length === 1 ? 'conversation found' : 'conversations found'}
          </p>
        )}
      </div>
      {error && (
        <div role="alert" className="panel-note">
          {error}{' '}
          <button type="button" onClick={() => (nextOffset !== null && threads?.length ? void loadMore() : setRetry((n) => n + 1))}>
            Try again
          </button>
        </div>
      )}
      {!busy && !error && threads?.length === 0 && (
        <p className="panel-note">
          {search
            ? 'No conversations match. Try another account name or fewer words.'
            : 'Your conversations will be listed here once you ask something.'}
        </p>
      )}
      <ul className="thread-list">
        {threads?.map((th) => (
          <li key={th.id}>
            <button
              type="button"
              className={th.id === current ? 'thread-row current' : 'thread-row'}
              aria-current={th.id === current ? 'true' : undefined}
              onClick={() => onOpen(th.id)}
            >
              <span className="thread-title">
                <SearchHighlight text={th.title} query={search} />
              </span>
              <span className="thread-meta">
                {when(th.createdAt)}, {th.messageCount} {th.messageCount === 1 ? 'message' : 'messages'}
              </span>
              {'excerpt' in th && (
                <span className="thread-excerpt">
                  <SearchHighlight text={plainSearchText(th.excerpt)} query={search} />
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
      {nextOffset !== null && (
        <button type="button" className="history-more" disabled={busy} onClick={() => void loadMore()}>
          {busy ? 'Loading...' : 'Show more results'}
        </button>
      )}
      {note && <p className="panel-note">{note}</p>}
    </div>
  );
}

function SearchHighlight({ text, query }: { text: string; query: string }): JSX.Element {
  const terms = threadSearchTerms(query).sort((a, b) => b.length - a.length);
  if (!terms.length) return <>{text}</>;
  const pattern = new RegExp(`(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return <>{text.split(pattern).map((part, i) => (terms.includes(part.toLowerCase()) ? <mark key={i}>{part}</mark> : part))}</>;
}
