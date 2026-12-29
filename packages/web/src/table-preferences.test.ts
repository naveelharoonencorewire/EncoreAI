import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readTablePreferences, saveTablePreferences, tablePreferencesOwner } from './table-preferences';

const columns = [
  { id: 'name', label: 'Customer', width: 220 },
  { id: 'value', label: 'Sales', width: 180 },
  { id: 'period', label: 'Period' },
];
let saved: Map<string, string>;
beforeEach(() => {
  saved = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key),
    setItem: (key: string, value: string) => saved.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('frozen-column preferences', () => {
  it('remembers widths and frozen columns per user and table', () => {
    saveTablePreferences('user:revenue', { freeze: 2, widths: { name: 310, value: 200, period: 180 } });
    expect(readTablePreferences('user:revenue', columns)).toMatchObject({ freeze: 2, widths: { name: 310 } });
    expect(readTablePreferences('other:revenue', columns)).toMatchObject({ freeze: 1, widths: { name: 220 } });
    expect(readTablePreferences('user:other-table', columns).freeze).toBe(1);
  });
  it('handles corrupted, obsolete and out-of-range preferences', () => {
    saved.set('nudge:table:a', '{bad');
    expect(readTablePreferences('a', columns).freeze).toBe(1);
    saved.set('nudge:table:a', JSON.stringify({ freeze: 99, widths: { name: -3, value: 99999, removedColumn: 500 } }));
    expect(readTablePreferences('a', columns)).toEqual({ freeze: 2, widths: { name: 96, value: 600, period: 180 } });
  });
  it('still works when browser storage is unavailable', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    });
    expect(readTablePreferences('a', columns).freeze).toBe(1);
    expect(() => saveTablePreferences('a', { freeze: 0, widths: {} })).not.toThrow();
  });
  it('uses stable user/entity claims for preferences without storing access tokens', () => {
    const token = (userId: number, entityId: number, exp: number) => `${btoa(JSON.stringify({ userId, entityId, exp }))}.signature`;
    expect(tablePreferencesOwner(token(8, 1004, 1))).toBe(tablePreferencesOwner(token(8, 1004, 2)));
    expect(tablePreferencesOwner(token(8, 1004, 1))).not.toBe(tablePreferencesOwner(token(9, 1004, 1)));
    expect(tablePreferencesOwner(token(8, 1004, 1))).not.toBe(tablePreferencesOwner(token(8, 1007, 1)));
    expect(tablePreferencesOwner('opaque-secret-token')).toBe('device');
  });
});
