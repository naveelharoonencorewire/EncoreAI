import { describe, it, expect } from 'vitest';
import type { PermissionScope } from '@nudge/shared';
import { CACHE_SWEEP_MS, CacheService, dataCacheKey, scopeHash } from '../src/cache/cache.service';
import { scopeFromToken } from '../src/auth/permission';

describe('CacheService', () => {
  it('stores and retrieves a value', () => {
    const c = new CacheService();
    c.set('k', 42, 1000);
    expect(c.get<number>('k')).toBe(42);
  });

  it('expires entries by TTL', () => {
    const c = new CacheService();
    let t = 0;
    c.now = () => t;
    c.set('k', 1, 100);
    t = 50;
    expect(c.get('k')).toBe(1);
    t = 150;
    expect(c.get('k')).toBeUndefined();
  });

  it('loads once via getOrSet', async () => {
    const c = new CacheService();
    let calls = 0;
    const load = async (): Promise<string> => {
      calls += 1;
      return 'v';
    };
    expect(await c.getOrSet('k', 1000, load)).toBe('v');
    await c.getOrSet('k', 1000, load);
    expect(calls).toBe(1);
  });

  it('lets go of keys asked once and never read again, once they expire', () => {
    const c = new CacheService();
    let t = 0;
    c.now = () => t;
    for (let i = 0; i < 10_000; i++) c.set(`trade|${i}`, i, 1000);
    t = CACHE_SWEEP_MS + 1000;
    c.set('fresh', 1, 1000);
    expect(c.size).toBe(1);
  });

  it('holds no more than its cap, the least recently used going first', () => {
    const c = new CacheService();
    c.maxEntries = 3;
    c.set('a', 1, 1000);
    c.set('b', 2, 1000);
    c.set('c', 3, 1000);
    expect(c.get('a')).toBe(1);
    c.set('d', 4, 1000);
    expect(c.size).toBe(3);
    expect(c.get('b')).toBeUndefined();
    expect([c.get('a'), c.get('c'), c.get('d')]).toEqual([1, 3, 4]);
  });
});

describe('cache key scoping (the leak guard)', () => {
  const key = (s: PermissionScope): string =>
    dataCacheKey({ scope: s, tool: 'GetWhispersByCategory', customerId: 1, period: 'Pricing', dataVersion: 'jun-2025' });

  it('gives different keys to users with different access', () => {
    // a rep without the Pricing feed must never hit a broader-scope cached bundle
    expect(key(scopeFromToken('priya'))).not.toBe(key(scopeFromToken('dana')));
  });

  it('gives identical keys to identical scopes', () => {
    expect(scopeHash(scopeFromToken('priya'))).toBe(scopeHash(scopeFromToken('priya')));
  });
});
