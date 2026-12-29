import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { datesNamed, daysAsked } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// one day asked for must not become its month, and March 31 through March 1 must not become March when the rep said not to swap the period

const read = (text: string, end = '2026-03-31') => daysAsked(datesNamed(text), end);

describe('the days a rep writes', () => {
  it('reads one day as itself', () => {
    expect(read('what were sales on January 1, 2026 only?')).toEqual({
      kind: 'days',
      from: '2026-01-01',
      to: '2026-01-01',
      said: '1 January 2026',
    });
  });

  it('puts a day with no year in the year that has had it', () => {
    expect(read('sales on March 3')).toMatchObject({ from: '2026-03-03' });
    expect(read('sales on December 3')).toMatchObject({ from: '2025-12-03' });
  });

  it('puts a 29 february with no year in the last year that had one', () => {
    expect(read('sales on February 29')).toMatchObject({ kind: 'days', from: '2024-02-29', to: '2024-02-29', said: '29 February 2024' });
    expect(read('sales on February 29', '2028-03-31')).toMatchObject({ from: '2028-02-29' });
    expect(read('sales on February 29', '2028-02-28')).toMatchObject({ from: '2024-02-29' });
  });

  it('reads two days in order as the span between them', () => {
    expect(read('from March 3 to March 17, 2026')).toMatchObject({ kind: 'days', from: '2026-03-03', to: '2026-03-17' });
  });

  it('names a span written backwards and offers it turned round', () => {
    expect(read('from March 31, 2026 through March 1, 2026')).toEqual({
      kind: 'backwards',
      said: '31 March 2026 through 1 March 2026',
      turned: '1 March 2026 to 31 March 2026',
    });
  });
});

// as the live model classifies it, a period question about the account named
class AsLive extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return { ...c, intent: 'period_sales', requiresClarification: false, entities: { ...c.entities, customerName: 'Williams Collective' } };
  }
}

describe('asked of an account', () => {
  it('says a backwards span back and answers no other period', async () => {
    const r = await pipeline({ llm: new AsLive() }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'What were Williams Collective sales from June 30, 2025 through June 1, 2025?',
      'c1',
    );
    expect(r.outcome).toBe('clarify');
    expect(r.answer).toBeNull();
    expect(r.clarificationQuestion).toContain('That range runs backwards, 30 June 2025 through 1 June 2025');
  });
});
