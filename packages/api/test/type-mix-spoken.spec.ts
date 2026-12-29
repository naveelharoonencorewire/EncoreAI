import { describe, it, expect } from 'vitest';
import type { PortfolioResult } from '@nudge/shared';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

const answers = new AnswerGenerationService(new FakeLlmProvider());

describe('the customer types read out', () => {
  it('says the types are ranked by sales, and reads each one its sales in that order', async () => {
    const r = await router().runPortfolio({ scope: scopeFromToken('dana'), view: 'type_mix' });
    expect(r.entries.length).toBeGreaterThan(1);
    const sales = r.entries.map((e) => e.facts[0]);
    expect(sales.every((f) => f?.key === 'sales_this_year')).toBe(true);
    const values = sales.map((f) => f?.value ?? 0);
    expect(values).toEqual([...values].sort((a, b) => b - a));
    const spoken = answers.portfolio(r).spoken;
    // a list ranked by sales opened as the type with most accounts claims a count ranking the list does not have
    expect(spoken).not.toContain('Most of your accounts');
    expect(spoken).toContain(`${r.entries[0].name} is your largest customer type by sales, ${sales[0]?.display}`);
    const at = sales.map((f) => spoken.indexOf(f?.display ?? '?'));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('keeps the count line where the types carry no sales and are ranked by how many accounts they hold', () => {
    const count = (name: string, n: number) => ({
      name,
      rank: n,
      facts: [{ key: 'accounts_of_type', label: 'Accounts of this type', display: String(n), value: n }],
    });
    const result = {
      view: 'type_mix',
      entries: [count('Contractor', 12), count('Industrial', 5)],
      accountsConsidered: 17,
      startAt: 1,
      nextStartAt: null,
      partial: false,
      asOf: 'June 2025',
      group: null,
    } as unknown as PortfolioResult;
    const spoken = answers.portfolio(result).spoken;
    expect(spoken).toContain('Most of your accounts are Contractor, 12 of them.');
    expect(spoken).toContain('Industrial 5');
  });
});
