import { describe, it, expect } from 'vitest';
import { classify, namesAMaker, asksWhatItCosts, MANUFACTURER_DOMAINS } from '@nudge/shared';
import { sameSubject } from '../src/research/research-store';
import { toPortfolioEntry } from '../src/data/portfolio-facts';
import { buildTrendFacts } from '../src/data/trend-facts';
import { ROLLING_YEAR } from '../src/data/metric-format';
import { buildPeriodFacts } from '../src/data/period-facts';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';

// spoken-path faults, each pinned where it is fixed

describe('the rollup is not called this year', () => {
  it('names the window it covers on a whole-book row', () => {
    const entry = toPortfolioEntry(
      { name: 'AMADA MARVEL INC', rank: 1, currentSales: 785089, previousSales: 819219, change: -34130, accounts: null, opportunity: null },
      'largest',
    );
    expect(entry.facts[0].label).toBe(ROLLING_YEAR);
    expect(entry.facts[0].label).not.toContain('this year');
  });

  it('names it the same way on the trend figures, which read the same column', () => {
    const facts = buildTrendFacts({
      lastYearSales: 785089,
      previousYearSales: 819219,
      yoySalesChange: -34130,
      lastMonthSales: null,
      previousMonthSales: null,
      momSalesChange: null,
    });
    expect(facts[0].label).toBe(ROLLING_YEAR);
  });
});

describe('the year to date says how much of the year is in it', () => {
  const row = {
    sales: [64346, 76478, 47776, 62806, 80119, 58348, 82380, 42787, 73484, 57822, 28755, 84272],
    costs: [] as (number | null)[],
  };

  it('carries the months in the label, so the figure cannot be spoken without them', () => {
    const facts = buildPeriodFacts(row, 'last_month', ['Revenue'], false, 0, 'the year to date, January 2026', 1, 'December 2025');
    expect(facts[0].label).toBe('Sales in the year to date, January 2026');
  });

  it('heads the written answer once rather than twice', () => {
    const answers = new AnswerGenerationService(new FakeLlmProvider());
    const out = answers.period({
      customer: { custId: 1, name: 'AMADA MARVEL INC', customerType: null },
      window: 'last_month',
      said: 'the year to date, January 2026',
      named: false,
      group: null,
      note: null,
      facts: [{ key: 'period_sales', label: 'Sales in the year to date, January 2026', value: 64346, display: '$64,346' }],
      groups: [],
      asOf: 'February 2026',
      covers: 'January 2026',
      partial: false,
    });
    expect(out.written).toContain('## AMADA MARVEL INC - the year to date, January 2026');
    expect(out.written).not.toContain('January 2026, January 2026');
    expect(out.spoken).toContain('January 2026');
  });
});

describe('a period a rep asked for rides with the first figure', () => {
  it('keeps the window in the same sentence as the count', () => {
    const answers = new AnswerGenerationService(new FakeLlmProvider());
    const out = answers.returns({
      customer: { custId: 1, name: 'AMADA MARVEL INC', customerType: null },
      source: 'WebCustRtn',
      facts: [{ key: 'returns_count', label: 'Returns', value: null, display: 'None recorded, which is not the same as none sent back' }],
      window: 'last_6_months',
      said: 'the last 2 months',
      covers: '11 December 2025 to 9 February 2026',
      asOf: 'February 2026',
      partial: false,
    });
    expect(out.spoken).toContain('Returns, over the last 2 months');
  });
});

describe('a maker named in one subject and not the other is not the same subject', () => {
  it('keeps a virtual reality headset away from a lighting control system', () => {
    expect(sameSubject('Lutron Vive system', 'Vive system')).toBe(false);
  });

  it('still treats a topic word added to the same subject as the same subject', () => {
    expect(sameSubject('Hoffman enclosure warranty', 'Hoffman enclosure')).toBe(true);
    expect(sameSubject('Mercury Marine', 'Mercury Marine news')).toBe(true);
  });

  it('reads a maker out of the words and knows when none is there', () => {
    expect(namesAMaker('what sort of installation time would a Lutron Vive system need')).toBe(true);
    expect(namesAMaker('what problems do tire manufacturers face')).toBe(false);
  });
});

describe('what a published lookup can refuse on is left with the trade', () => {
  it('reads a money question as one, whatever else is in it', () => {
    expect(asksWhatItCosts('roughly how much would I spend on lighting control')).toBe(true);
    expect(asksWhatItCosts('what is the typical payback on a Lutron system')).toBe(true);
    expect(asksWhatItCosts('how long does a Lutron Vive system take to install')).toBe(false);
  });
});

describe('the trade press title reads as the trade press', () => {
  it('knows where Electrical Contractor Magazine publishes', () => {
    expect(classify('https://www.ecmag.com/magazine/articles/article-detail/lighting-update', MANUFACTURER_DOMAINS)).toBe('trade_press');
  });
});
