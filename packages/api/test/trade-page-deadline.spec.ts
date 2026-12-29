import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SourceLink } from '@nudge/shared';
import { readPage, TradeFigureMonitor } from '../src/common/trade-figures.monitor';
import type { PageRead } from '../src/common/trade-figures.monitor';

// a cited page is read after the answer has gone, so a slow name, a long redirect chain or a heavy PDF must give up on one clock and never hold the server

const { fetched, destroyed } = vi.hoisted(() => ({ fetched: [] as string[], destroyed: { count: 0 } }));

vi.mock('node:dns/promises', async (actual) => {
  const real = await actual<typeof import('node:dns/promises')>();
  const lookup = (host: string) =>
    host === 'slow-dns.example' ? new Promise(() => undefined) : Promise.resolve([{ address: '93.184.215.14', family: 4 }]);
  return { ...real, default: { ...real, lookup }, lookup };
});

const wait = (ms: number, signal?: AbortSignal | null): Promise<void> =>
  new Promise((done, fail) => {
    const t = setTimeout(done, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      fail(signal.reason);
    });
  });

vi.mock('undici', async (actual) => ({
  ...(await actual<typeof import('undici')>()),
  fetch: async (url: URL | string, init: { signal?: AbortSignal }) => {
    fetched.push(String(url));
    const u = new URL(String(url));
    if (u.hostname === 'slow-hops.example') {
      await wait(40, init.signal);
      return new Response(null, { status: 302, headers: { location: `/hop${fetched.length}` } });
    }
    return new Response('%PDF-1.4 a heavy document', { status: 200, headers: { 'content-type': 'application/pdf' } });
  },
}));

vi.mock('unpdf', () => ({
  getDocumentProxy: async () => ({
    loadingTask: {
      destroy: async () => {
        destroyed.count += 1;
      },
    },
  }),
  extractText: () => new Promise(() => undefined),
}));

afterEach(() => {
  fetched.length = 0;
  destroyed.count = 0;
});

describe('one page read', () => {
  it('gives up on a name that never answers', async () => {
    expect(await readPage('https://slow-dns.example/spec', 50)).toEqual({ failed: 'timeout' });
  }, 2000);

  it('gives up across a redirect chain whose hops are each inside their own timeout', async () => {
    expect(await readPage('https://slow-hops.example/', 100)).toEqual({ failed: 'timeout' });
    expect(fetched.length).toBeLessThan(4);
  }, 2000);

  it('gives up on a PDF whose text never comes, and destroys the document', async () => {
    expect(await readPage('https://pdf.example/datasheet.pdf', 50)).toEqual({ failed: 'timeout' });
    await wait(10);
    expect(destroyed.count).toBe(1);
  }, 2000);
});

describe('the monitor under a burst of answers', () => {
  it('runs two checks at once and counts the rest as skipped', async () => {
    const m = new TradeFigureMonitor(true);
    const pending: ((r: PageRead) => void)[] = [];
    m.read = () => new Promise((r) => pending.push(r));
    const sources: SourceLink[] = [{ name: 'a', url: 'https://a.example/' }];
    for (let i = 0; i < 5; i++) m.check('how long do LED fixtures last', 'They last 3-5 years.', sources);
    expect(pending).toHaveLength(2);
    expect(m.health().checksSkipped).toBe(3);
    for (const done of pending) done({ text: '3-5 year' });
    await wait(10);
    m.check('how long do LED fixtures last', 'They last 3-5 years.', sources);
    expect(pending).toHaveLength(3);
  });
});
