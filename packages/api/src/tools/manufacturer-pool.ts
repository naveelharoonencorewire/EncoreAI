import type { ManufacturerShare } from '@nudge/shared';
import { manufacturerOf } from '@nudge/shared';
import type { ManufacturerItemRow } from '../data/data-provider';

// drops any prefix the map does not know, with no brand guessed for it
export function poolFromCodes(rows: readonly ManufacturerItemRow[]): ManufacturerShare[] {
  const byMaker = new Map<string, ManufacturerShare>();
  for (const row of rows) {
    const maker = manufacturerOf(row.code);
    if (!maker) continue;
    const seen = byMaker.get(maker.manufacturer);
    const sales = row.sales ?? 0;
    const accounts = row.accounts ?? 0;
    if (seen) {
      seen.sales += sales;
      seen.accounts = Math.max(seen.accounts, accounts);
      seen.items += 1;
    } else {
      byMaker.set(maker.manufacturer, { manufacturer: maker.manufacturer, sales, accounts, items: 1 });
    }
  }
  return [...byMaker.values()].sort((a, b) => b.sales - a.sales || b.accounts - a.accounts);
}
