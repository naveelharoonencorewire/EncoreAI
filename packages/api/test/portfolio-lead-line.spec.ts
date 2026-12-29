import { describe, it, expect } from 'vitest';
import type { PortfolioResult, PortfolioView } from '@nudge/shared';
import { AnswerGenerationService } from '../src/answer/answer-generation.service';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';

function result(view: PortfolioView, over: Partial<PortfolioResult> = {}): PortfolioResult {
  return {
    view,
    entries: [
      { name: 'AMADA MARVEL INC', rank: 1, facts: [{ key: 'sales_ytd', label: 'Sales this year', display: '$785,089', value: 785089 }] },
      {
        name: 'ALLIANCE LAUNDRY SYSTEMS',
        rank: 2,
        facts: [{ key: 'sales_ytd', label: 'Sales this year', display: '$574,744', value: 574744 }],
      },
    ],
    accountsConsidered: 30,
    startAt: 1,
    nextStartAt: 3,
    partial: true,
    asOf: 'June 2025',
    group: null,
    ...over,
  } as PortfolioResult;
}

const answers = new AnswerGenerationService(new FakeLlmProvider());

describe('a ranking says what put the row on top', () => {
  it('does not call the largest account a fall', () => {
    const spoken = answers.portfolio(result('largest')).spoken;
    // the biggest account read out as "falling the most" is a ranking mistaken for a decline
    expect(spoken).not.toContain('falling');
    expect(spoken).toContain('is your largest');
    expect(spoken).toContain('$785,089');
  });

  it('does not call the best selling item a fall either', () => {
    const spoken = answers.portfolio(result('top_items')).spoken;
    expect(spoken).not.toContain('falling');
    expect(spoken).toContain('biggest seller');
  });

  it('still says a decline is a decline', () => {
    const declines = result('declines', {
      entries: [
        {
          name: 'HATCO CORPORATION',
          rank: 1,
          facts: [{ key: 'yoy_sales_change', label: 'Year on year', display: '-$30,500', value: -30500 }],
        },
      ],
    });
    expect(answers.portfolio(declines).spoken).toContain('falling the most');
  });

  it('says a growth list is growing, with the increase that ranked it rather than the sales', () => {
    const facts = (sales: number, change: number) => [
      { key: 'sales_ytd', label: 'Sales in the last 12 months', display: `$${sales.toLocaleString('en-US')}`, value: sales },
      { key: 'yoy_sales_change', label: 'Year-over-year change', display: `$${change.toLocaleString('en-US')}`, value: change },
    ];
    const growth = result('growth', {
      entries: [
        { name: 'HATCO CORPORATION', rank: 1, facts: facts(533735, 148755) },
        { name: 'CHARTER STEEL DIVISION', rank: 2, facts: facts(205147, 93303) },
      ],
    });
    const spoken = answers.portfolio(growth).spoken;
    expect(spoken).not.toContain('falling');
    expect(spoken).toContain('HATCO CORPORATION is growing the most, up $148,755');
    expect(spoken).toContain('CHARTER STEEL DIVISION up $93,303');
    expect(spoken).not.toContain('$533,735');
  });

  it('names the customer type when the growth list is one type of account', () => {
    const growth = result('growth', {
      customerType: 'Contractor',
      entries: [
        {
          name: 'HATCO CORPORATION',
          rank: 1,
          facts: [{ key: 'yoy_sales_change', label: 'Year-over-year change', display: '$148,755', value: 148755 }],
        },
      ],
    });
    expect(answers.portfolio(growth).spoken).toContain('HATCO CORPORATION is growing the most of your Contractor accounts, up $148,755');
  });
});

describe('the counts in a paging notice are served, not just handed to the model', () => {
  it('serves the page line as a figure so a repeated count traces to something', () => {
    const claims = answers.portfolio(result('largest')).factualClaims;
    const page = claims.find((c) => c.startsWith('Showing'));
    // "the first 5 of 30 accounts" from the model gets both numbers flagged as invented unless the page line is served
    expect(page).toBe('Showing 1 to 2 of 30. Say more for the next few.');
  });

  it('adds nothing when the whole list was read', () => {
    const claims = answers.portfolio(result('largest', { partial: false, nextStartAt: null })).factualClaims;
    expect(claims.some((c) => c.startsWith('Showing'))).toBe(false);
  });
});
