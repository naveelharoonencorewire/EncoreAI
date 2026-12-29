import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { BIGGEST_ISSUE, CALL_PREP_BRIEF, callPrepBrief } from '@nudge/shared';
import type { AccountComparison, AccountScorecard, CallPrepDraft, Classification, GeneratedAnswer, MetricFact } from '@nudge/shared';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import type { CallPrepInput } from '../src/llm/llm.provider';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { scopeFromToken } from '../src/auth/permission';
import { biggestIssue } from '../src/answer/scorecard-answer';
import { pipeline } from './support/pipeline';

// the action and the question rest on the account's largest problem, which code picks, so the model cannot settle on whichever line it found easiest

function fact(key: string, value: number, display: string): MetricFact {
  return { key, label: key, value, display };
}

function card(facts: MetricFact[]): AccountScorecard {
  return {
    customer: { custId: 1, name: 'Power Solutions LLC' } as AccountScorecard['customer'],
    facts,
    topGroup: { name: 'WIRE', sales: null },
  };
}

const salesUpMarginDown = [
  fact('sales_this_year', 60700824, '$60,700,824'),
  fact('sales_previous_year', 30636417, '$30,636,417'),
  fact('gross_margin_pct', 8.7, '8.7%'),
  fact('previous_gross_margin_pct', 13.1, '13.1%'),
  fact('total_orders', 4569, '4,569'),
  fact('previous_total_orders', 3460, '3,460'),
];

describe('the biggest issue on a card', () => {
  it('is the margin when sales doubled and the margin fell four points', () => {
    expect(biggestIssue(card(salesUpMarginDown))).toBe('Gross margin fell from 13.1% the 12 months before to 8.7% in the last 12 months');
  });

  it('is the sales once they fell a tenth or more, whatever the margin did', () => {
    const facts = [fact('sales_this_year', 80, '$80'), fact('sales_previous_year', 100, '$100'), ...salesUpMarginDown.slice(2)];
    expect(biggestIssue(card(facts))).toBe('Sales fell from $100 the 12 months before to $80 in the last 12 months');
  });

  it('is a small sales dip when the margin held', () => {
    const facts = [
      fact('sales_this_year', 97, '$97'),
      fact('sales_previous_year', 100, '$100'),
      fact('gross_margin_pct', 13, '13.0%'),
      fact('previous_gross_margin_pct', 13.4, '13.4%'),
    ];
    expect(biggestIssue(card(facts))).toMatch(/^Sales fell/);
  });

  it('is nothing when every measure rose', () => {
    const facts = [
      fact('sales_this_year', 120, '$120'),
      fact('sales_previous_year', 100, '$100'),
      fact('gross_margin_pct', 14, '14.0%'),
      fact('previous_gross_margin_pct', 13, '13.0%'),
    ];
    expect(biggestIssue(card(facts))).toBeNull();
  });
});

describe('the concern line when nothing fell by much', () => {
  const concern = (facts: MetricFact[]): string => {
    const answer: GeneratedAnswer = { spoken: 'x', written: 'x', factualClaims: ['x'], suggestedTalkingPoints: [] };
    const c = { accounts: [card(facts)], asOf: 'April 2026' } as unknown as AccountComparison;
    return new AnswerGenerationService(new FakeLlmProvider()).withConcern(answer, c).written.split('\n')[0] ?? '';
  };
  const salesAndOrdersUp = [
    fact('sales_this_year', 120, '$120'),
    fact('sales_previous_year', 100, '$100'),
    fact('total_orders', 50, '50'),
    fact('previous_total_orders', 40, '40'),
  ];

  it('names a margin that slipped under a point, never saying nothing fell', () => {
    const facts = [...salesAndOrdersUp, fact('gross_margin_pct', 23.1, '23.1%'), fact('previous_gross_margin_pct', 23.9, '23.9%')];
    expect(concern(facts)).toBe(
      'Biggest concern: nothing on their card fell by much. Gross margin slipped from 23.9% to 23.1% on the year, and sales and orders held or rose.',
    );
  });

  it('says nothing has fallen when every measure held or rose', () => {
    const facts = [
      ...salesAndOrdersUp,
      fact('gross_margin_pct', 14, '14.0%'),
      fact('previous_gross_margin_pct', 13, '13.0%'),
      fact('average_order_value', 2.5, '$2.50'),
      fact('previous_average_order_value', 2.5, '$2.50'),
    ];
    expect(concern(facts)).toBe(
      'Biggest concern: nothing on their card has fallen. Sales, margin, orders and order value all held or rose on the year.',
    );
  });

  it('names an order value that slipped under a tenth beside the margin', () => {
    const facts = [
      ...salesAndOrdersUp,
      fact('gross_margin_pct', 23.1, '23.1%'),
      fact('previous_gross_margin_pct', 23.9, '23.9%'),
      fact('average_order_value', 2.4, '$2.40'),
      fact('previous_average_order_value', 2.5, '$2.50'),
    ];
    expect(concern(facts)).toBe(
      'Biggest concern: nothing on their card fell by much. Gross margin slipped from 23.9% to 23.1% and order value from $2.50 to $2.40 on the year, and sales and orders held or rose.',
    );
  });

  it('counts a change too small to show as held', () => {
    const facts = [...salesAndOrdersUp, fact('gross_margin_pct', 13.1, '13.1%'), fact('previous_gross_margin_pct', 13.12, '13.1%')];
    expect(concern(facts)).toMatch(/^Biggest concern: nothing on their card has fallen\./);
  });

  it('claims nothing about a margin the card does not carry', () => {
    expect(concern(salesAndOrdersUp)).toBe('Biggest concern: nothing on their card has fallen. Sales and orders held or rose on the year.');
  });
});

class Captures extends FakeLlmProvider {
  seen: string[][] = [];
  override async callPrep(input: CallPrepInput): Promise<CallPrepDraft> {
    this.seen.push([...input.facts]);
    return super.callPrep(input);
  }
}

describe('what the action is drawn from', () => {
  it('puts the biggest issue first, labelled, and the brief says to rest on it', async () => {
    const llm = new Captures();
    const answer: GeneratedAnswer = { spoken: 'x', written: 'x', factualClaims: ['x'], suggestedTalkingPoints: [] };
    const c = { accounts: [card(salesUpMarginDown)], asOf: 'April 2026' } as unknown as AccountComparison;
    await new AnswerGenerationService(llm).withAction(answer, c, 'one specific action for my next call');
    expect(llm.seen[0]?.[0]).toBe(`${BIGGEST_ISSUE}: Gross margin fell from 13.1% the 12 months before to 8.7% in the last 12 months`);
    expect(callPrepBrief(llm.seen[0] ?? [])).toContain(`"${BIGGEST_ISSUE}:"`);
  });

  it('leaves the brief as it was when no line is marked, as on a briefing', () => {
    expect(callPrepBrief(['Their largest product category is IAD'])).toBe(CALL_PREP_BRIEF);
  });
});

class ReadsAGroupView extends Captures {
  constructor(private readonly view: 'decline' | 'size') {
    super();
  }
  override async classify(req: Parameters<FakeLlmProvider['classify']>[0]): Promise<Classification> {
    const c = await super.classify(req);
    return {
      ...c,
      intent: 'group_performance',
      groupView: this.view,
      requiresClarification: false,
      missingRequiredFields: [],
      entities: { ...c.entities, customerName: 'Williams Collective' },
    };
  }
}

async function questionFacts(view: 'decline' | 'size'): Promise<string[]> {
  const llm = new ReadsAGroupView(view);
  const p = pipeline({ llm });
  await p.run(
    randomUUID(),
    scopeFromToken('dana'),
    'For Williams Collective, which product groups fell most, and one question I should ask the customer.',
    'c1',
  );
  return llm.seen[0] ?? [];
}

describe('what the question beside a group list is drawn from', () => {
  it('marks the group that fell most as the biggest issue', async () => {
    const facts = await questionFacts('decline');
    expect(facts[0]).toMatch(new RegExp(`^${BIGGEST_ISSUE}: `));
    expect(facts.slice(1).some((f) => f.startsWith(BIGGEST_ISSUE))).toBe(false);
  });

  it('marks nothing on a list ranked by size, where the top line is no problem', async () => {
    const facts = await questionFacts('size');
    expect(facts.length).toBeGreaterThan(0);
    expect(facts.some((f) => f.startsWith(BIGGEST_ISSUE))).toBe(false);
  });
});
