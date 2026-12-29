import { AsyncLocalStorage } from 'node:async_hooks';
import type { StageSpan } from '@nudge/shared';

const storage = new AsyncLocalStorage<StageSpan[]>();

// the caller's own array, so a turn stopped before the pipeline returns still has the stages it reached
export function watchSpans<T>(spans: StageSpan[], fn: () => Promise<T>): Promise<T> {
  return storage.run(spans, fn);
}

export function turnSpans(): StageSpan[] {
  return storage.getStore() ?? [];
}
