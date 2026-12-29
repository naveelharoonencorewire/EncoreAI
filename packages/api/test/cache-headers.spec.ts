import { describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { preventCaching } from '../src/common/cache-headers';

describe('application responses cannot be cached between deployments', () => {
  it('prevents caching for HTML, the worker, assets, API responses and errors', async () => {
    const server = createServer((req, res) => {
      preventCaching({ path: req.url }, res, () => {
        res.statusCode = req.url === '/assets/missing.js' ? 404 : 200;
        res.end('current deployment');
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      for (const path of [
        '/',
        '/index.html',
        '/history/thread',
        '/sw.js',
        '/version.json',
        '/assets/app.js',
        '/assets/missing.js',
        '/api/health',
      ]) {
        const response = await fetch(origin + path);
        expect(response.headers.get('cache-control'), path).toBe('no-store, max-age=0, must-revalidate');
        expect(response.headers.get('cdn-cache-control'), path).toBe('no-store');
        expect(response.headers.get('cloudflare-cdn-cache-control'), path).toBe('no-store');
        expect(response.headers.get('expires'), path).toBe('0');
        expect(response.headers.get('clear-site-data'), path).toBe(
          ['/', '/index.html', '/history/thread'].includes(path) ? '"cache"' : null,
        );
        await response.text();
      }
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  });
});
