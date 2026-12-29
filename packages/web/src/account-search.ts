import { ACCOUNT_SEARCH_PAGE_SIZE } from '@nudge/shared';
import type { AccountSearchResponse } from '@nudge/shared';

export interface AccountSearchState extends AccountSearchResponse {
  query: string;
  offset: number;
  loading: boolean;
  error: string | null;
}

export const INITIAL_ACCOUNT_SEARCH: AccountSearchState = {
  query: '',
  accounts: [],
  totalAccounts: 0,
  nextOffset: null,
  offset: 0,
  loading: true,
  error: null,
};

type Load = (query: string, offset: number, signal: AbortSignal) => Promise<AccountSearchResponse>;

// each search holds its own timer, request and revision, so a switch of account or distributor drops the old one
export class AccountSearch {
  private state: AccountSearchState = INITIAL_ACCOUNT_SEARCH;
  private revision = 0;
  private request: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private requestedOffset = 0;

  constructor(
    private readonly load: Load,
    private readonly changed: (state: AccountSearchState) => void,
  ) {}

  private update(next: Partial<AccountSearchState>): void {
    this.state = { ...this.state, ...next };
    this.changed(this.state);
  }

  dispose(): void {
    this.revision += 1;
    this.request?.abort();
    this.request = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  search(query: string, immediate = false): void {
    this.dispose();
    this.update({ query, accounts: [], nextOffset: null, offset: 0, loading: true, error: null });
    if (immediate || !query.trim()) void this.run(0);
    else
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.run(0);
      }, 250);
  }

  next(): void {
    if (!this.state.loading && this.state.nextOffset !== null) void this.run(this.state.nextOffset);
  }

  previous(): void {
    if (!this.state.loading && this.state.offset > 0) void this.run(Math.max(0, this.state.offset - ACCOUNT_SEARCH_PAGE_SIZE));
  }

  retry(): void {
    if (!this.state.loading) void this.run(this.requestedOffset);
  }

  private async run(offset: number): Promise<void> {
    const revision = ++this.revision;
    const request = new AbortController();
    this.request?.abort();
    this.request = request;
    this.requestedOffset = offset;
    this.update({ loading: true, error: null });
    try {
      const page = await this.load(this.state.query.trim(), offset, request.signal);
      if (revision !== this.revision) return;
      this.update({ ...page, offset, loading: false });
    } catch (error) {
      if (revision !== this.revision) return;
      this.update({ loading: false, error: error instanceof Error ? error.message : 'Could not load your customers. Please try again.' });
    } finally {
      if (this.request === request) this.request = null;
    }
  }
}
