import { describe, it, expect } from 'vitest';
import { offlineRefusal } from '../src/common/offline-guard';

// a server missing its model key or its database settings would serve canned answers about a demo book to real reps

const sql = { NUDGE_SQL_SERVER: 's', NUDGE_SQL_DATABASE: 'd', NUDGE_SQL_USER: 'u', NUDGE_SQL_PASSWORD: 'p' };

describe('starting on the offline doubles', () => {
  it('starts with the model key and all four database settings', () => {
    expect(offlineRefusal({ OPENAI_API_KEY: 'k', ...sql })).toBeNull();
  });

  it('refuses with no model key, and names it', () => {
    expect(offlineRefusal({ ...sql })).toMatch(/^missing OPENAI_API_KEY, so it would answer from the offline doubles/);
  });

  it('refuses with a database setting missing, and names them', () => {
    const r = offlineRefusal({ OPENAI_API_KEY: 'k', ...sql, NUDGE_SQL_PASSWORD: '' });
    expect(r).toContain('missing NUDGE_SQL_SERVER, NUDGE_SQL_DATABASE, NUDGE_SQL_USER and NUDGE_SQL_PASSWORD');
    expect(r).toContain('Set NUDGE_OFFLINE=1');
  });

  it('refuses with neither, naming both', () => {
    expect(offlineRefusal({})).toContain('missing OPENAI_API_KEY, and NUDGE_SQL_SERVER');
  });

  it('starts on the doubles when NUDGE_OFFLINE is 1, and only then', () => {
    expect(offlineRefusal({ NUDGE_OFFLINE: '1' })).toBeNull();
    expect(offlineRefusal({ NUDGE_OFFLINE: 'true' })).not.toBeNull();
  });
});
