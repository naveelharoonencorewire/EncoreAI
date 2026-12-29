import type { PortfolioRow } from './data-provider';

// how far down each of the lists an account is looked for, the higher on a list the more it counts
export const CALL_POOL = 15;

export function rankCallFirst(
  falling: readonly PortfolioRow[],
  stopped: readonly PortfolioRow[],
  opportunity: readonly PortfolioRow[],
  take: number,
  quoted: readonly PortfolioRow[] = [],
): PortfolioRow[] {
  const byName = new Map<string, { row: PortfolioRow; score: number; signals: number }>();
  const add = (list: readonly PortfolioRow[], merge: (into: PortfolioRow, from: PortfolioRow) => void): void => {
    list.slice(0, CALL_POOL).forEach((r, i) => {
      // joined by id where there is one, since names repeat inside a distributor and two accounts must not share their reasons
      const key = r.custId != null ? `#${r.custId}` : r.name.trim().toUpperCase();
      const seen = byName.get(key) ?? {
        row: {
          name: r.name,
          custId: r.custId ?? null,
          rank: 0,
          currentSales: null,
          previousSales: null,
          change: null,
          opportunity: null,
          accounts: null,
        },
        score: 0,
        signals: 0,
      };
      merge(seen.row, r);
      seen.score += CALL_POOL - i;
      seen.signals += 1;
      byName.set(key, seen);
    });
  };
  add(falling, (into, from) => {
    into.currentSales = from.currentSales;
    into.previousSales = from.previousSales;
    into.change = from.change;
  });
  add(stopped, (into, from) => {
    into.group = from.group ?? null;
    into.groupBefore = from.previousSales;
    into.lastBought = from.lastBought ?? null;
  });
  add(opportunity, (into, from) => {
    into.opportunity = from.opportunity;
  });
  add(quoted, (into, from) => {
    into.quotesOpen = from.quotesOpen ?? null;
    into.quoteValue = from.quoteValue ?? null;
  });
  const of = quoted.length > 0 ? 4 : 3;
  return [...byName.values()]
    .sort((a, b) => b.score - a.score || b.signals - a.signals)
    .slice(0, take)
    .map(({ row, score, signals }) => ({ ...row, rank: score, signals, signalsOf: of }));
}
