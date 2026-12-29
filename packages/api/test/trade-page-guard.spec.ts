import { afterEach, describe, it, expect, vi } from 'vitest';
import { readPage } from '../src/common/trade-figures.monitor';

// the figure check reads pages a web answer cited, so a page or a redirect pointing inward must never have the server read its own network

const { fetched, stub } = vi.hoisted(() => ({ fetched: [] as string[], stub: { redirectTo: null as string | null } }));

vi.mock('undici', async (actual) => ({
  ...(await actual<typeof import('undici')>()),
  fetch: async (url: URL | string) => {
    fetched.push(String(url));
    if (stub.redirectTo && fetched.length === 1) return new Response(null, { status: 302, headers: { location: stub.redirectTo } });
    return new Response('<p>a page with 480 V on it</p>', { status: 200, headers: { 'content-type': 'text/html' } });
  },
}));

function stubFetch(redirectTo: string | null = null): void {
  stub.redirectTo = redirectTo;
}

afterEach(() => {
  stub.redirectTo = null;
  fetched.length = 0;
});

describe('the trade page reader', () => {
  it.each([
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]:4000/',
    'http://[::FFFF:7F00:1]/',
    'http://[0:0:0:0:0:ffff:127.0.0.1]/',
    'http://[::ffff:169.254.169.254]/latest/meta-data/',
    'http://[::ffff:172.17.0.1]/',
    'http://[::ffff:10.50.2.84]:443/',
    'http://[::7f00:1]/',
    'http://[64:ff9b::a9fe:a9fe]/',
    'http://[fe90::1]/',
    'http://[fd00::1]/',
    'http://localhost/',
  ])('refuses %s without fetching it', async (url) => {
    stubFetch();
    expect(await readPage(url)).toEqual({ failed: 'unreadable' });
    expect(fetched).toEqual([]);
  });

  it('stops at a public page that redirects to a mapped inward address', async () => {
    stubFetch('http://[::ffff:169.254.169.254]/latest/meta-data/');
    expect(await readPage('https://93.184.215.14/spec')).toEqual({ failed: 'unreadable' });
    expect(fetched).toHaveLength(1);
  });

  it.each(['https://93.184.215.14/spec', 'https://[2606:4700:4700::1111]/spec'])('still reads a public address, %s', async (url) => {
    stubFetch();
    const read = await readPage(url);
    expect('text' in read && read.text).toContain('480');
    expect(fetched).toHaveLength(1);
  });
});
