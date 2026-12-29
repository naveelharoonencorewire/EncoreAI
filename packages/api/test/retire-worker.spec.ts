import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

describe('upgrading clients still running the old caching service worker', () => {
  it('takes over, removes old app caches, unregisters, and reloads every controlled window without caching requests', async () => {
    const events = new Map<string, (event: { waitUntil(promise: Promise<unknown>): void }) => void>();
    const navigate = vi.fn(async (_url: string) => null);
    const unregister = vi.fn(async () => true);
    const claim = vi.fn(async () => undefined);
    const skipWaiting = vi.fn(async () => undefined);
    const remove = vi.fn(async (_name: string) => true);
    const source = readFileSync(resolve(__dirname, '../../web/src/sw.ts'), 'utf8');
    const output = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText;
    runInNewContext(output, {
      self: {
        addEventListener: (name: string, listener: (event: { waitUntil(promise: Promise<unknown>): void }) => void) =>
          events.set(name, listener),
        skipWaiting,
        registration: { unregister },
        clients: { claim, matchAll: async () => [{ url: 'https://nudge.example.com/?account=1', navigate }] },
      },
      caches: { keys: async () => ['workbox-precache-v2-app', 'lazy-chunks', 'unrelated'], delete: remove },
      URL,
    });
    let pending: Promise<unknown> = Promise.resolve();
    const event = {
      waitUntil: (promise: Promise<unknown>) => {
        pending = promise;
      },
    };
    events.get('install')!(event);
    await pending;
    expect(skipWaiting).toHaveBeenCalledTimes(1);
    events.get('activate')!(event);
    await pending;
    expect(events.has('fetch')).toBe(false);
    expect(remove.mock.calls.map(([name]) => name).sort()).toEqual(['lazy-chunks', 'workbox-precache-v2-app']);
    expect(claim).toHaveBeenCalledTimes(1);
    expect(unregister).toHaveBeenCalledTimes(1);
    const destination = new URL(navigate.mock.calls[0][0]);
    expect(destination.searchParams.get('account')).toBe('1');
    expect(destination.searchParams.has('_nudge_update')).toBe(true);
  });
});
