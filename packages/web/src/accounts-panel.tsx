import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { ACCOUNT_SEARCH_QUERY_MAX } from '@nudge/shared';
import type { AccountListing, AccountSearchListing } from '@nudge/shared';
import { searchAccounts } from './api';
import { AccountSearch, INITIAL_ACCOUNT_SEARCH } from './account-search';
import { SearchIcon } from './icons';

interface Props {
  token: string;
  onAsk: (question: string) => void;
  // the row opened, or none, so a question typed next can be about that account
  onView?: (account: AccountSearchListing | null) => void;
  // the id of the account the next question is about, so an open row whose chip has cleared sets it again on one click
  inViewId?: string | null;
}

export function accountQuestions(name: string): { label: string; question: string }[] {
  return [
    { label: 'Brief me', question: `Brief me on ${name} before my meeting` },
    { label: 'Revenue', question: `What is the revenue for ${name}?` },
    { label: 'Orders', question: `How are the orders for ${name}?` },
    { label: 'Margin', question: `What is the margin for ${name}?` },
  ];
}

function detail(a: AccountListing): string {
  return [a.accountNumber, a.customerType].filter(Boolean).join(', ');
}

export function AccountsPanel({ token, onAsk, onView, inViewId }: Props): JSX.Element {
  const [result, setResult] = useState(INITIAL_ACCOUNT_SEARCH);
  const [open, setOpenRow] = useState<string | null>(null);
  const setOpen = (row: AccountSearchListing | null): void => {
    setOpenRow(row?.id ?? null);
    onView?.(row);
  };
  const viewing = useRef(onView);
  viewing.current = onView;
  // the rows go when the list does, and the account open in it with them
  useEffect(() => () => viewing.current?.(null), []);
  const heading = useRef<HTMLLabelElement>(null);
  const search = useMemo(
    () => new AccountSearch((query, offset, signal) => searchAccounts(token, query, offset, signal), setResult),
    [token],
  );

  useEffect(() => {
    search.search('', true);
    return () => search.dispose();
  }, [search]);

  const browse = (direction: 'next' | 'previous'): void => {
    setOpen(null);
    search[direction]();
    heading.current?.closest('.side-panel')?.scrollTo({ top: 0, behavior: 'auto' });
  };

  return (
    <div className="panel">
      <label className="panel-search" ref={heading}>
        <SearchIcon />
        <input
          type="search"
          value={result.query}
          placeholder="Search all your customers"
          aria-label="Find a customer by name or account number"
          maxLength={ACCOUNT_SEARCH_QUERY_MAX}
          onChange={(e) => {
            setOpen(null);
            search.search(e.target.value);
          }}
        />
      </label>

      <div role="status" aria-live="polite" aria-atomic="true">
        {result.loading && <p className="panel-note">{result.query.trim() ? 'Searching your customers…' : 'Loading your customers…'}</p>}
        {!result.loading && !result.error && result.totalAccounts > 0 && (
          <p className="panel-note">
            Search by name or account number across all {result.totalAccounts.toLocaleString()} of your customers with Nudge figures.
          </p>
        )}
        {!result.loading && !result.error && result.totalAccounts === 0 && (
          <p className="panel-note">None of your customers have Nudge figures yet.</p>
        )}
        {!result.loading && !result.error && result.totalAccounts > 0 && result.accounts.length === 0 && (
          <p className="panel-note">
            {result.query.trim()
              ? `Nothing matches “${result.query.trim()}”. Try part of the name or the account number.`
              : 'No customer details are available yet.'}
          </p>
        )}
      </div>
      {result.error && (
        <div className="account-search-error" role="alert">
          <p className="panel-note">{result.error}</p>
          <button type="button" className="side-action" onClick={() => search.retry()}>
            Try again
          </button>
        </div>
      )}

      <ul className="account-list" aria-busy={result.loading}>
        {result.accounts.map((a) => {
          const expanded = open === a.id;
          const named = a.accountNumber ? `${a.name} (${a.customerType ? `${a.customerType}, ` : ''}account ${a.accountNumber})` : a.name;
          return (
            <li key={a.id} className={expanded ? 'account open' : 'account'}>
              <button
                type="button"
                className="account-row"
                aria-expanded={expanded}
                disabled={result.loading}
                onClick={() => setOpen(expanded && (inViewId === undefined || inViewId === a.id) ? null : a)}
              >
                <span className="account-name">{a.name}</span>
                {detail(a) && <span className="account-detail">{detail(a)}</span>}
              </button>
              {expanded && (
                <div className="account-asks" role="group" aria-label={`Ask about ${a.name}`}>
                  {accountQuestions(named).map((q) => (
                    <button type="button" key={q.label} disabled={result.loading} onClick={() => onAsk(q.question)}>
                      {q.label}
                    </button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {(result.offset > 0 || result.nextOffset !== null) && (
        <nav className="account-pages" aria-label="Customer search pages">
          <button type="button" disabled={result.loading || result.offset === 0} onClick={() => browse('previous')}>
            Previous
          </button>
          <span className="panel-note">
            {result.accounts.length ? `${result.offset + 1} to ${result.offset + result.accounts.length}` : 'No results'}
          </span>
          <button type="button" disabled={result.loading || result.nextOffset === null} onClick={() => browse('next')}>
            Next
          </button>
        </nav>
      )}
    </div>
  );
}
