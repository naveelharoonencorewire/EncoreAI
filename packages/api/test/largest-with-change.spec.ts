import { describe, it, expect } from 'vitest';
import { asksTheLargestAccount, asksTopAccounts, leavesOutTheLargest } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { scopeFromToken } from '../src/auth/permission';
import { toPortfolioEntry } from '../src/data/portfolio-facts';
import type { Classification } from '@nudge/shared';
import { pipeline } from './support/pipeline';

const row = (currentSales: number, previousSales: number | null) => ({
  name: 'POWER SOLUTIONS LLC',
  rank: currentSales,
  currentSales,
  previousSales,
  change: null,
  opportunity: null,
  accounts: null,
  orders: 4600,
});

describe('the largest accounts carry their change beside the two years', () => {
  it('gives the change in dollars and percent, taken from the two figures shown', () => {
    // asked for each account's growth percentage, the rep must not be left to work it out from the two years
    const facts = toPortfolioEntry(row(60700824, 30636417), 'largest').facts;
    expect(facts.map((f) => [f.key, f.display])).toEqual([
      ['sales_this_year', '$60,700,824'],
      ['sales_previous_year', '$30,636,417'],
      ['yoy_sales_change', '$30,064,407'],
      ['yoy_sales_change_pct', '+98.1%'],
    ]);
  });

  it('says nothing was on record the year before rather than a growth of everything', () => {
    const keys = toPortfolioEntry(row(500000, 0), 'largest').facts.map((f) => f.key);
    expect(keys).toEqual(['sales_this_year', 'no_previous_year']);
  });
});

describe('the top accounts are read from the words', () => {
  it('reads a ranking of accounts by size however it is asked', () => {
    expect(
      asksTopAccounts(
        'Answer as a table: top five accounts, current 12-month sales, prior 12-month sales, dollar change, percent change, and rank. State the exact periods.',
      ),
    ).toBe(true);
    expect(asksTopAccounts('For the largest account, calculate current versus prior 12-month growth in dollars and percent')).toBe(true);
    expect(asksTopAccounts('who are my 10 biggest customers')).toBe(true);
  });

  it('leaves products, groups and one named account alone', () => {
    expect(asksTopAccounts('what are their largest product groups')).toBe(false);
    expect(asksTopAccounts('top items across my accounts')).toBe(false);
    expect(asksTopAccounts('how is DYNALECTRIC COMPANY doing')).toBe(false);
  });
});

describe('a table of the top accounts is served rather than refused', () => {
  it('ranks them with the change and says the dates when asked for them', async () => {
    // exactly this table must not be refused as not held across the rep's accounts
    const r = await pipeline().run(
      't1',
      scopeFromToken('dana'),
      'Answer as a table: top five accounts, current 12-month sales, prior 12-month sales, dollar change, percent change, and rank. State the exact periods.',
      'c1',
    );
    expect(r.tool).toBe('GetPortfolio');
    expect(r.answer?.written ?? '').toContain('## your largest accounts by sales');
    expect(r.answer?.written ?? '').toContain('Dates covered: the last 12 months are ');
    // asked as a table, it must not be a list with every figure in a sentence
    expect(r.answer?.written ?? '').toContain('| Rank | Account | Sales in the last 12 months |');
  });
  it('drops the not held note the model added to a ranking it did route to the book', async () => {
    // a served table must not then be followed by "I don't have that across your accounts"
    class FlagsAGap extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        return { ...c, intent: 'portfolio', portfolioView: 'largest', unsupportedTopic: 'across_accounts' };
      }
    }
    const llm = new FlagsAGap();
    const p = pipeline({ llm });
    const r = await p.run(
      't2',
      scopeFromToken('dana'),
      'Answer as a table: top five accounts and their change. State the exact periods.',
      'c1',
    );
    expect(r.answer?.written ?? '').toContain('## your largest accounts by sales');
    expect(r.answer?.written ?? '').not.toContain("I don't have that across your accounts");
  });
  it('drops it from any whole-book view the model routed itself, such as the largest declines', async () => {
    // a whole-book answer never ends by saying it lacks figures across the accounts
    class FlagsAGap extends FakeLlmProvider {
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
    const llm = new FlagsAGap();
    const p = pipeline({ llm });
    const r = await p.run(
      't3',
      scopeFromToken('dana'),
      'Which five customers had the largest dollar sales declines in the current 12 months versus the prior 12 months? Give dollar and percent change, and exact periods.',
      'c1',
    );
    expect(r.tool).toBe('GetPortfolio');
    expect(r.answer?.written ?? '').not.toContain("I don't have that across your accounts");
    // the percent and the dates sit beside the dollar change
    expect(r.answer?.written ?? '').toContain('Year-over-year change in percent');
    expect(r.answer?.written ?? '').toContain('Dates covered: the last 12 months are ');
  });
});

describe('the largest account on its own is answered for that account', () => {
  it('reads one account, not a list', () => {
    expect(asksTheLargestAccount('For the largest account, calculate current versus prior 12-month growth')).toBe(true);
    expect(asksTheLargestAccount('what does my biggest customer buy')).toBe(true);
    expect(asksTheLargestAccount('show my top five accounts')).toBe(false);
    expect(asksTheLargestAccount('who are my largest customers')).toBe(false);
    expect(asksTheLargestAccount('Brief me on my best-selling customer this last quarter.')).toBe(true);
    expect(asksTheLargestAccount('what does my top selling account buy')).toBe(true);
    expect(asksTopAccounts('who are my best-selling customers')).toBe(true);
  });

  it('never reads the largest account left out of a list as asking for it', () => {
    const asked = 'Remove the largest customer from the original list and rerank the remaining four.';
    expect(asksTheLargestAccount(asked)).toBe(false);
    expect(leavesOutTheLargest(asked)).toBe(true);
    expect(leavesOutTheLargest('show the list without my biggest customer')).toBe(true);
    expect(leavesOutTheLargest('what does my biggest customer buy')).toBe(false);
  });

  it('reranks the list without the largest, as many as were asked for', async () => {
    const scope = scopeFromToken('dana');
    const rows = (written: string): string[] => [...written.matchAll(/\n- ([^(\n]+?)(?: \([^)]*\))? - /g)].map((m) => m[1]);
    const top = rows((await pipeline().run('t12', scope, 'Show my top five accounts', 'c1')).answer?.written ?? '');
    class Ranks extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        return { ...c, intent: 'portfolio', portfolioView: 'largest', entities: { ...c.entities, customerName: null } };
      }
    }
    const r = await pipeline({ llm: new Ranks() }).run(
      't13',
      scope,
      'Remove the largest customer from the original list and rerank the remaining one.',
      'c1',
    );
    // the fixture book holds three accounts, so one asked for is told apart from the default
    expect(top.length).toBe(3);
    expect(r.tool).toBe('GetPortfolio');
    expect(rows(r.answer?.written ?? '')).toEqual(top.slice(1, 2));
  });

  it('gives the trend with its working for the account at the top of the ranking', async () => {
    // asked for the largest account's growth with the arithmetic, the answer is that one account with its working, not all five
    const p = pipeline();
    const scope = scopeFromToken('dana');
    const list = await p.run('t3', scope, 'Show my top five accounts', 'c1');
    // the customer number in brackets after the name carries a hyphen of its own, so the name stops before it
    const top = /\n- ([^(\n]+?)(?: \([^)]*\))? - /.exec(list.answer?.written ?? '')?.[1] ?? '';
    // the live model can read it as unsupported, so that is the reading pinned here
    class Unsupported extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        return {
          ...c,
          intent: 'unsupported_request',
          unsupportedTopic: 'across_accounts',
          entities: { ...c.entities, customerName: null },
        };
      }
    }
    const data = new MockDataProvider();
    const llm = new Unsupported();
    const q = pipeline({ llm, data });
    const r = await q.run(
      't4',
      scope,
      'For the largest account, calculate current versus prior 12-month growth in dollars and percent, show the arithmetic, and state the exact period endpoints and data cutoff.',
      'c1',
    );
    expect(top).not.toBe('');
    expect(r.tool).toBe('GetCustomerTrend');
    expect(r.resolvedCustomerName).toBe(top);
    expect(r.answer?.written ?? '').toMatch(/How the changes? (?:is|are) worked out/);
    expect((r.answer?.written ?? '').startsWith(`${top} is your largest account by sales.\n\n`)).toBe(true);
  });
  it('says which account is the largest before its figures', async () => {
    // a bare trend card for one account leaves the rep to guess why that account was the answer
    const r = await pipeline().run('t6', scopeFromToken('dana'), 'Who is my biggest account by sales over the last 12 months?', 'c1');
    const name = r.resolvedCustomerName ?? '';
    expect(name).not.toBe('');
    expect((r.answer?.written ?? '').startsWith(`${name} is your largest account by sales.\n\n`)).toBe(true);
    expect((r.answer?.spoken ?? '').startsWith(`${name} is your largest account by sales. `)).toBe(true);
  });
  it('says it is largest by gross profit when that is what was asked', async () => {
    const r = await pipeline().run('t7', scopeFromToken('dana'), 'Who is my biggest customer by gross profit?', 'c1');
    const name = r.resolvedCustomerName ?? '';
    expect(name).not.toBe('');
    expect((r.answer?.written ?? '').startsWith(`${name} is your largest account by gross profit in the last 12 months.\n\n`)).toBe(true);
  });
  it('picks the best-selling customer over the window the words name, and says so', async () => {
    const scope = scopeFromToken('dana');
    const list = await pipeline().run('t10', scope, 'Who are my largest customers last quarter?', 'c1');
    const top = /\n- ([^(\n]+?)(?: \([^)]*\))? - /.exec(list.answer?.written ?? '')?.[1] ?? '';
    const r = await pipeline().run('t11', scope, 'Brief me on my best-selling customer this last quarter.', 'c1');
    expect(top).not.toBe('');
    expect(r.outcome).not.toBe('clarify');
    expect(r.resolvedCustomerName).toBe(top);
    expect((r.answer?.written ?? '').startsWith(`${top} is your largest account by sales in the last full quarter.\n\n`)).toBe(true);
  });
  it('leaves the line off a question that names the account', async () => {
    const scope = scopeFromToken('dana');
    const first = await pipeline().run('t8', scope, 'Who is my biggest account by sales over the last 12 months?', 'c1');
    const name = first.resolvedCustomerName ?? '';
    const r = await pipeline().run('t9', scope, `How is ${name} trending?`, 'c1');
    expect(r.resolvedCustomerName).toBe(name);
    expect(r.answer?.written ?? '').not.toContain('is your largest account');
  });
  it('takes the trend over the period read the model reached for when no month is named', async () => {
    // "prior 12-month growth ... exact period endpoints" can read as a period question, and must not serve March alone
    class Period extends FakeLlmProvider {
      override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
        const c = await super.classify(req);
        return { ...c, intent: 'period_sales', entities: { ...c.entities, customerName: null } };
      }
    }
    const data = new MockDataProvider();
    const llm = new Period();
    const q = pipeline({ llm, data });
    const r = await q.run(
      't5',
      scopeFromToken('dana'),
      'For the largest account, calculate current versus prior 12-month growth in dollars and percent, show the arithmetic, and state the exact period endpoints and data cutoff.',
      'c1',
    );
    expect(r.tool).toBe('GetCustomerTrend');
  });
});
