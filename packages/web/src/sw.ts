/// <reference lib="webworker" />

// Permanently replace the old Workbox worker at /sw.js. There is no fetch handler.
const worker = self as unknown as ServiceWorkerGlobalScope;

worker.addEventListener('install', (event) => event.waitUntil(worker.skipWaiting()));
worker.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => name === 'lazy-chunks' || name.startsWith('workbox-precache-')).map((name) => caches.delete(name)),
      );
      await worker.clients.claim();
      const windows = await worker.clients.matchAll({ type: 'window' });
      await worker.registration.unregister();
      // Old bundles cannot run the new version check; migrate them without a manual reload.
      await Promise.all(
        windows.map((client) => {
          const url = new URL(client.url);
          url.searchParams.set('_nudge_update', String(Date.now()));
          return client.navigate(url.href);
        }),
      );
    })(),
  );
});
