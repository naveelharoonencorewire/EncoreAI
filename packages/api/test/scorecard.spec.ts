import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { asksForScorecard, asksToCompare, comparedNames } from '@nudge/shared';
import type { Classification, RevenueFact } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { CacheService } from '../src/cache/cache.service';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { ValidationService } from '../src/validation/validation.service';
import { EntityResolutionService } from '../src/resolution/entity-resolution.service';
import { RealtimeService } from '../src/realtime/realtime.service';
import { scopeFromToken } from '../src/auth/permission';
import { buildScorecardFacts } from '../src/data/scorecard-facts';
import { scorecardAllowList, scorecardAnswer } from '../src/answer/scorecard-answer';
import { pipeline, router } from './support/pipeline';

const scope = scopeFromToken('dana');

// the live classifier reads each of these its own way, so the failing reading is pinned here, since the fake would not produce it
class Reads extends FakeLlmProvider {
  constructor(private readonly as: Partial<Classification>) {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return { ...c, ...this.as } as Classification;
  }
}

function voice(): RealtimeService {
  const data = new MockDataProvider();
  const cache = new CacheService();
  return new RealtimeService(
    new EntityResolutionService(data, cache),
    router(data, cache),
    new AnswerGenerationService(new FakeLlmProvider()),
    new ValidationService(),
  );
}

describe('a comparison and a card are read from the words', () => {
  it('pulls the names out of how they were written', () => {
    expect(comparedNames('compare varco slash mac to je richrds sales n trends')).toEqual(['varco/mac', 'je richrds']);
    expect(
      comparedNames(
        'Compare POWER SOLUTIONS LLC, BYERS INDUSTRIAL SER, and VARCO/MAC ELECTRICAL across sales growth, margin, and product diversity. Pick the highest-priority account and explain why with numbers.',
      ),
    ).toEqual(['POWER SOLUTIONS LLC', 'BYERS INDUSTRIAL SER', 'VARCO/MAC ELECTRICAL']);
  });

  it('never takes a measure for a name', () => {
    const names = comparedNames(
      'For DYNALECTRIC COMPANY, compare current versus prior 12-month sales, margin trend, order frequency, average order value',
    );
    expect(names.some((n) => /current|prior|margin|order|average/i.test(n))).toBe(false);
  });

  it('counts three measures asked together as a card', () => {
    expect(
      asksForScorecard(
        'For POWER SOLUTIONS LLC, give current 12-month sales, prior 12-month sales, dollar and percent change, top product group, biggest opportunity, and one recommended action.',
      ),
    ).toBe(true);
    expect(
      asksForScorecard(
        'For DYNALECTRIC COMPANY, compare current versus prior 12-month sales, margin trend, order frequency, average order value',
      ),
    ).toBe(true);
    expect(asksForScorecard('what were their sales last year')).toBe(false);
    expect(asksForScorecard('how many orders have they placed')).toBe(false);
    expect(asksToCompare('compare varco slash mac to je richrds')).toBe(true);
  });
});

describe('a card carries both years on every measure its feeds allow', () => {
  const all: RevenueFact[] = [
    { key: 'annual_sales', label: 'Annual sales', value: 15540559, display: '$15,540,559' },
    { key: 'previous_annual_sales', label: 'Previous year sales', value: 10980819, display: '$10,980,819' },
    { key: 'gross_margin_pct', label: 'Gross margin', value: 6.9, display: '6.9%' },
    { key: 'previous_gross_margin_pct', label: 'Previous year gross margin', value: 7.2, display: '7.2%' },
    { key: 'total_orders', label: 'Total orders', value: 2501, display: '2,501' },
    { key: 'average_order_value', label: 'Average order value', value: 6214, display: '$6,214' },
    { key: 'product_groups_purchased', label: 'Product groups purchased', value: 97, display: '97' },
  ];

  it('works the change out from the two figures shown and adds the orders the year before', () => {
    const facts = buildScorecardFacts(all, { orders: 1363, sales: 10980819 }, ['Revenue', 'Operations', 'Pricing']);
    const by = new Map(facts.map((f) => [f.key, f.display]));
    expect(by.get('yoy_sales_change')).toBe('$4,559,740');
    expect(by.get('yoy_sales_change_pct')).toBe('+41.5%');
    expect(by.get('previous_total_orders')).toBe('1,363');
    expect(by.get('previous_average_order_value')).toBe('$8,056');
    expect(facts.find((f) => f.key === 'sales_this_year')?.label).toBe('Sales in the last 12 months');
    // the ledger's own total for the year can differ from the printed line, and the average is the printed line over the printed orders
    const ledgerDiffers = buildScorecardFacts(all, { orders: 1363, sales: 11600000 }, ['Revenue', 'Operations', 'Pricing']);
    expect(ledgerDiffers.find((f) => f.key === 'previous_average_order_value')?.display).toBe('$8,056');
  });

  it('leaves the margins off for a login without the Pricing feed', () => {
    const keys = buildScorecardFacts(all, null, ['Revenue', 'Operations']).map((f) => f.key);
    expect(keys).not.toContain('gross_margin_pct');
    expect(keys).toContain('total_orders');
  });

  // asked for the last 24 months on four measures, two halves with no total over the span is not the answer
  it('takes the 24 months whole, with margin and order value over both years rather than averaged', () => {
    const withProfit: RevenueFact[] = [
      ...all,
      { key: 'gross_profit', label: 'Annual gross profit', value: 1072299, display: '$1,072,299' },
      { key: 'previous_gross_profit', label: 'Previous year gross profit', value: 790619, display: '$790,619' },
    ];
    const facts = buildScorecardFacts(withProfit, { orders: 1363, sales: 10980819 }, ['Revenue', 'Operations', 'Pricing']);
    const by = new Map(facts.map((f) => [f.key, f.display]));
    expect(by.get('two_year_sales')).toBe('$26,521,378');
    // 1,862,918 over 26,521,378, not the 7.05% the two rates average to
    expect(by.get('two_year_gross_margin_pct')).toBe('7.0%');
    expect(by.get('two_year_orders')).toBe('3,864');
    expect(by.get('two_year_average_order_value')).toBe('$6,864');
    const card = {
      accounts: [{ customer: { custId: 1, name: 'Williams Collective', customerType: null }, facts, topGroup: null }],
      covers: null,
      asOf: 'June 2025',
      partial: false,
    };
    const asked = scorecardAnswer(
      card,
      false,
      null,
      'For Williams Collective, the last 24 months of sales, margin, orders and average order value',
    ).written;
    expect(asked).toContain('## Williams Collective, the last 24 months, as the last 12 months against the 12 months before');
    expect(asked).toContain('- Sales over the 24 months: $26,521,378');
    expect(asked).toContain('- Average order value over the 24 months: $6,864');
    expect(
      scorecardAnswer(card, false, null, 'For Williams Collective, current versus prior 12 months of sales, margin and orders').written,
    ).not.toContain('over the 24 months');
  });
});

describe('two named accounts are laid side by side', () => {
  it('compares the two named rather than asking for a third', async () => {
    // asked to compare two of the rep's accounts, it must not ask for the exact names and then which customer
    const r = await pipeline({ llm: new Reads({ intent: 'clarification_required', requiresClarification: true }) }).run(
      's1',
      scope,
      'compare williams collective to hollis partners sales n trends',
      'c1',
    );
    expect(r.tool).toBe('GetAccountScorecard');
    const written = r.answer?.written ?? '';
    expect(written).toContain('## Williams Collective and Hollis Partners side by side');
    expect(written).toContain('| | Williams Collective | Hollis Partners |');
    expect(written).toContain('| Sales in the last 12 months |');
    expect(written).not.toContain("I don't have that across your accounts");
  });

  it('picks one when asked and gives the figures the pick rests on', async () => {
    // three accounts and a pick must not be refused as not held across the book
    const r = await pipeline({ llm: new Reads({ intent: 'unsupported_request', unsupportedTopic: 'across_accounts' }) }).run(
      's2',
      scope,
      'Compare Williams Collective, Hollis Partners, and Singleton Company across sales growth, margin, and product diversity. Pick the highest-priority account and explain why with numbers.',
      'c1',
    );
    expect(r.tool).toBe('GetAccountScorecard');
    expect(r.answer?.written ?? '').toMatch(/\*\*My pick:\*\* Williams Collective/);
    expect(r.answer?.written ?? '').not.toContain("I don't have that across your accounts");
  });
});

describe('one account asked on several measures gets one card', () => {
  it('answers the sales against the year before, the margin and the orders together', async () => {
    // asked for sales against last year, margin, order frequency and average order value, the order bands alone are not the answer
    const r = await pipeline({ llm: new Reads({ intent: 'revenue_facts', focus: 'orders' }) }).run(
      's3',
      scope,
      'For Williams Collective, compare current versus prior 12-month sales, margin trend, order frequency, average order value, and recommend a specific next action.',
      'c1',
    );
    expect(r.tool).toBe('GetAccountScorecard');
    const written = r.answer?.written ?? '';
    expect(written).toContain('## Williams Collective, the last 12 months against the 12 months before');
    expect(written).toContain('Sales the 12 months before');
    expect(written).toContain('**One action:**');
  });

  it('still answers a single measure with its own tool', async () => {
    const r = await pipeline({ llm: new Reads({ intent: 'revenue_facts', focus: 'orders' }) }).run(
      's4',
      scope,
      'how many orders has Williams Collective placed',
      'c1',
    );
    expect(r.tool).toBe('GetRevenueSummary');
  });

  it('answers twelve months against the twelve before as the card, since that is its own frame', async () => {
    // six measures over "the current 12 months" go to the briefing if that phrase counts as a named period
    const r = await pipeline({ llm: new Reads({ intent: 'customer_briefing' }) }).run(
      's5',
      scope,
      'For Williams Collective, summarize the current 12 months versus the prior 12 months: sales, gross margin, order count, average order value, the three largest product groups, and one specific action for my next call. Include exact period dates.',
      'c1',
    );
    expect(r.tool).toBe('GetAccountScorecard');
    expect(r.answer?.written ?? '').toContain('Dates covered:');
  });

  it('still leaves a different counted span to the period it names', async () => {
    const r = await pipeline({ llm: new Reads({ intent: 'revenue_facts' }) }).run(
      's6',
      scope,
      'For Williams Collective, give the last 6 months of sales, gross margin, order count and average order value',
      'c1',
    );
    expect(r.tool).not.toBe('GetAccountScorecard');
  });
});

describe('the same card out loud', () => {
  it('serves two accounts from the spoken tool', async () => {
    const out = await voice().executeToolCall(
      scope,
      {
        sessionId: 'v1',
        callId: 'k1',
        name: 'GetAccountScorecard',
        arguments: { customerName: 'Williams Collective', otherCustomers: 'Hollis Partners', asked: 'compare williams to hollis' },
      },
      randomUUID(),
    );
    expect(out.result.outcome).toBe('answered');
    expect(out.result.written).toContain('Williams Collective and Hollis Partners side by side');
    expect(out.result.figures.some((f) => f.startsWith('Sales in the last 12 months for Hollis Partners'))).toBe(true);
  });

  it('turns a single slice the model reached for into the comparison the rep asked for', async () => {
    const out = await voice().executeToolCall(
      scope,
      {
        sessionId: 'v2',
        callId: 'k2',
        name: 'GetRevenueSummary',
        arguments: { customerName: 'Williams Collective', heard: 'compare Williams Collective with Hollis Partners' },
      },
      randomUUID(),
    );
    expect(out.result.written).toContain('side by side');
  });
});

describe('the largest product groups on one account', () => {
  const money = (value: number, display: string, name: string) => ({
    key: 'group_sales',
    label: `Sales in ${name} in the last 12 months`,
    value,
    display,
  });
  const groups = [
    { name: 'WIRE', sales: money(500000, '$500,000', 'WIRE') },
    { name: 'LIGHTING', sales: money(300000, '$300,000', 'LIGHTING') },
    { name: 'CONDUIT', sales: money(100000, '$100,000', 'CONDUIT') },
  ];
  const card = {
    accounts: [{ customer: { custId: 1, name: 'Power Solutions', customerType: null }, facts: [], topGroup: groups[0], topGroups: groups }],
    covers: null,
    asOf: 'June 2025',
    partial: false,
  };

  it('lists as many as the rep asks for, largest first, and every one is a figure the answer may say', () => {
    const out = scorecardAnswer(card, false, null, 'Power Solutions sales, margin, orders and the three largest product groups');
    expect(out.written).toContain('- Largest product groups: WIRE, $500,000; LIGHTING, $300,000; CONDUIT, $100,000');
    expect(out.factualClaims.join('\n')).toContain('CONDUIT, $100,000');
    expect(scorecardAllowList(card).map((f) => f.display)).toEqual(expect.arrayContaining(['CONDUIT', '$100,000', 'LIGHTING', '$300,000']));
    expect(scorecardAnswer(card, false, null, 'their top two product groups, sales and margin').written).toContain(
      '- Largest product groups: WIRE, $500,000; LIGHTING, $300,000',
    );
  });

  it('keeps the one largest when the groups were not asked for', () => {
    const out = scorecardAnswer(card, false, null, 'Power Solutions sales, margin and orders').written;
    expect(out).toContain('- Largest product group: WIRE, $500,000');
    expect(out).not.toContain('LIGHTING');
  });
});
