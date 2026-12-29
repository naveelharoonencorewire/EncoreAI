import { describe, it, expect } from 'vitest';
import type { AccountMetrics, CustomerRef, ProductGroupList } from '@nudge/shared';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';

// the shape their style doc asks for: the answer first, the direction before the magnitude, and the names before the arithmetic

const customer: CustomerRef = { custId: 1, name: 'Williams Collective', customerType: null };
const answers = (): AnswerGenerationService => new AnswerGenerationService(new FakeLlmProvider());

function metrics(yoy: number): AccountMetrics {
  return {
    customer,
    source: 'test',
    facts: [
      { key: 'sales_this_year', label: 'Sales this year', value: 323081, display: '$323,081' },
      { key: 'sales_previous_year', label: 'Sales previous year', value: 351940, display: '$351,940' },
      { key: 'yoy_sales_change', label: 'Year-over-year change', value: yoy, display: yoy < 0 ? '-$28,859' : '$28,859' },
    ],
    asOf: '2026-07-31',
    partial: false,
  };
}

describe('a trend answer says which way before it says how much', () => {
  it('leads with down when the account is falling', () => {
    const a = answers().trend(metrics(-28859));
    expect(a.spoken).toContain("They're down year on year.");
    // said before any figure, since a rep listening does not register a minus sign on the third number
    expect(a.spoken.indexOf("They're down")).toBeLessThan(a.spoken.indexOf('$323,081'));
  });

  it('leads with up when the account is growing', () => {
    const a = answers().trend(metrics(28859));
    expect(a.spoken).toContain("They're up year on year.");
    expect(a.spoken).not.toContain("They're down");
  });

  it('says nothing about direction when nothing changed', () => {
    const a = answers().trend(metrics(0));
    expect(a.spoken).not.toContain('year on year.');
  });

  it('carries no figure of its own, so the served change stays the only number', () => {
    const a = answers().trend(metrics(-28859));
    const lead = a.spoken.split('.')[1] ?? '';
    expect(lead).not.toMatch(/\d/);
  });
});

function groups(filter: ProductGroupList['filter']): ProductGroupList {
  return {
    customer,
    source: 'test',
    filter,
    groups: [
      { name: 'Control', buying: true },
      { name: 'HMI', buying: true },
      { name: 'PLC', buying: true },
    ] as ProductGroupList['groups'],
    buyingCount: 18,
    potentialCount: 20,
    asOf: '2026-07-31',
    partial: false,
  };
}

describe('a category question hears the categories first', () => {
  it('names the groups before the count', () => {
    const a = answers().productGroups(groups('buying'));
    expect(a.spoken.indexOf('Control')).toBeLessThan(a.spoken.indexOf('18 of 20'));
  });

  it('names the gap before the count too', () => {
    const a = answers().productGroups(groups('gap'));
    expect(a.spoken).toContain('buys nothing in Control, HMI and PLC');
    expect(a.spoken.indexOf('Control')).toBeLessThan(a.spoken.indexOf('18 of 20'));
  });

  it('still carries both counts, since they are what say how much room is left', () => {
    const a = answers().productGroups(groups('buying'));
    expect(a.spoken).toContain('18 of 20 product groups');
    expect(a.factualClaims).toContain('Product groups bought: 18');
  });
});
