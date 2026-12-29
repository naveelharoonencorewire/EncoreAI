import { describe, it, expect } from 'vitest';
import { MockDataProvider } from '../src/data/mock-data.provider';
import { datedTrend, runsTo } from '../src/tools/sales-tools';
import { scopeFromToken } from '../src/auth/permission';
import { router } from './support/pipeline';

// their summary layer can be cut a month before their invoices run, and a figure from it must carry its own dates

describe('where the year figures are said to end', () => {
  it('says their data runs to the one day when the two agree', () => {
    expect(runsTo('2025-06-30', '2025-06-30')).toBe('their data runs to 30 June 2025');
  });

  it('says the figures run to the layer day, behind their invoices, when the layer was cut earlier', () => {
    expect(runsTo('2026-03-31', '2026-04-30')).toBe(
      'these figures run to 31 March 2026, behind their invoices, which run to 30 April 2026',
    );
  });
});

describe('a trend dated by each figure own source', () => {
  it('dates the year figures by the layer and the month figures by the ledger', () => {
    const facts = [
      { key: 'sales_this_year', label: 'x', value: 1, display: '$1' },
      { key: 'sales_last_month', label: 'y', value: 2, display: '$2' },
    ];
    const dated = datedTrend(facts, '2026-04-30', '2026-03-31');
    expect(dated[0].label).toBe('Sales in the 12 months 1 April 2025 to 31 March 2026');
    expect(dated[1].label).toBe('Sales in April 2026');
  });
});

describe('a scorecard read off a layer cut a month early', () => {
  it('names the layer year, the layer month as its date, and says the invoices run later', async () => {
    const data = new MockDataProvider();
    data.layerDate = '2025-05-31';
    const tools = router(data);
    const scope = scopeFromToken('dana');
    const card = await tools.runScorecard({
      customers: [{ custId: scope.custIds[0], name: 'Williams Collective', customerType: null }],
      scope,
    });
    expect(card.asOf).toBe('May 2025');
    expect(card.covers).toBe(
      'the last 12 months are 1 June 2024 to 31 May 2025 and the 12 months before 2 June 2023 to 31 May 2024, and these figures run to 31 May 2025, behind their invoices, which run to 30 June 2025',
    );
  });

  it('keeps the invoices day where the layer was cut the same day', async () => {
    const data = new MockDataProvider();
    const tools = router(data);
    const scope = scopeFromToken('dana');
    const card = await tools.runScorecard({
      customers: [{ custId: scope.custIds[0], name: 'Williams Collective', customerType: null }],
      scope,
    });
    expect(card.asOf).toBe('June 2025');
    expect(card.covers).toContain('their data runs to 30 June 2025');
  });
});
