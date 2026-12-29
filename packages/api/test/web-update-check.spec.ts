import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const UPDATE = pathToFileURL(resolve(__dirname, '../../web/src/update.ts')).href;
const WEB = resolve(__dirname, '../../web');
let page: EventTarget & { visibilityState: string };
let browser: EventTarget & {
  location: { href: string; origin: string; replace: ReturnType<typeof vi.fn> };
  caches: unknown;
  setInterval: typeof setInterval;
  clearInterval: typeof clearInterval;
};
let fetcher: ReturnType<typeof vi.fn>;
let cleanup: (() => void) | undefined;

function version(buildId = 'build-a') {
  return { ok: true, json: async () => ({ buildId }) };
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubEnv('PROD', true);
  vi.stubEnv('MODE', 'production');
  vi.stubEnv('VITE_NUDGE_BUILD_ID', 'build-a');
  page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  browser = Object.assign(new EventTarget(), {
    location: { href: 'https://nudge.example.com/?account=1', origin: 'https://nudge.example.com', replace: vi.fn() },
    caches: { keys: vi.fn(async () => []), delete: vi.fn(async () => true) },
    setInterval,
    clearInterval,
  });
  fetcher = vi.fn(async () => version());
  vi.stubGlobal('window', browser);
  vi.stubGlobal('document', page);
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('fetch', fetcher);
});

afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('deployment checks independent of service workers', () => {
  it('checks immediately and every thirty seconds without using cached responses', async () => {
    const mod = await import(UPDATE);
    cleanup = mod.watchForUpdates();
    await mod.checkForUpdates();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringMatching(/^\/version\.json\?check=\d+$/),
      expect.objectContaining({ cache: 'no-store' }),
    );
    await vi.advanceTimersByTimeAsync(mod.CHECK_EVERY_MS);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(mod.CHECK_EVERY_MS).toBe(30_000);
  });

  it('checks on returning to the tab, restoring it, and reconnecting', async () => {
    const mod = await import(UPDATE);
    cleanup = mod.watchForUpdates();
    await mod.checkForUpdates();
    page.visibilityState = 'hidden';
    await vi.advanceTimersByTimeAsync(mod.CHECK_EVERY_MS);
    expect(fetcher).toHaveBeenCalledTimes(1);
    page.visibilityState = 'visible';
    page.dispatchEvent(new Event('visibilitychange'));
    await mod.checkForUpdates();
    browser.dispatchEvent(new Event('pageshow'));
    await mod.checkForUpdates();
    browser.dispatchEvent(new Event('online'));
    await mod.checkForUpdates();
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('coalesces simultaneous checks and retries after a network failure', async () => {
    const mod = await import(UPDATE);
    fetcher.mockRejectedValueOnce(new TypeError('offline'));
    const first = mod.checkForUpdates();
    expect(mod.checkForUpdates()).toBe(first);
    expect(await first).toBe(false);
    fetcher.mockResolvedValueOnce(version('build-b'));
    expect(await mod.checkForUpdates()).toBe(true);
    expect(mod.updateReady()).toBe(true);
  });

  it('rejects a stale bundle before rendering and navigates to an uncached page URL only once', async () => {
    const mod = await import(UPDATE);
    fetcher.mockResolvedValue(version('build-b'));
    expect(await mod.prepareWebApp()).toBe(false);
    mod.reloadForUpdate();
    expect(browser.location.replace).toHaveBeenCalledTimes(1);
    const url = new URL(browser.location.replace.mock.calls[0][0]);
    expect(url.searchParams.get('_nudge_update')).toBe('build-b');
    expect(url.searchParams.get('account')).toBe('1');
  });

  it('continues on unavailable or malformed manifests, then checks again', async () => {
    const mod = await import(UPDATE);
    fetcher.mockResolvedValueOnce({ ok: false });
    expect(await mod.prepareWebApp()).toBe(true);
    fetcher.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    expect(await mod.checkForUpdates()).toBe(false);
    fetcher.mockResolvedValueOnce(version('build-b'));
    expect(await mod.checkForUpdates()).toBe(true);
  });

  it('does not navigate while offline or compare a packaged mobile app to a web deployment', async () => {
    const mod = await import(UPDATE);
    vi.stubGlobal('navigator', { onLine: false });
    expect(await mod.checkForUpdates()).toBe(false);
    mod.reloadForUpdate();
    expect(browser.location.replace).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubEnv('MODE', 'mobile');
    expect(await mod.prepareWebApp()).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('unregisters only the Nudge worker and deletes only its old caches, then releases the current controller', async () => {
    const mod = await import(UPDATE);
    const unregister = vi.fn(async () => true);
    const other = vi.fn();
    vi.stubGlobal('navigator', {
      onLine: true,
      serviceWorker: {
        controller: {},
        getRegistrations: async () => [
          { active: { scriptURL: 'https://nudge.example.com/sw.js' }, unregister },
          { active: { scriptURL: 'https://nudge.example.com/other/worker.js' }, unregister: other },
        ],
      },
    });
    const remove = vi.fn(async (_name: string) => true);
    browser.caches = { keys: async () => ['workbox-precache-v2-app', 'lazy-chunks', 'other-app'], delete: remove };
    expect(await mod.prepareWebApp()).toBe(false);
    expect(unregister).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
    expect(remove.mock.calls.map(([name]) => name).sort()).toEqual(['lazy-chunks', 'workbox-precache-v2-app']);
    expect(browser.location.replace).toHaveBeenCalledTimes(1);
  });
});

describe('the production build cannot introduce a caching worker', () => {
  it('identifies every build uniquely even when commit metadata is missing or reused', async () => {
    vi.stubEnv('NUDGE_COMMIT', 'unknown');
    vi.stubEnv('NUDGE_BUILT_AT', 'unknown');
    const { default: make } = await import(pathToFileURL(resolve(WEB, 'vite.config.ts')).href);
    const first = make({ mode: 'production', command: 'build' });
    const second = make({ mode: 'production', command: 'build' });
    const key = 'import.meta.env.VITE_NUDGE_BUILD_ID';
    expect(JSON.parse(first.define[key])).toMatch(/^local:/);
    expect(first.define[key]).not.toBe(second.define[key]);
  });

  it('does not register workers from new pages or configure Workbox response caching', () => {
    const main = readFileSync(resolve(WEB, 'src/main.tsx'), 'utf8');
    const config = readFileSync(resolve(WEB, 'vite.config.ts'), 'utf8');
    expect(main).not.toContain('virtual:pwa-register');
    expect(config).toContain('injectRegister: false');
    expect(config).not.toContain('CacheFirst');
    expect(config).not.toContain('runtimeCaching');
  });
});
