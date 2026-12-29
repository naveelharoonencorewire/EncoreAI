import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { securityHeaders } from '../src/common/security-headers';

// the session token lives in localStorage, so the policy saying which scripts may run is what stands between an injected one and the token

const THEME = "\n      (function () { document.documentElement.dataset.theme = 'light'; })();\n    ";
const PAGE = `<!doctype html><html><head><script>${THEME}</script><script type="module" src="/assets/index.js"></script></head><body></body></html>`;

function headersFor(html: string | null): Record<string, string> {
  const set: Record<string, string> = {};
  const res = {
    setHeader: (k: string, v: string | string[]) => {
      set[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v);
    },
    removeHeader: (k: string) => {
      delete set[k.toLowerCase()];
    },
    getHeader: (k: string) => set[k.toLowerCase()],
  };
  let called = false;
  securityHeaders(html)({ headers: {}, method: 'GET', url: '/' } as never, res as never, () => {
    called = true;
  });
  expect(called).toBe(true);
  return set;
}

describe('the security headers on every response', () => {
  it('lets only its own scripts and the one inline theme script run, by its hash', () => {
    const csp = headersFor(PAGE)['content-security-policy'];
    const hash = createHash('sha256').update(THEME).digest('base64');
    expect(csp).toContain(`script-src 'self' 'sha256-${hash}'`);
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    // the live voice session is negotiated with OpenAI from the browser
    expect(csp).toMatch(/connect-src 'self' https:\/\/api\.openai\.com/);
  });

  it('pins HTTPS for the host alone, refuses framing and sniffing, and says nothing of the server', () => {
    const h = headersFor(PAGE);
    expect(h['strict-transport-security']).toMatch(/^max-age=\d+$/);
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['referrer-policy']).toBe('no-referrer');
  });

  it('still sends a policy when no built page is there to read', () => {
    expect(headersFor(null)['content-security-policy']).toContain("script-src 'self'");
  });
});
