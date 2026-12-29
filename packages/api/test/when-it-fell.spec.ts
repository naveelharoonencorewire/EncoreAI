import { describe, it, expect } from 'vitest';
import type { Classification, QuarterSales } from '@nudge/shared';
import { asksWhenItFell } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { ConversationStateStore } from '../src/conversation/state.store';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// asking when sales started dropping wants a point in time, which the year on year trend cannot give

const ENDS = ['2024-12-31', '2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30'];

class Quarters extends MockDataProvider {
  constructor(private readonly sales: number[]) {
    super();
  }
  override async getQuarterlySales(_custId: number): Promise<QuarterSales[]> {
    return ENDS.map((end, i) => ({ end, sales: this.sales[i] }));
  }
}

class TrendTurn extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'trend_facts',
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      alsoAsked: [],
      entities: { customerName: null, productName: null, period: null, region: null },
    } as Classification;
  }
}

const scope = scopeFromToken('dana');
const williams = { custId: 1, name: 'Williams Collective', customerType: 'Government' };

async function ask(text: string, sales: number[]) {
  const store = new ConversationStateStore();
  const p = pipeline({ llm: new TrendTurn(), data: new Quarters(sales), state: store });
  const session = `s${Math.random()}`;
  const state = store.getOrCreate(session, scope);
  state.restoreTried = true;
  state.activeCustomer = williams;
  return p.run(session, scope, text, 'c1');
}

describe('when their sales started dropping', () => {
  it('reads the questions that ask when a fall began, and not the ones that ask how much', () => {
    for (const q of [
      'When did their sales start dropping?',
      'when did they start to slip',
      'When did the decline start?',
      'Since when have they been down?',
    ])
      expect(asksWhenItFell(q)).toBe(true);
    for (const q of ['How much have their sales dropped?', 'When did they last order?', 'Are they down on last year?'])
      expect(asksWhenItFell(q)).toBe(false);
  });

  it('answers from the quarters with the quarter it fell after', async () => {
    const r = await ask('When did their sales start dropping?', [300_000, 320_000, 410_000, 250_000, 120_000, 40_000, 2_000, 500]);
    expect(r.tool).toBe('GetPeriodSales');
    const written = r.answer?.written ?? '';
    expect(written).toContain(
      'Their sales started dropping after April to June 2025, their largest quarter of the last two years at $410,000.',
    );
    expect(written).toContain('The sharpest fall came in July to September 2025: $410,000 the quarter before and $250,000 in it.');
    expect(written).toContain('The latest, July to September 2026, was $500.');
    expect(r.answer?.spoken).toContain('started dropping after April to June 2025');
  });

  it('says the fall may have begun earlier when the first quarter is the largest, and names the sharpest fall', async () => {
    const r = await ask('When did their sales start dropping?', [520_494, 458_116, 173_378, 1_088, 677, 170, 532, 151]);
    const written = r.answer?.written ?? '';
    expect(written).toContain('October to December 2024 at $520,494, the first of these eight, so the fall may have begun earlier.');
    expect(written).toContain('The sharpest fall came in April to June 2025: $458,116 the quarter before and $173,378 in it.');
  });

  it('says the quarters show no fall when the latest is the largest', async () => {
    const r = await ask('When did their sales start dropping?', [100, 200, 300, 400, 500, 600, 700, 800]);
    expect(r.answer?.written).toContain('so these quarters show no fall');
  });
});
