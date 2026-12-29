import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// their monthly columns are trailing thirty day windows, and reading them under a month's name gives February as 30 January to 28 February
const SOURCE = readFileSync(join(__dirname, '..', 'src', 'data', 'sql', 'period-reads.ts'), 'utf8');

function body(method: string): string {
  const start = SOURCE.indexOf(`async function ${method}(`);
  expect(start).toBeGreaterThan(-1);
  const next = SOURCE.indexOf('\nexport ', start + 1);
  return SOURCE.slice(start, next === -1 ? undefined : next);
}

describe('the period read sums calendar months off the ledger', () => {
  for (const method of ['getMonthlySales', 'getMonthlyByGroup']) {
    it(`${method} reads the ledger and never their trailing window tables`, () => {
      const text = body(method);
      expect(text).toContain('CALENDAR_SERIES');
      expect(text).toContain('FROM dbo.MainSlsHist');
      expect(text).toContain('DATEDIFF(month, h.invoice_dt, z.zeroEnd)');
      expect(text).not.toMatch(/WebRevMth|WebCustProdGrp1Mth/);
    });
  }

  it('ends bucket zero on the last complete month, the rule the month labels use', () => {
    const start = SOURCE.indexOf('const CALENDAR_SERIES');
    expect(start).toBeGreaterThan(-1);
    const series = SOURCE.slice(start, SOURCE.indexOf('`;', start));
    expect(series).toContain('FROM dbo.SrcMaxDate WHERE entity_id = @entityId');
    expect(series).toContain('CASE WHEN a.m = EOMONTH(a.m) THEN EOMONTH(a.m) ELSE EOMONTH(a.m, -1) END AS zeroEnd');
  });

  // an invoiced product can have no row in their product list, and an inner join would drop its sales from the group totals
  it('keeps a product missing from their product list inside the group total', () => {
    const text = body('getMonthlyByGroup');
    expect(text).toContain('LEFT JOIN dbo.MainProdLst');
    expect(text).toContain('UNLISTED_GROUP');
  });
});
