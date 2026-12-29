import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// the category table's sales are two years, its orders invoice lines and its items units, so a book answer over the last year reads the year's table

const source = readFileSync(join(__dirname, '..', 'src', 'data', 'sql', 'book-reads.ts'), 'utf8');
const views = readFileSync(join(__dirname, '..', 'src', 'data', 'sql', 'portfolio-sql.ts'), 'utf8');

function view(name: string): string {
  const start = views.indexOf(`  ${name}: (ids, limit) => \``);
  expect(start, name).toBeGreaterThan(-1);
  return views.slice(start, views.indexOf('`,', start));
}

describe('a product group across the book', () => {
  it('reads the current customer name by entity and ID in the largest-account report', () => {
    const start = source.indexOf('async function getGroupLeaders(');
    expect(start).toBeGreaterThan(-1);
    const body = source.slice(start, source.indexOf('async function groupYearBefore(', start));
    expect(body).toContain("COALESCE(NULLIF(LTRIM(RTRIM(c.cust_nm)), N''), d.customer_name)");
    expect(body).toContain('LEFT JOIN dbo.MainCustLst c ON c.entity_id = d.entity_id AND c.cust_id = d.cust_id');
  });

  it('ranks its largest accounts on the year and counts distinct items', () => {
    const sql = view('group_leaders');
    expect(sql).toContain('FROM dbo.WebCustDiv d');
    expect(sql).toContain('d.PGAnnualSales           AS currentSales');
    expect(sql).toContain('d.Items                   AS items');
    expect(sql).toContain('NULL AS orders');
    expect(sql).not.toContain('LastYearSales');
  });

  it('lists the buyers of one group with nothing in another over the same year', () => {
    const sql = view('group_gap');
    expect(sql).toContain('FROM dbo.WebCustDiv d');
    expect(sql).toContain('SELECT 1 FROM dbo.WebCustDiv g');
    expect(sql).not.toContain('LastYearSales');
  });

  it.each(['group_leaders', 'group_gap'])('uses the customer master label in the %s view', (name) => {
    const sql = view(name);
    expect(sql).toContain("COALESCE(NULLIF(LTRIM(RTRIM(c.cust_nm)), N''), d.customer_name)");
    expect(sql).toContain('LEFT JOIN dbo.MainCustLst c ON c.entity_id = d.entity_id AND c.cust_id = d.cust_id');
  });

  it('counts the accounts that bought the group in the last year', () => {
    const start = source.indexOf('async function listPortfolioGroups(');
    expect(start).toBeGreaterThan(-1);
    const body = source.slice(start, source.indexOf('\nexport ', start + 1));
    expect(body).toContain('FROM dbo.WebCustDiv d');
    expect(body).toContain('d.PGAnnualSales > 0');
    expect(body).not.toContain('LastYearSales');
  });
});
