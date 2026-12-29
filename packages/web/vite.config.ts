import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const mobile = mode === 'mobile';
  const revision = process.env.NUDGE_COMMIT?.trim();
  // A rebuild must be distinguishable even when commit metadata is absent or reused.
  const buildId = `${revision && revision !== 'unknown' ? revision : 'local'}:${randomUUID()}`;
  const env = loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), '');
  if (mobile) {
    let url: URL;
    try {
      url = new URL(env.VITE_API_BASE_URL);
    } catch {
      throw new Error('Mobile builds require VITE_API_BASE_URL pointing to the hosted HTTPS API origin.');
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('VITE_API_BASE_URL must be an HTTPS origin without credentials, a path, query, or fragment.');
    }
  }
  return {
    define: { 'import.meta.env.VITE_NUDGE_BUILD_ID': JSON.stringify(buildId) },
    build: {
      outDir: mobile ? 'dist-mobile' : 'dist',
      rollupOptions: {
        output: {
          // Large exports remain lazy, but no application files are cached by a worker.
          chunkFileNames: (c) =>
            c.isDynamicEntry && !c.name.startsWith('workbox-window') ? 'assets/lazy/[name]-[hash].js' : 'assets/[name]-[hash].js',
        },
      },
    },
    plugins: [
      react(),
      ...(!mobile
        ? [
            {
              name: 'nudge-build-version',
              generateBundle(this: { emitFile(asset: { type: 'asset'; fileName: string; source: string }): unknown }) {
                this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ buildId }) });
              },
            },
          ]
        : []),
      ...(mobile
        ? [
            // the packaged app is updated through its store and registers no worker, so the update check is handed one that does nothing
            {
              name: 'nudge-mobile-no-worker',
              resolveId: (id: string) => (id === 'virtual:pwa-register' ? '\0nudge-no-worker' : null),
              load: (id: string) =>
                id === '\0nudge-no-worker' ? 'export function registerSW() { return () => Promise.resolve(); }' : null,
            },
            {
              name: 'nudge-mobile-csp',
              transformIndexHtml: {
                order: 'post' as const,
                handler(html: string) {
                  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(
                    (match) => `'sha256-${createHash('sha256').update(match[1].replace(/\r\n?/g, '\n')).digest('base64')}'`,
                  );
                  const api = new URL(env.VITE_API_BASE_URL);
                  const socket = new URL(api);
                  socket.protocol = 'wss:';
                  const policy = [
                    "default-src 'self'",
                    `script-src 'self' ${scripts.join(' ')}`,
                    "style-src 'self' 'unsafe-inline'",
                    "img-src 'self' data: blob:",
                    "font-src 'self'",
                    `connect-src 'self' ${api.origin} ${socket.origin} https://api.openai.com`,
                    "media-src 'self' blob:",
                    "object-src 'none'",
                    "base-uri 'self'",
                    "form-action 'self'",
                  ].join('; ');
                  return [
                    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' as const },
                  ];
                },
              },
            },
          ]
        : []),
      ...(!mobile
        ? [
            VitePWA({
              // Keep the manifest and the old worker URL solely to retire existing installations.
              // New pages never register a caching worker.
              injectRegister: false,
              strategies: 'injectManifest',
              srcDir: 'src',
              filename: 'sw.ts',
              injectManifest: { injectionPoint: undefined },
              manifest: {
                name: 'Nudge | Data Whispers',
                short_name: 'Nudge',
                description: 'Your AI sales coach. Sales guidance is just a conversation away.',
                theme_color: '#002b4d',
                background_color: '#002b4d',
                display: 'standalone',
                // square, because an installer given a portrait image letterboxes it or refuses it
                icons: [
                  { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
                  { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
                  { src: '/brand/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
                ],
              },
            }),
          ]
        : []),
    ],
    server: {
      port: 3500,
      proxy: {
        '/api/message/socket': { target: 'http://localhost:4000', ws: true },
        '/api': 'http://localhost:4000',
      },
    },
    // read from source, because pre-bundling caches a copy keyed on a workspace version that never changes, so the browser can run a months-old module
    resolve: {
      alias: {
        '@nudge/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)),
      },
    },
  };
});
