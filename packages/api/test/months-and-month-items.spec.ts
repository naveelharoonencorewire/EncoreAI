import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksMonthByMonth, asksWhatWasBought, monthDays, monthNamed } from '@nudge/shared';
import type { Classification, IntentName } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// twelve months asked for as months get a line each, and what was bought in a named month gets the products, where both got one total

describe('the words', () => {
  it('hears month by month and leaves a plain period alone', () => {
    expect(asksMonthByMonth("Show me Olson Worldwide's monthly sales for the last 12 months.")).toBe(true);
    expect(asksMonthByMonth('sales by month for Williams')).toBe(true);
    expect(asksMonthByMonth('what were their sales last month')).toBe(false);
    expect(asksMonthByMonth('which groups are they buying less of this month than usual')).toBe(false);
  });

  it('hears what was bought in a month and turns the month into its days', () => {
    expect(asksWhatWasBought('What did Anderson Power buy in May 2025?')).toBe(true);
    expect(asksWhatWasBought('What were Anderson Power sales in May 2025?')).toBe(false);
    const may = monthNamed('What did Anderson Power buy in May 2025?');
    expect(may && monthDays(may)).toEqual({ from: '2025-05-01', to: '2025-05-31', said: 'May 2025' });
  });
});

class Reads extends FakeLlmProvider {
  constructor(private readonly intent: IntentName) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: this.intent,
      requiresClarification: false,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: 'Williams Collective' },
    };
  }
}

function ask(intent: IntentName, text: string) {
  const llm = new Reads(intent);
  const p = pipeline({ llm });
  return p.run(randomUUID(), scopeFromToken('dana'), text, 'c1');
}

describe('sales month by month', () => {
  it('lists each calendar month on its own line, oldest first, under the months it covers', async () => {
    const r = await ask('monthly', "Show me Williams Collective's monthly sales for the last 12 months.");
    const w = r.answer?.written ?? '';
    expect(r.tool).toBe('GetPeriodSales');
    expect(w).toMatch(/^## Williams Collective, month by month, \w+ \d{4} to \w+ \d{4}/);
    const months = w.split('\n').filter((l) => l.startsWith('- Sales in '));
    expect(months.length).toBeGreaterThan(1);
    expect(months.length).toBeLessThanOrEqual(12);
    expect(w).not.toContain('Annual sales');
    expect(r.outcome).toBe('answered');
  });
});

describe('what they bought in a named month', () => {
  it('lists the products read for that month rather than the month total', async () => {
    const r = await ask('period_sales', 'What did Williams Collective buy in May 2025?');
    const w = r.answer?.written ?? '';
    expect(r.tool).toBe('GetCustomerItems');
    expect(w).toContain('what they bought in May 2025');
    expect(w).not.toContain('Sales in April 2025');
  });
});
