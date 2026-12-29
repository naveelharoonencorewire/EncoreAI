import { checkTurn } from './turn-cancellation';
import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage<(said: string) => void>();
const webSearches = new AsyncLocalStorage<(change: 1 | -1) => void>();

export function withProgress<T>(report: (said: string) => void, fn: () => Promise<T>, onSearch?: (change: 1 | -1) => void): Promise<T> {
  const parent = storage.getStore();
  const relay = (said: string): void => {
    parent?.(said);
    report(said);
  };
  return storage.run(relay, () => (onSearch ? webSearches.run(onSearch, fn) : fn()));
}

export function beginWebSearch(): () => void {
  const change = webSearches.getStore();
  change?.(1);
  return () => change?.(-1);
}

export function reportProgress(said: string): void {
  checkTurn();
  storage.getStore()?.(said);
}

const HELD_MS = 5 * 60_000;
const HELD_MAX = 1_000;

interface Held {
  said: string | null;
  searches: number;
  expires: number;
}

// keyed by the rep and the id their browser chose, so nobody reads another's
@Injectable()
export class ProgressBoard {
  private readonly held = new Map<string, Held>();

  // a field and not a constructor argument, since Nest would try to inject a function type and fail at boot
  now: () => number = Date.now;

  start(key: string): void {
    this.sweep();
    if (this.held.size >= HELD_MAX) this.held.delete(this.held.keys().next().value!);
    this.held.set(key, { said: null, searches: 0, expires: this.now() + HELD_MS });
  }

  set(key: string, said: string): void {
    const h = this.held.get(key);
    if (h) h.said = said;
  }

  get(key: string): string | null {
    const h = this.held.get(key);
    return h && h.expires > this.now() ? h.said : null;
  }

  searchChanged(key: string, change: 1 | -1): void {
    const h = this.held.get(key);
    if (h) h.searches += change;
  }

  searchingWeb(key: string): boolean {
    const h = this.held.get(key);
    return Boolean(h && h.expires > this.now() && h.searches > 0);
  }

  end(key: string): void {
    this.held.delete(key);
  }

  private sweep(): void {
    const now = this.now();
    for (const [k, h] of this.held) if (h.expires <= now) this.held.delete(k);
  }
}

// the browser's id is only a key, so anything that is not a short plain token is refused and never stored
export function progressKey(userId: string, requestId: string | undefined | null): string | null {
  if (!requestId || !/^[A-Za-z0-9-]{8,64}$/.test(requestId)) return null;
  return `${userId}|${requestId}`;
}
