import { describe, it, expect } from 'vitest';
import type { AccountItemList, GeneratedAnswer, Whisper, WhisperBundle } from '@nudge/shared';
import { ValidationService } from '../src/validation/validation.service';

// a digit in the account's name, as in 1TRAQ, is a name and not a figure; spoken and written are one text here, so a violation counts twice

const customer = { custId: 160454, name: '1TRAQ', customerType: null };

function list(): AccountItemList {
  return {
    customer,
    source: 'MainSlsHist',
    title: 'items they bought from 14 August 2024 to 12 August 2025 and have not bought since',
    items: [
      {
        label: 'App Supply (RTL -3238080)',
        facts: [{ key: 'sales', label: 'Sales in that period', value: 3598, display: '$3,598' }],
      },
    ],
    asOf: 'February 2026',
    partial: false,
  };
}

function answer(text: string): GeneratedAnswer {
  return { spoken: text, written: text, factualClaims: [], suggestedTalkingPoints: [] };
}

const whisper: Whisper = {
  id: 'w1',
  custId: 160454,
  customerName: '1TRAQ',
  category: 'Revenue',
  channelId: 307,
  channelDescription: 'Reducing Same Sku Ordered too Frequently',
  text: 'They have placed 40 orders over the last year.',
  shortText: null,
  spokenText: null,
  productCategory: null,
  opportunityGap: null,
  realisticOpportunity: 2500,
  revenueImpact: null,
  grossProfitImpact: null,
  rank: null,
  evidence: { asOf: 'February 2026', source: 'NudgeWhispers' },
};

function bundle(): WhisperBundle {
  return { customer, category: 'Revenue', whispers: [whisper], asOf: 'February 2026', partial: false };
}

describe('a digit inside the customer name', () => {
  const v = new ValidationService();

  it('is not read as a figure in an item list', () => {
    const r = v.validateItemList(
      answer('1TRAQ stopped buying App Supply (RTL -3238080), $3,598 in that period, as of February 2026.'),
      list(),
    );
    expect(r).toEqual({ ok: true, violations: [] });
  });

  it('is not read as a figure in a whisper answer', () => {
    expect(v.validate(answer('1TRAQ has placed 40 orders over the last year, worth $2,500.'), bundle())).toEqual({
      ok: true,
      violations: [],
    });
  });

  it('allows nothing else: a 1 standing on its own is still unsupported', () => {
    const r = v.validateItemList(answer('1TRAQ stopped buying 1 item, App Supply (RTL -3238080), $3,598 in that period.'), list());
    expect(r.violations).toEqual(['unsupported number: 1', 'unsupported number: 1']);
  });

  it('still rejects a figure written beside the name', () => {
    expect(v.validate(answer('1TRAQ has placed 41 orders over the last year.'), bundle()).violations).toEqual([
      'unsupported number: 41',
      'unsupported number: 41',
    ]);
  });
});

describe('a name held with a double space', () => {
  const v = new ValidationService();
  const name = 'HARBOUR/ELECTRIC  01234500';
  const held: WhisperBundle = { ...bundle(), customer: { ...customer, name }, whispers: [{ ...whisper, customerName: name }] };

  it('is still the name when the answer says it with one space', () => {
    expect(v.validate(answer('HARBOUR/ELECTRIC 01234500 has placed 40 orders over the last year.'), held)).toEqual({
      ok: true,
      violations: [],
    });
  });

  it('still rejects the number standing apart from the name', () => {
    expect(v.validate(answer('HARBOUR/ELECTRIC  01234500 has placed 01234500 orders.'), held).violations).toContain(
      'unsupported number: 01234500',
    );
  });
});

describe('a name that reads as an amount', () => {
  const v = new ValidationService();
  const named = (name: string): WhisperBundle => ({
    ...bundle(),
    customer: { ...customer, name },
    whispers: [{ ...whisper, customerName: name }],
  });

  it('is still taken out where it is the name', () => {
    expect(v.validate(answer('3M has placed 40 orders over the last year, worth $2,500.'), named('3M'))).toEqual({
      ok: true,
      violations: [],
    });
  });

  it('leaves a figure in its shorthand to be checked', () => {
    expect(v.validate(answer('3M has placed 40 orders, on track for $3m.'), named('3M')).ok).toBe(false);
    expect(v.validate(answer('3M could add 3m in sales.'), named('3M')).ok).toBe(false);
  });

  it('leaves a dollar figure beside a longer name to be checked', () => {
    expect(v.validate(answer('2K Electric could reach $2k electric spend.'), named('2K Electric')).ok).toBe(false);
  });
});
