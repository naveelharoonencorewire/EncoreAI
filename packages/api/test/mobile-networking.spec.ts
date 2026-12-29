import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IncomingMessage } from 'node:http';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { canonicalOrigin, corsOrigins } from '../src/common/cors';
import { socketOriginAllowed } from '../src/conversation/message-socket';

const CLIENT_URLS = pathToFileURL(resolve(__dirname, '../../web/src/api-url.ts')).href;

function upgrade(origin: string | undefined, host = 'nudge.example.com'): IncomingMessage {
  return { headers: { origin, host } } as IncomingMessage;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('packaged-app origins', () => {
  it('preserves custom-scheme origins without turning them into null', () => {
    expect(canonicalOrigin('capacitor://localhost')).toBe('capacitor://localhost');
    expect(corsOrigins('capacitor://localhost, https://localhost, https://nudge.example.com/')).toEqual([
      'capacitor://localhost',
      'https://localhost',
      'https://nudge.example.com',
    ]);
  });

  it('allows packaged origins only when explicitly configured', () => {
    for (const origin of ['capacitor://localhost', 'https://localhost']) {
      expect(socketOriginAllowed(upgrade(origin), [])).toBe(false);
      expect(socketOriginAllowed(upgrade(origin), corsOrigins(origin))).toBe(true);
    }
    expect(socketOriginAllowed(upgrade('capacitor://localhost.evil.example'), ['capacitor://localhost'])).toBe(false);
  });

  it('keeps existing browser same-origin and cross-origin checks', () => {
    expect(socketOriginAllowed(upgrade('https://nudge.example.com'), [])).toBe(true);
    expect(socketOriginAllowed(upgrade('https://web.example.com'), ['https://web.example.com'])).toBe(true);
    expect(socketOriginAllowed(upgrade('https://untrusted.example.com'), [])).toBe(false);
    expect(socketOriginAllowed(upgrade('capacitor://nudge.example.com'), [])).toBe(false);
  });

  it.each([
    'null',
    '*',
    'file://localhost',
    'javascript:alert(1)',
    'not a URL',
    'https://nudge.example.com/path',
    'https://user:pass@nudge.example.com',
    'capacitor://localhost/path',
  ])('rejects invalid or unsafe origin %s', (origin) => {
    expect(canonicalOrigin(origin)).toBeNull();
    expect(socketOriginAllowed(upgrade(origin), [origin])).toBe(false);
    expect(() => corsOrigins(origin)).toThrow('Invalid NUDGE_CORS_ORIGINS');
  });

  it('rejects a missing origin and does not accept null through the allowlist', () => {
    expect(socketOriginAllowed(upgrade(undefined), [])).toBe(false);
    expect(socketOriginAllowed(upgrade('null'), ['null'])).toBe(false);
  });
});

describe('mobile API URLs', () => {
  it('keeps browser requests relative and derives its socket from the page origin', async () => {
    vi.stubEnv('VITE_API_BASE_URL', '');
    vi.stubGlobal('window', { location: { href: 'https://nudge.example.com/' } });
    const { apiUrl, socketUrl } = await import(CLIENT_URLS);
    expect(apiUrl('/api/auth/session')).toBe('/api/auth/session');
    expect(socketUrl('/api/message/socket')).toBe('wss://nudge.example.com/api/message/socket');
  });

  it('uses the hosted API for REST and sockets instead of the packaged-app address', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.nudge.example.com');
    vi.stubGlobal('window', { location: { href: 'capacitor://localhost/' } });
    const { apiUrl, socketUrl } = await import(CLIENT_URLS);
    expect(apiUrl('/api/realtime/session')).toBe('https://api.nudge.example.com/api/realtime/session');
    expect(socketUrl('/api/message/socket')).toBe('wss://api.nudge.example.com/api/message/socket');
  });

  it('permits local HTTP API development but rejects HTTP in production', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:4000');
    vi.stubEnv('DEV', true);
    vi.stubGlobal('window', { location: { href: 'https://localhost/' } });
    const { apiUrl, socketUrl } = await import(CLIENT_URLS);
    expect(apiUrl('/api/auth/session')).toBe('http://localhost:4000/api/auth/session');
    expect(socketUrl('/api/message/socket')).toBe('ws://localhost:4000/api/message/socket');
    vi.stubEnv('DEV', false);
    expect(() => apiUrl('/api/auth/session')).toThrow('VITE_API_BASE_URL');
  });

  it.each([
    'capacitor://localhost',
    'https://api.example.com/prefix',
    'https://user:pass@api.example.com',
    'https://api.example.com?secret=x',
    'https://api.example.com#fragment',
  ])('rejects an invalid API base %s', async (base) => {
    vi.stubEnv('VITE_API_BASE_URL', base);
    const { apiUrl } = await import(CLIENT_URLS);
    expect(() => apiUrl('/api/auth/session')).toThrow('VITE_API_BASE_URL');
  });
});
