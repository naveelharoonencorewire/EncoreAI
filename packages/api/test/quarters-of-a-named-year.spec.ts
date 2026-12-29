import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { quarterNamed, quartersAsked } from '@nudge/shared';
import type { Classification, IntentName } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// quarters asked of a named year are that year's calendar quarters, never the latest quarters of those numbers or all eight held

describe('quarters a rep names', () => {
  it('reads every quarter of a year, or the ones listed', () => {
    expect(quartersAsked('can you just show me the quarters for 2026?')).toEqual({ year: 2026, quarters: [] });
    expect(quartersAsked('provide quarterly sales for 2026')).toEqual({ year: 2026, quarters: [] });
    expect(quartersAsked('Provide revenue per quarter for 2026 year to date')).toEqual({ year: 2026, quarters: [] });
    expect(quartersAsked('what was sales like in 2026 q1, q2, and q3')).toEqual({ year: 2026, quarters: [1, 2, 3] });
    expect(quartersAsked('what about 2026 quarter 3?')).toEqual({ year: 2026, quarters: [3] });
    expect(quartersAsked('Q1 and Q2 of 2025')).toEqual({ year: 2025, quarters: [1, 2] });
  });

  it('leaves a question with no year, or no quarter, alone', () => {
    expect(quartersAsked('show me their sales quarter by quarter')).toBeNull();
    expect(quartersAsked('what were their sales in Q2')).toBeNull();
    expect(quartersAsked('what were their sales in 2025')).toBeNull();
    expect(quartersAsked('quarterly sales for account 2025')).toBeNull();
  });

  it('reads "quarter 3" as the third quarter', () => {
    expect(quarterNamed('what about 2026 quarter 3?')).toBe(3);
    expect(quarterNamed('sales for the quarter 2026')).toBeNull();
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

async function ask(text: string, intent: IntentName = 'period_sales') {
  return pipeline({ llm: asLive(intent) }).run(randomUUID(), scopeFromToken('dana'), text, randomUUID());
}

// the mock holds eight quarters, July 2023 to June 2025
describe('asked of an account', () => {
  it('gives the four quarters of the year named and none of the others', async () => {
    const r = await ask('can you just show me the quarters for 2024?');
    expect(r.outcome).toBe('answered');
    const written = r.answer?.written ?? '';
    for (const q of ['January to March 2024', 'April to June 2024', 'July to September 2024', 'October to December 2024'])
      expect(written).toContain(q);
    expect(written).not.toContain('2023');
    expect(written).not.toContain('2025');
  });

  it('gives the quarters listed, of the year named', async () => {
    const r = await ask('what was sales like in 2024 q1, q2, and q3');
    const written = r.answer?.written ?? '';
    for (const q of ['January to March 2024', 'April to June 2024', 'July to September 2024']) expect(written).toContain(q);
    expect(written).not.toContain('October to December 2024');
  });

  it('gives a quarter of a year the monthly series no longer reaches from the quarters held', async () => {
    const r = await ask('what about 2023 quarter 4?');
    expect(r.outcome).toBe('answered');
    expect(r.answer?.written ?? '').toContain('October to December 2023');
  });

  it('answers a quarter of a year named rather than asking it back', async () => {
    const r = await ask('what about 2024 quarter 3?', 'clarification_required');
    expect(r.outcome).not.toBe('clarify');
    expect(r.answer?.written ?? '').toContain('July 2024 to September 2024');
  });

  it('says which quarters it holds when the year named is outside them', async () => {
    const r = await ask('show me the quarters for 2021');
    expect(r.outcome).toBe('not_found');
    expect(r.answer?.written ?? '').toContain('Their quarters run from 1 July 2023 to 30 June 2025');
  });
});
