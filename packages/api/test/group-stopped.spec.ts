import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksWhoStopped, asksWhoStoppedAGroup, SPOKEN_PORTFOLIO_VIEWS } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// asked which customers stopped buying a product group they bought regularly, the answer must not be the accounts that stopped buying altogether

const ASKED =
  'Which United Electric Supply customers stopped buying a product group they had purchased regularly in the prior 12 months? Return five examples with customer ID, product group, prior sales, current sales, and last purchase date.';

// the live classifier can read it as the falling accounts across the book
class ReadsDeclines extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'portfolio',
      portfolioView: 'declines',
      unsupportedTopic: 'across_accounts',
      entities: { ...c.entities, customerName: null },
    };
  }
}

describe('stopping a group is told apart from stopping altogether', () => {
  it('reads the long question as a group, and a plain stop as the account', () => {
    expect(asksWhoStoppedAGroup(ASKED)).toBe(true);
    expect(asksWhoStoppedAGroup('which customers have stopped buying')).toBe(false);
    expect(asksWhoStopped('which customers have stopped buying')).toBe(true);
  });

  it('is never offered to the spoken model, which the words decide for in code', () => {
    expect(SPOKEN_PORTFOLIO_VIEWS).not.toContain('group_stopped');
  });
});

describe('the answer', () => {
  it('names the account, its number, the group, both years and the last day it was bought', async () => {
    const r = await pipeline({ llm: new ReadsDeclines() }).run(randomUUID(), scopeFromToken('dana'), ASKED, 'c1');
    expect(r.tool).toBe('GetPortfolio');
    const written = r.answer?.written ?? '';
    expect(written).toContain('accounts that stopped buying a product group they bought regularly');
    expect(written).toContain('Williams Collective (209245-03)');
    expect(written).toContain('Product group Lighting Controls');
    expect(written).toContain('Sales in it the 12 months before $18,400');
    expect(written).toContain('Sales in it in the last 12 months $0');
    expect(written).toContain('Last bought in it 2024-06-14');
    expect(written).not.toContain("I don't have that across your accounts");
    // how many accounts stopped a group is not counted, so the page never claims the book size as the total
    expect(written).not.toMatch(/Showing \d+ to \d+ of/);
  });
});

describe('the stopped group list out loud', () => {
  it('says the account stopped buying the group, never that it is falling the most', async () => {
    const r = await pipeline({ llm: new ReadsDeclines() }).run(randomUUID(), scopeFromToken('dana'), ASKED, 'c1');
    const spoken = r.answer?.spoken ?? '';
    expect(spoken).toMatch(/stopped buying \S/);
    expect(spoken).not.toContain('falling the most');
  });
});
