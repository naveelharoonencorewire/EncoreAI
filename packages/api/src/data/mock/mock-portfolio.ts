import type { PortfolioView } from '@nudge/shared';
import type { GroupPerformanceRow, PortfolioRow } from '../data-provider';
import { CUSTOMERS, SEEDS, TREND, ITEMS, GROUP_PERFORMANCE, REVENUE } from './mock-fixtures';

export async function rankPortfolio(
  custIds: number[],
  view: PortfolioView,
  limit: number,
  group?: string,
  other?: string,
): Promise<PortfolioRow[]> {
  const mine = CUSTOMERS.filter((c) => custIds.includes(c.custId));
  if (view === 'group_gap') {
    if (!group || !other) return [];
    return mine
      .map((c) => ({ c, rows: GROUP_PERFORMANCE[c.custId] ?? [] }))
      .map(({ c, rows }) => ({
        c,
        g: rows.find((r) => r.name === group),
        none: !rows.some((r) => r.name === other && (r.sales ?? 0) > 0),
      }))
      .filter(({ g, none }) => g && (g.sales ?? 0) > 0 && none)
      .map(({ c, g }) => ({
        name: c.name,
        rank: g?.sales ?? 0,
        currentSales: g?.sales ?? null,
        previousSales: null,
        change: null,
        opportunity: null,
        accounts: null,
        items: g?.items ?? null,
      }))
      .sort((a, b) => b.rank - a.rank)
      .slice(0, limit);
  }
  if (view === 'margin_down') {
    return mine
      .map((c) => ({ c, now: TREND[c.custId]?.lastYearSales ?? 0, before: TREND[c.custId]?.previousYearSales ?? 0 }))
      .filter(({ now, before }) => before > 0 && now > before)
      .map(({ c, now, before }) => ({
        name: c.name,
        rank: now - before,
        currentSales: now,
        previousSales: before,
        change: null,
        opportunity: null,
        accounts: null,
        marginNow: 0.118,
        marginBefore: 0.141,
      }))
      .slice(0, limit);
  }
  if (view === 'returns') {
    return mine
      .filter((c) => c.custId === 1)
      .map((c) => ({
        name: c.name,
        rank: 12_500,
        currentSales: 12_500,
        previousSales: null,
        change: null,
        opportunity: null,
        accounts: null,
        orders: 7,
      }))
      .slice(0, limit);
  }
  if (view === 'stopped') {
    return mine
      .map((c) => ({
        name: c.name,
        rank: 40_000,
        currentSales: 40_000,
        previousSales: null,
        change: null,
        opportunity: null,
        accounts: null,
        lastBought: '2024-11-15',
      }))
      .slice(0, limit);
  }
  if (view === 'largest_gp') {
    return mine
      .map((c) => {
        const r = REVENUE[c.custId];
        return {
          name: c.name,
          custId: c.custId,
          rank: r?.grossProfit ?? 0,
          currentSales: r?.currentAnnualSales ?? null,
          previousSales: r?.previousAnnualSales ?? null,
          change: null,
          opportunity: null,
          accounts: null,
          marginNow: r?.grossMarginRate ?? null,
          grossProfit: r?.grossProfit ?? null,
          grossProfitBefore: r?.previousGrossProfit ?? null,
        };
      })
      .filter((r) => r.grossProfit !== null)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, limit);
  }
  if (view === 'smallest') {
    return mine
      .map((c) => ({ c, t: TREND[c.custId] }))
      .filter(({ t }) => (t?.lastYearSales ?? 0) > 0)
      .map(({ c, t }) => ({
        name: c.name,
        custId: c.custId,
        rank: t?.lastYearSales ?? 0,
        currentSales: t?.lastYearSales ?? null,
        previousSales: t?.previousYearSales ?? null,
        change: null,
        opportunity: null,
        accounts: null,
      }))
      .sort((a, b) => a.rank - b.rank)
      .slice(0, limit);
  }
  if (view === 'assignments' || view === 'largest') {
    return mine
      .map((c) => {
        const t = TREND[c.custId];
        return {
          name: c.name,
          custId: c.custId,
          rank: t?.lastYearSales ?? 0,
          currentSales: t?.lastYearSales ?? null,
          previousSales: t?.previousYearSales ?? null,
          change: null,
          opportunity: null,
          accounts: null,
        };
      })
      .sort((a, b) => b.rank - a.rank)
      .slice(0, limit);
  }
  if (view === 'group_items' || view === 'top_items') {
    if (!group && view === 'group_items') return [];
    const byItem = new Map<string, PortfolioRow>();
    for (const c of mine) {
      for (const it of ITEMS[c.custId] ?? []) {
        if (view === 'group_items' && it.productCategory !== group) continue;
        const name = it.itemDescription ?? it.itemCode ?? '';
        const sales = it.annualSales ?? 0;
        const seen = byItem.get(name);
        if (seen) {
          seen.rank += view === 'top_items' ? sales : 1;
          seen.currentSales = (seen.currentSales ?? 0) + sales;
          seen.accounts = (seen.accounts ?? 0) + 1;
        } else {
          byItem.set(name, {
            name,
            rank: view === 'top_items' ? sales : 1,
            currentSales: sales,
            previousSales: null,
            change: null,
            opportunity: null,
            accounts: 1,
          });
        }
      }
    }
    return [...byItem.values()].sort((a, b) => b.rank - a.rank).slice(0, limit);
  }
  if (view === 'group_leaders') {
    if (!group) return [];
    return mine
      .map((c) => ({ c, g: (GROUP_PERFORMANCE[c.custId] ?? []).find((row) => row.name === group) }))
      .filter((r): r is { c: (typeof mine)[number]; g: GroupPerformanceRow } => Boolean(r.g))
      .map(({ c, g }) => ({
        name: c.name,
        rank: g.sales ?? 0,
        currentSales: g.sales,
        previousSales: null,
        change: null,
        opportunity: null,
        accounts: null,
        orders: null,
        items: g.items,
      }))
      .filter((r) => r.rank > 0)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, limit);
  }
  if (view === 'type_mix') {
    const byType = new Map<string, number>();
    for (const c of mine) {
      const key = c.customerType ?? 'Not stated';
      byType.set(key, (byType.get(key) ?? 0) + 1);
    }
    return [...byType.entries()]
      .map(([name, accounts]) => ({
        name,
        rank: accounts,
        currentSales: null,
        previousSales: null,
        change: null,
        opportunity: null,
        accounts,
      }))
      .sort((a, b) => b.rank - a.rank)
      .slice(0, limit);
  }
  if (view === 'opportunity') {
    return mine
      .map((c) => {
        const seeds = SEEDS[c.custId] ?? [];
        const total = seeds.reduce((sum, w) => sum + (w.grossProfitImpact ?? w.revenueImpact ?? 0), 0);
        return {
          name: c.name,
          rank: total,
          currentSales: null,
          previousSales: null,
          change: null,
          opportunity: total,
          accounts: seeds.length,
        };
      })
      .filter((r) => r.rank > 0)
      .sort((a, b) => b.rank - a.rank)
      .slice(0, limit);
  }
  return (
    mine
      .map((c) => {
        const t = TREND[c.custId];
        return {
          name: c.name,
          rank: t?.yoySalesChange ?? 0,
          currentSales: t?.lastYearSales ?? null,
          previousSales: t?.previousYearSales ?? null,
          change: t?.yoySalesChange ?? null,
          opportunity: null,
          accounts: null,
        };
      })
      // a fall against a previous year of nothing is a new account, not a decline, the same rule the live read follows
      .filter((r) => r.change !== null && r.change < 0 && (r.previousSales ?? 0) > 0)
      .sort((a, b) => a.rank - b.rank)
      .slice(0, limit)
  );
}
