import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksAboutBoth, comparedNames, namesBetween } from '@nudge/shared';
import type { Classification, GeneratedAnswer } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { CustomerRecord } from '../src/data/data-provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { scopeFromToken } from '../src/auth/permission';
import { pipeline } from './support/pipeline';

// a question about two accounts gets each account's own answer to what was asked, in turn, and the 12-month card only for a plain compare

const scope = scopeFromToken('dana');

describe('two accounts named in one question', () => {
  it('are read after "for", "of" and "between" without a compare word', () => {
    expect(namesBetween('I want the last month sales for acme supply and baxter inc customers')).toEqual(['acme supply', 'baxter inc']);
    expect(namesBetween('which customer between Baxter Inc and Acme Supply corp had drop in sales the last 3 months?')).toEqual([
      'Baxter Inc',
      'Acme Supply corp',
    ]);
    expect(namesBetween('the last month sales of Baxter and Acme again')).toEqual(['Baxter', 'Acme']);
  });

  it('are not read from a name joined to a second question', () => {
    expect(namesBetween('what are the top groups for acme and how are they trending')).toEqual([]);
    expect(namesBetween('sales last month for acme')).toEqual([]);
  });

  it('are read after a compare word that opens on the measure and period', () => {
    expect(comparedNames('compare the last month sales of Baxter and Acme')).toEqual(['Baxter', 'Acme']);
    expect(comparedNames('compare the gross profit between baxter and acme')).toEqual(['baxter', 'acme']);
    expect(comparedNames('compare williams collective to hollis partners sales n trends')).toEqual([
      'williams collective',
      'hollis partners',
    ]);
  });

  it('are the last two answered when the rep says both or those 2', () => {
    expect(asksAboutBoth('can I have the sales for the last month for both customers')).toBe(true);
    expect(asksAboutBoth('so, between those 2 customers which was having drop in sales and which was having an increase?')).toBe(true);
    expect(asksAboutBoth('how about both?')).toBe(true);
    expect(asksAboutBoth('sales last month for williams collective')).toBe(false);
  });
});

class Reads extends FakeLlmProvider {
  constructor(private readonly as: Partial<Classification>) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return { ...c, requiresClarification: false, missingRequiredFields: [], clarificationQuestion: null, ...this.as } as Classification;
  }
}

const lastMonth: Partial<Classification> = { intent: 'period_sales', periodWindow: 'last_month' };

describe('a question about two accounts', () => {
  it('answers each account in turn without a compare word', async () => {
    const r = await pipeline({ llm: new Reads(lastMonth) }).run(
      randomUUID(),
      scope,
      'I want the last month sales for williams collective and hollis partners customers',
      'c1',
    );
    expect(r.outcome).toBe('answered');
    expect(r.tool).toBe('GetPeriodSales');
    const written = r.answer?.written ?? '';
    expect(written).toMatch(/## Williams Collective/);
    expect(written).toMatch(/## Hollis Partners/);
    expect(written.indexOf('## Williams Collective')).toBeLessThan(written.indexOf('## Hollis Partners'));
  });

  it('answers the period asked for each account when a compare names one, not the 12-month card', async () => {
    const r = await pipeline({ llm: new Reads(lastMonth) }).run(
      randomUUID(),
      scope,
      'compare the last month sales of williams collective and hollis partners',
      'c2',
    );
    expect(r.tool).toBe('GetPeriodSales');
    expect(r.answer?.written ?? '').not.toContain('side by side');
    expect(r.answer?.written ?? '').toMatch(/## Hollis Partners/);
  });

  it('keeps the side-by-side card for a plain compare', async () => {
    const r = await pipeline({ llm: new Reads({ intent: 'trend_facts' }) }).run(
      randomUUID(),
      scope,
      'compare williams collective and hollis partners',
      'c3',
    );
    expect(r.tool).toBe('GetAccountScorecard');
    expect(r.answer?.written ?? '').toContain('## Williams Collective and Hollis Partners side by side');
  });

  it('reads "both customers" as the last two accounts answered', async () => {
    const p = pipeline({ llm: new Reads({ ...lastMonth, entities: { customerName: null } as Classification['entities'] }) });
    const session = randomUUID();
    await p.run(session, scope, 'compare williams collective and hollis partners', 'c4');
    const r = await p.run(session, scope, 'can I have the sales for the last month for both customers', 'c5');
    expect(r.tool).toBe('GetPeriodSales');
    const written = r.answer?.written ?? '';
    expect(written).toMatch(/## Williams Collective/);
    expect(written).toMatch(/## Hollis Partners/);
  });
});

describe('"compare their sales" straight after an answer about two accounts', () => {
  const sixMonths: Partial<Classification> = { intent: 'period_sales', periodWindow: 'last_6_months' };
  // the model can leave the account out of "their", or fill in the one in play, which is the last of the two answered
  const readsTheirAs = (customerName: string | null) =>
    new (class extends Reads {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        return /\btheir\b/i.test(req.text) ? ({ ...c, entities: { ...c.entities, customerName } } as Classification) : c;
      }
    })(sixMonths);

  for (const [how, named] of [
    ['naming no account', null],
    ['naming the account in play', 'Hollis Partners'],
  ] as const) {
    it(`answers both accounts, read ${how}`, async () => {
      const p = pipeline({ llm: readsTheirAs(named) });
      const session = randomUUID();
      const first = await p.run(session, scope, 'compare the last 6 months sales of williams collective and hollis partners', 'a1');
      expect(first.answer?.written ?? '').toMatch(/## Williams Collective/);
      const r = await p.run(session, scope, 'can you compare their sales', 'a2');
      expect(r.outcome).toBe('answered');
      const written = r.answer?.written ?? '';
      expect(written).toMatch(/Williams Collective/);
      expect(written).toMatch(/Hollis Partners/);
    });
  }

  it('keeps one account in play for "their" when the turn before was about one account', async () => {
    const p = pipeline({ llm: readsTheirAs(null) });
    const session = randomUUID();
    await p.run(session, scope, 'compare the last 6 months sales of williams collective and hollis partners', 'b1');
    await p.run(session, scope, 'what were the last 6 months sales of hollis partners', 'b2');
    const r = await p.run(session, scope, 'can you compare their sales', 'b3');
    expect(r.answer?.written ?? '').not.toMatch(/Williams Collective/);
  });

  it('keeps the account in play for "their" without a compare word', async () => {
    const p = pipeline({ llm: readsTheirAs(null) });
    const session = randomUUID();
    await p.run(session, scope, 'compare the last 6 months sales of williams collective and hollis partners', 'c1');
    const r = await p.run(session, scope, 'what are their sales', 'c2');
    expect(r.answer?.written ?? '').not.toMatch(/Williams Collective/);
  });
});

describe('a gross profit compare routed to a period its words do not name', () => {
  it('answers each account with their margin over the year', async () => {
    const r = await pipeline({ llm: new Reads(lastMonth) }).run(
      randomUUID(),
      scope,
      'compare the gross profit between williams collective and hollis partners',
      'c8',
    );
    expect(r.tool).toBe('GetRevenueSummary');
    const written = r.answer?.written ?? '';
    expect(written).toMatch(/## Williams Collective, over the last year[\s\S]*## Hollis Partners, over the last year/);
    expect(written).toMatch(/gross profit/i);
  });

  it('keeps the period when the words name one', async () => {
    const r = await pipeline({ llm: new Reads(lastMonth) }).run(
      randomUUID(),
      scope,
      'compare the gross profit last month between williams collective and hollis partners',
      'c9',
    );
    expect(r.tool).toBe('GetPeriodSales');
  });
});

// the router reads the carried period again on "and what about williams?", as it did after the run of last-month questions
class NamesOne extends FakeLlmProvider {
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    const one = /williams/i.test(req.text) && !/hollis/i.test(req.text) ? 'Williams Collective' : null;
    return {
      ...c,
      ...lastMonth,
      requiresClarification: false,
      missingRequiredFields: [],
      clarificationQuestion: null,
      entities: { ...c.entities, customerName: one },
    } as Classification;
  }
}

describe('"and what about A?" after an answer about A and B', () => {
  it('answers the same question of A again, though A was just given it, and not for an empty month', async () => {
    const p = pipeline({ llm: new NamesOne() });
    const session = randomUUID();
    const both = await p.run(session, scope, 'compare the gross profit between williams collective and hollis partners', 'c13');
    expect(both.resolvedCustomerName).toBe('Williams Collective and Hollis Partners');
    const r = await p.run(session, scope, 'and what about williams?', 'c14');
    expect(r.outcome).toBe('answered');
    expect(r.resolvedCustomerName).toBe('Williams Collective');
    expect(r.answer?.written ?? '').toMatch(/gross profit/i);
    expect(r.answer?.written ?? '').not.toMatch(/I don't have revenue figures|been through that/);
  });
});

describe('one account asked about after a compare that gave it', () => {
  it('answers it for that account, then for the other on "and what about"', async () => {
    const p = pipeline({ llm: new Reads({ intent: 'revenue_facts' }) });
    const session = randomUUID();
    await p.run(session, scope, 'Compare the gross profit between williams collective and hollis partners', 'c15');
    const one = await p.run(session, scope, "what is hollis partners's gross profit?", 'c16');
    expect(one.outcome).toBe('answered');
    expect(one.resolvedCustomerName).toBe('Hollis Partners');
    expect(one.tool).toBe('GetRevenueSummary');
    const other = await p.run(session, scope, 'and what about williams collective?', 'c17');
    expect(other.outcome).toBe('answered');
    expect(other.resolvedCustomerName).toBe('Williams Collective');
    expect(other.tool).toBe('GetRevenueSummary');
  });
});

describe('what no tool holds, asked about two named accounts', () => {
  it('never says the accounts have to be checked one at a time', async () => {
    const r = await pipeline({ llm: new Reads({ ...lastMonth, unsupportedTopic: 'across_accounts' }) }).run(
      randomUUID(),
      scope,
      'last month sales for williams collective and hollis partners',
      'c11',
    );
    expect(r.answer?.written ?? '').not.toContain('across your accounts');
  });

  it('says any other gap once, under the last account', async () => {
    const r = await pipeline({ llm: new Reads({ ...lastMonth, unsupportedTopic: 'price_overrides' }) }).run(
      randomUUID(),
      scope,
      'last month sales for williams collective and hollis partners',
      'c12',
    );
    const written = r.answer?.written ?? '';
    expect(written.split('which individual prices were overridden').length - 1).toBe(1);
    expect(written.indexOf('which individual prices were overridden')).toBeGreaterThan(written.indexOf('## Hollis Partners'));
  });
});

// another account called HOLLIS outright, as ACME can sit beside ACME SUPPLY CO
class AlsoHollis extends MockDataProvider {
  override async listCustomers(custIds: number[]): Promise<CustomerRecord[]> {
    const own = await super.listCustomers(custIds);
    return custIds.includes(999) ? [...own, { custId: 999, name: 'HOLLIS', customerType: null, accountNumber: null, aliases: [] }] : own;
  }
}

describe('a short name after answers about an account', () => {
  it('means the account already talked about, not another of that whole name', async () => {
    const wider = { ...scope, custIds: [...scope.custIds, 999] };
    const p = pipeline({ llm: new Reads(lastMonth), data: new AlsoHollis() });
    const session = randomUUID();
    await p.run(session, wider, 'compare williams collective and hollis partners', 'c6');
    const r = await p.run(session, wider, 'compare the last month sales of williams and hollis', 'c7');
    const written = r.answer?.written ?? '';
    expect(written).toMatch(/## Hollis Partners/);
    expect(written).not.toMatch(/## HOLLIS\b/);
  });
});

describe('answers joined in turn', () => {
  it('keep every row of each, even a row the first already printed', () => {
    const part = (name: string): GeneratedAnswer => ({
      spoken: `${name} had nothing last month.`,
      written: `## ${name}\n- Sales in the last month: $0`,
      factualClaims: ['$0'],
      suggestedTalkingPoints: [],
    });
    const joined = new AnswerGenerationService(new FakeLlmProvider()).inTurn([part('A'), part('B')]);
    expect(joined.written).toBe('## A\n- Sales in the last month: $0\n\n## B\n- Sales in the last month: $0');
    expect(joined.spoken).toBe('A had nothing last month. B had nothing last month.');
  });
});
