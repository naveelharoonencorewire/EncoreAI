import { AsyncLocalStorage } from 'node:async_hooks';

const cancellation = new AsyncLocalStorage<AbortSignal>();

export function withTurnCancellation<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  return cancellation.run(signal, run);
}

export function checkTurn(): void {
  cancellation.getStore()?.throwIfAborted();
}

export function turnSignal(timeoutMs: number): AbortSignal {
  const signal = cancellation.getStore();
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

// database or provider work that can't be cancelled may finish later, but never publishes its state
export async function untilStopped<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  signal.throwIfAborted();
  let abort!: () => void;
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
  });
  try {
    return await Promise.race([run(), stopped]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}
