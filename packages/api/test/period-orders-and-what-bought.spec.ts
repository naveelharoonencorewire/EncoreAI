import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { asksWhatOneBought } from '../src/pipeline/words';
import { pipeline } from './support/pipeline';

// the model reads both as one account's sales over the window, which held neither an order count nor what was bought
const periodSales = new (class extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'period_sales',
      periodWindow: 'last_quarter',
      byGroup: false,
      requiresClarification: false,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: 'Williams Collective', productName: null },
    };
  }
})();

const ask = (text: string) => pipeline({ llm: periodSales }).run(randomUUID(), scopeFromToken('dana'), text, 'c1');

describe('how many orders in a window', () => {
  it('counts the orders on the dated ledger for those days', async () => {
    const r = await ask('How many orders did Williams Collective place last quarter?');
    const w = r.answer?.written ?? '';
    expect(r.outcome).toBe('answered');
    expect(w).toMatch(/- Orders [^\n]*1 April 2025 to 30 June 2025: \d/);
    expect(r.answer?.spoken ?? '').toMatch(/on \d+ orders?\./);
  });
});

describe('what an account bought in a window', () => {
  it('lists the items they bought in those days', async () => {
    const r = await ask('Remind me what Williams Collective bought last quarter');
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetCustomerItems');
    expect(r.answer?.written ?? '').toContain('1 April 2025 to 30 June 2025');
  });

  it('stops at the number of items asked for', async () => {
    const r = await ask('What top 2 items were bought last quarter?');
    expect(r.tool).toBe('GetCustomerItems');
    expect((r.answer?.written ?? '').split('\n').filter((l) => l.startsWith('- '))).toHaveLength(2);
  });

  it('reads the question from the words', () => {
    expect(asksWhatOneBought('Remind me what Frye Worldwide bought last quarter')).toBe(true);
    expect(asksWhatOneBought('What did Hidalgo order in May?')).toBe(true);
    expect(asksWhatOneBought('What has Frye purchased this year?')).toBe(true);
    expect(asksWhatOneBought('What was the average order size last quarter?')).toBe(false);
    expect(asksWhatOneBought('What were their sales last quarter?')).toBe(false);
  });
});
