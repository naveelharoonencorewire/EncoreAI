import { AsyncLocalStorage } from 'node:async_hooks';
import type { Stage } from '@nudge/shared';

// the prompt and completion are the real strings, so this always captures and the exporter decides what leaves
export interface LlmCall {
  stage: Stage;
  provider: string;
  model: string;
  temperature: number;
  system: string;
  user: string;
  completion: string;
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  cachedPromptTokens?: number;
  cacheWriteTokens?: number;
  cacheWrite30mTokens?: number;
  cacheWrite12hTokens?: number;
  webSearchCalls?: number | null;
  webSearchActions?: string[];
  durationMs: number;
  startedAt: number;
  error?: string;
}

interface Collector {
  calls: LlmCall[];
  outer?: Collector;
}

const storage = new AsyncLocalStorage<Collector>();

export async function collectLlmCalls<T>(fn: () => Promise<T>): Promise<{ result: T; calls: LlmCall[] }> {
  const calls: LlmCall[] = [];
  const result = await watchLlmCalls(calls, fn);
  return { result, calls };
}

// fills the array as each call is made, so a turn stopped before the pipeline returns still knows what it spent
export function watchLlmCalls<T>(calls: LlmCall[], fn: () => Promise<T>): Promise<T> {
  return storage.run({ calls, outer: storage.getStore() }, fn);
}

export function recordLlmCall(call: LlmCall): void {
  for (let at = storage.getStore(); at; at = at.outer) at.calls.push(call);
}
