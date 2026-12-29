import { useSyncExternalStore } from 'react';
import { log } from './log';

const ulog = log.scope('update');
export const CHECK_EVERY_MS = 30_000;
const listeners = new Set<() => void>();
let nextBuild = '';
let checking: Promise<boolean> | null = null;
let reloading = false;

function enabled(): boolean {
  // Store-installed apps ship their own bundle and are updated through their store.
  return import.meta.env.PROD && import.meta.env.MODE !== 'mobile' && Boolean(import.meta.env.VITE_NUDGE_BUILD_ID);
}

function notify(): void {
  for (const listener of listeners) listener();
}

export function updateReady(): boolean {
  return Boolean(nextBuild) && navigator.onLine !== false;
}

// A fresh manifest detects deployments independently of service workers and cached URLs.
export function checkForUpdates(): Promise<boolean> {
  if (!enabled() || navigator.onLine === false) return Promise.resolve(false);
  if (checking) return checking;
  checking = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(`/version.json?check=${Date.now()}`, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) return false;
      const version = (await response.json()) as { buildId?: unknown };
      if (typeof version.buildId !== 'string' || !version.buildId) return false;
      if (version.buildId !== import.meta.env.VITE_NUDGE_BUILD_ID) {
        nextBuild = version.buildId;
        notify();
      }
      return updateReady();
    } catch (error) {
      ulog.warn('version check failed; will retry', error);
      return false;
    } finally {
      clearTimeout(timeout);
      checking = null;
    }
  })();
  return checking;
}

export function reloadForUpdate(): void {
  if (reloading || navigator.onLine === false) return;
  reloading = true;
  const url = new URL(window.location.href);
  url.searchParams.set('_nudge_update', nextBuild || String(Date.now()));
  window.location.replace(url.href);
}

export async function retireLegacyCaches(): Promise<boolean> {
  if (!enabled()) return false;
  let retired = false;
  try {
    if ('serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      for (const registration of registrations) {
        const script = registration.active?.scriptURL || registration.waiting?.scriptURL || registration.installing?.scriptURL;
        if (script && new URL(script).origin === window.location.origin && new URL(script).pathname === '/sw.js') {
          retired = (await registration.unregister()) || retired;
        }
      }
    }
    if ('caches' in window) {
      const names = await window.caches.keys();
      await Promise.all(
        names.filter((name) => name === 'lazy-chunks' || name.startsWith('workbox-precache-')).map((name) => window.caches.delete(name)),
      );
    }
  } catch (error) {
    ulog.warn('old worker cleanup will be retried on the next load', error);
  }
  return retired && Boolean(navigator.serviceWorker?.controller);
}

export function watchForUpdates(): () => void {
  if (!enabled()) return () => {};
  const check = (): void => {
    if (document.visibilityState !== 'hidden') void checkForUpdates();
  };
  const timer = window.setInterval(check, CHECK_EVERY_MS);
  const foreground = (): void => {
    notify();
    check();
  };
  const restored = (): void => {
    // A page restored from browser history must not retain its previous reload guard.
    reloading = false;
    nextBuild = '';
    notify();
    check();
  };
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
  window.addEventListener('pageshow', restored);
  window.addEventListener('online', foreground);
  window.addEventListener('offline', notify);
  check();
  return () => {
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('focus', check);
    window.removeEventListener('pageshow', restored);
    window.removeEventListener('online', foreground);
    window.removeEventListener('offline', notify);
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useUpdateReady(): boolean {
  return useSyncExternalStore(subscribe, updateReady);
}

// Reject an old bundle and release legacy controllers before rendering the UI.
export async function prepareWebApp(): Promise<boolean> {
  const retired = await retireLegacyCaches();
  if ((await checkForUpdates()) || retired) {
    reloadForUpdate();
    return false;
  }
  return true;
}
