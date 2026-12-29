import { describe, it, expect } from 'vitest';
import { asksOneOrder, asksSalesDownOrdersUp } from '@nudge/shared';
import type { Classification } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline, router } from './support/pipeline';

const scope = scopeFromToken('dana');

// both get refused as not held across the book, since no answer table carries last year's orders
class Refuses extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'unsupported_request',
      unsupportedTopic: 'across_accounts',
      entities: { ...c.entities, customerName: null },
    } as Classification;
  }
}

describe('the order count questions are read from the words', () => {
  it('reads the two and leaves their neighbours alone', () => {
    expect(asksSalesDownOrdersUp('List accounts whose sales declined while their order count increased.')).toBe(true);
    expect(asksSalesDownOrdersUp('which customers are placing more orders but buying less')).toBe(true);
    expect(asksSalesDownOrdersUp('which accounts are declining')).toBe(false);
    expect(asksOneOrder('Find a customer with exactly one order in the last 24 months.')).toBe(true);
    expect(asksOneOrder('how many orders has Williams Collective placed')).toBe(false);
  });
});

describe('the accounts selling less on more orders are ranked', () => {
  it('gives the sales change, the order change and the periods', async () => {
    const r = await pipeline({ llm: new Refuses() }).run(
      'o1',
      scope,
      'List accounts whose sales declined while their order count increased. Include exact comparison periods, sales change, order-count change, and the five strongest examples.',
      'c1',
    );
    expect(r.tool).toBe('GetPortfolio');
    const written = r.answer?.written ?? '';
    expect(written).toContain('## accounts selling less on more orders');
    expect(written).toContain('Williams Collective');
    expect(written).toContain('Orders the 12 months before');
    expect(written).toContain('Change in orders +15');
    expect(written).toContain('Dates covered: the last 12 months are ');
    expect(written).not.toContain("I don't have that across your accounts");
  });
});

describe('the accounts with one order in two years are listed', () => {
  it('gives the account, the day and the value', async () => {
    const r = await pipeline({ llm: new Refuses() }).run(
      'o2',
      scope,
      'Find a customer with exactly one order in the last 24 months. Give the customer, order date, and order value.',
      'c1',
    );
    expect(r.tool).toBe('GetPortfolio');
    const written = r.answer?.written ?? '';
    expect(written).toContain('## accounts with exactly one order in the last 24 months');
    expect(written).toContain('Singleton Company - Order value $4,210, Ordered on 2024-12-02');
    expect(written).toContain('Dates covered: the last 24 months are ');
  });
});

describe('the top accounts carry their largest group and why each stands out when asked', () => {
  it('adds both to each row of the ranking', async () => {
    // asked for each account's top product group and why it deserves attention, the two years alone are not an answer
    const r = await pipeline({ llm: new FakeLlmProvider() }).run(
      'o3',
      scope,
      "Rank the top five accounts by current 12-month sales and include each account's sales, growth percentage, top product group, and why it deserves attention.",
      'c1',
    );
    expect(r.tool).toBe('GetPortfolio');
    const written = r.answer?.written ?? '';
    expect(written).toContain('Largest product group');
    expect(written).toContain('Why it stands out');
  });

  it('adds neither to a plain ranking', async () => {
    const r = await pipeline({ llm: new FakeLlmProvider() }).run('o4', scope, 'Show my top five accounts', 'c1');
    expect(r.answer?.written ?? '').not.toContain('Why it stands out');
  });
});

describe('an empty order list passes its own check', () => {
  it('traces the 24 in its wording to the dates it covers', async () => {
    // with no account on one order, "24 months" goes through the fallback as a number nothing served
    const none = { ...scope, custIds: [1, 165], unansweredCustIds: [] };
    const result = await router().runPortfolio({ scope: none, view: 'one_order' });
    expect(result.entries).toHaveLength(0);
    const answer = new AnswerGenerationService(new FakeLlmProvider()).portfolio(result);
    expect(answer.written).toContain('in the last 24 months');
    expect(new ValidationService().validatePortfolio(answer, result).ok).toBe(true);
  });
});

describe('a list of matches says of how many matches', () => {
  it('counts the matches rather than every account held', () => {
    // a count of every account held under five of a few hundred matches reads as five of the whole book
    const said = new AnswerGenerationService(new FakeLlmProvider())
      .portfolio({
        view: 'orders_up_sales_down',
        entries: [{ name: 'SWAM ELECTRIC', rank: 1, facts: [] }],
        accountsConsidered: 6128,
        accountsWithoutData: 0,
        matched: 214,
        startAt: 1,
        nextStartAt: 2,
        asOf: 'March 2026',
        partial: true,
      })
      .factualClaims.filter((c) => c.startsWith('Showing'))
      .join(' ');
    expect(said).toContain('of 214');
    expect(said).not.toContain('6128');
  });
});
