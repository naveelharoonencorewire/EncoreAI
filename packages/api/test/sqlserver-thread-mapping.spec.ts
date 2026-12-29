import { describe, expect, it } from 'vitest';
import { roleFromDb, roleToDb, toIso, toThreadMessage, toThreadSummary } from '../src/conversation/sqlserver-thread.repository';
import { NUDGE_APP_TABLES, APP_TABLE_LIST, qualified } from '../src/data/app-table-names';

// the repository needs SQL Server, so what is tested is the mapping between a stored row and the contract
describe('role mapping', () => {
  it('stores rep and nudge, not "user" and "assistant"', () => {
    expect(roleToDb('user')).toBe('rep');
    expect(roleToDb('assistant')).toBe('nudge');
  });

  it('round-trips both roles', () => {
    expect(roleFromDb(roleToDb('user'))).toBe('user');
    expect(roleFromDb(roleToDb('assistant'))).toBe('assistant');
  });

  it('treats an unknown stored role as the assistant, never as the rep', () => {
    // mislabelling Nudge's words as the rep's puts invented text in their mouth in their own history, where defaulting the other way is safe
    expect(roleFromDb('system')).toBe('assistant');
    expect(roleFromDb('')).toBe('assistant');
  });
});

describe('date mapping', () => {
  it('accepts a driver Date', () => {
    expect(toIso(new Date('2026-07-28T09:15:00.000Z'))).toBe('2026-07-28T09:15:00.000Z');
  });

  it('accepts a string', () => {
    expect(toIso('2026-07-28T09:15:00.000Z')).toBe('2026-07-28T09:15:00.000Z');
  });
});

describe('thread summary mapping', () => {
  it('uses the maintained counter rather than counting rows', () => {
    const s = toThreadSummary({
      ThreadId: 'abc',
      Title: 'What were my sales',
      StartedAt: new Date('2026-07-28T09:00:00.000Z'),
      MessageCount: 6,
    });
    expect(s).toEqual({
      id: 'abc',
      title: 'What were my sales',
      createdAt: '2026-07-28T09:00:00.000Z',
      messageCount: 6,
    });
  });
});

describe('message mapping', () => {
  const base = {
    MessageId: 'm1',
    Role: 'nudge',
    WrittenText: 'Williams Collective placed 459 orders.',
    Outcome: 'answered',
    DataAsOf: 'June 2025',
    CreatedAt: new Date('2026-07-28T09:01:00.000Z'),
    AnswerJson: null as string | null,
  };

  it('maps a plain answer', () => {
    const m = toThreadMessage(base);
    expect(m.role).toBe('assistant');
    expect(m.text).toBe('Williams Collective placed 459 orders.');
    expect(m.outcome).toBe('answered');
    expect(m.dataAsOf).toBe('June 2025');
    expect(m.answer).toBeNull();
  });

  it('rehydrates the structured answer from its part', () => {
    const answer = { text: 'x', factualClaims: ['Total orders: 459'] };
    const m = toThreadMessage({ ...base, AnswerJson: JSON.stringify(answer) });
    expect(m.answer).toEqual(answer);
  });

  it('survives a malformed stored answer instead of failing the whole history', () => {
    const m = toThreadMessage({ ...base, AnswerJson: '{not json' });
    expect(m.answer).toBeNull();
    expect(m.text).toBe('Williams Collective placed 459 orders.');
  });

  it('keeps the as-of label the answer was built against', () => {
    // an answer read back next year still has to say which data it came from
    const m = toThreadMessage({ ...base, DataAsOf: 'June 2025' });
    expect(m.dataAsOf).toBe('June 2025');
  });

  it('maps a null body to empty text rather than the string "null"', () => {
    expect(toThreadMessage({ ...base, WrittenText: null }).text).toBe('');
  });
});

describe('table names', () => {
  it('lists all seven', () => {
    expect(APP_TABLE_LIST).toHaveLength(7);
  });

  it('keeps the underscore that separates them from the answer layer', () => {
    // the generated answer tables are rebuilt on every load, and the names holding a _ are not
    for (const name of APP_TABLE_LIST) {
      expect(name.startsWith('Nudge_')).toBe(true);
    }
  });

  it('brackets and schema-qualifies, so a renamed table with a space still works', () => {
    expect(qualified('threads')).toBe(`[dbo].[${NUDGE_APP_TABLES.threads}]`);
  });
});
