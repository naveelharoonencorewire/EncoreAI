import type { GroupOpportunityRow, PortfolioRow } from './data-provider';

// wallet share expansion, product groups an account undersells against similar accounts, one whisper per account and group
export const WALLET_SHARE_CHANNEL = 201;

const BOUGHT = /\bpurchased\s+\$([\d,]+(?:\.\d+)?)/i;
const COULD_BUY = /\bpotentially\s+buy\s+\$([\d,]+(?:\.\d+)?)/i;

function dollars(m: RegExpExecArray | null): number | null {
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

export function walletShareFigures(said: string): { bought: number | null; couldBuy: number | null } {
  return { bought: dollars(BOUGHT.exec(said)), couldBuy: dollars(COULD_BUY.exec(said)) };
}

export function rankOpportunities(rows: readonly GroupOpportunityRow[], categories: readonly string[]): GroupOpportunityRow[] {
  const wanted = new Set(categories);
  return rows
    .filter((r) => wanted.has(r.category) && r.grossProfit !== null && r.grossProfit > 0)
    .sort((a, b) => (b.grossProfit ?? 0) - (a.grossProfit ?? 0) || a.name.localeCompare(b.name));
}

export function opportunityRow(r: GroupOpportunityRow, showGroup: boolean): PortfolioRow {
  return {
    name: r.name,
    custId: r.custId,
    rank: r.grossProfit ?? 0,
    currentSales: null,
    previousSales: null,
    change: null,
    opportunity: r.grossProfit,
    accounts: null,
    group: showGroup ? r.category : null,
    realistic: r.realistic,
    bought: r.bought,
    couldBuy: r.couldBuy,
  };
}
