import { describe, expect, it } from 'vitest';
import { toolCallFailure } from '@nudge/shared';

describe('a rep is told what went wrong in words they can act on', () => {
  it('says the session ended rather than naming a status code', () => {
    // not "Sorry, something went wrong: tool-call 401" followed by the offer of a retry that can never work
    for (const status of [401, 403]) {
      const f = toolCallFailure(status);
      expect(f.spoken).toContain('Sign in again');
      expect(f.worthRetrying).toBe(false);
    }
  });

  it('offers another go only where another go could help', () => {
    expect(toolCallFailure(502).worthRetrying).toBe(true);
    expect(toolCallFailure(503).worthRetrying).toBe(true);
    expect(toolCallFailure(429).worthRetrying).toBe(true);
    expect(toolCallFailure(401).worthRetrying).toBe(false);
    expect(toolCallFailure(null).worthRetrying).toBe(false);
  });

  it('never reads a number at a rep', () => {
    for (const status of [401, 403, 429, 500, 502, 503, 418, null]) {
      expect(toolCallFailure(status).spoken).not.toMatch(/\d/);
    }
  });

  it('always says something rather than trailing off', () => {
    for (const status of [401, 500, 429, 404, null]) {
      const said = toolCallFailure(status).spoken;
      expect(said.length).toBeGreaterThan(20);
      expect(said.trim().endsWith('.')).toBe(true);
    }
  });
});
