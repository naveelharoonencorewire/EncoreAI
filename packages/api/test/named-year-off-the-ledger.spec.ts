import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { yearAsDays } from '@nudge/shared';
import type { Classification, IntentName } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a year their monthly columns cannot hold whole is read off the dated ledger, and answered when the invoices cover it

const END = '2025-06-30';

describe('a year a rep names', () => {
  it('is the calendar year, or up to where their data ends in the year it ends in', () => {
    expect(yearAsDays('what was their revenue for 2024', END)).toMatchObject({ kind: 'days', from: '2024-01-01', to: '2024-12-31' });
    expect(yearAsDays('7-eleven 2024 sales', END)).toMatchObject({ from: '2024-01-01', to: '2024-12-31' });
    expect(yearAsDays('provide me the revenue for 2025 year to date', END)).toMatchObject({ from: '2025-01-01', to: '2025-06-30' });
    expect(yearAsDays('provide me with 7-eleven revenue for 2025', END)).toMatchObject({ from: '2025-01-01', to: '2025-06-30' });
  });

  it('leaves a quarter, a half, a month and a year after their data to the readers that own them', () => {
    expect(yearAsDays('sales for Q2 of 2024', END)).toBeNull();
    expect(yearAsDays('sales in the first half of 2024', END)).toBeNull();
    expect(yearAsDays('sales in May 2024', END)).toBeNull();
    expect(yearAsDays('can you show me quarters for 2024', END)).toBeNull();
    expect(yearAsDays('monthly sales for 2024', END)).toBeNull();
    expect(yearAsDays('sales for 2026', END)).toBeNull();
    expect(yearAsDays('sales over the last year', END)).toBeNull();
  });
});

function asLive(intent: IntentName): FakeLlmProvider {
  return new (class extends FakeLlmProvider {
    override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
      const c = await super.classify(req);
      return { ...c, intent, requiresClarification: false, entities: { ...c.entities, customerName: 'Williams Collective' } };
    }
  })();
}

describe('asked of an account', () => {
  it('answers a past calendar year from the ledger', async () => {
    const r = await pipeline({ llm: asLive('period_sales') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'does Williams Collective have revenue for 2024?',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toContain('1 January 2024 to 31 December 2024');
    expect(r.answer?.written ?? '').not.toContain("I don't have the whole of 2024");
  });

  it('answers the year their data ends in up to where it ends', async () => {
    const r = await pipeline({ llm: asLive('period_sales') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'provide me the revenue for 2025 year to date for Williams Collective',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toContain('1 January 2025 to 30 June 2025');
  });

  it('reads dates written into a revenue question, rather than answering the trailing year', async () => {
    const r = await pipeline({ llm: asLive('revenue_facts') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'what is the revenue for Williams Collective for Jan. 1st, 2024 through Dec. 31st, 2024',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toContain('1 January 2024 to 31 December 2024');
  });

  it('says a year before their ledger starts is not held', async () => {
    const r = await pipeline({ llm: asLive('period_sales') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'Williams Collective sales for 2022',
      'c1',
    );
    expect(r.outcome).toBe('not_found');
    expect(r.answer?.written ?? '').toContain("I don't have");
  });
});

describe('a year written before the word sales', () => {
  it('is read as the year, rather than every quarter they hold', async () => {
    const r = await pipeline({ llm: asLive('revenue_facts') }).run(
      randomUUID(),
      scopeFromToken('dana'),
      'provide me with Williams Collective 2024 sales',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toContain('1 January 2024 to 31 December 2024');
  });
});
