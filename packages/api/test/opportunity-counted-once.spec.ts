import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// a margin gap flagged by two channels and counted twice puts the opportunity behind an account close to its whole year's sales

describe('the opportunity a whole-book ranking puts behind an account', () => {
  const source = readFileSync(join(__dirname, '..', 'src', 'data', 'sql', 'portfolio-sql.ts'), 'utf8');
  const start = source.indexOf('  opportunity: (ids, limit) =>');
  const text = source.slice(start, source.indexOf('\n\n', start));

  it("counts a group's pricing gap once, the larger of the channels that flag it", () => {
    expect(text).toMatch(
      /SELECT SystemCustID, MAX\(gp\) AS gp FROM w\s+WHERE Entity = @entityId AND whisp_typ = 'Pricing' AND ProductCategory IS NOT NULL\s+GROUP BY SystemCustID, ProductCategory/,
    );
  });

  it('keeps every other whisper as it was', () => {
    expect(text).toContain("NOT (whisp_typ = 'Pricing' AND ProductCategory IS NOT NULL)");
  });

  it('counts a channel this company weighted 0 like any other, since gross profit is what sizes it', () => {
    expect(text).not.toContain('Weighting');
    expect(text).not.toContain('MainEntSett');
  });
});
