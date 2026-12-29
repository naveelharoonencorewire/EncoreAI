import { asksForTopGroup, asksWhyEach } from '@nudge/shared';
import type { CustomerRef, MetricFact, PortfolioEntry, PortfolioResult, PortfolioView } from '@nudge/shared';

export async function withTopGroups(
  result: PortfolioResult,
  accountOf: (name: string) => Promise<CustomerRef | null>,
  topGroupOf: (customer: CustomerRef) => Promise<{ name: string; sales: MetricFact | null } | null>,
): Promise<PortfolioResult> {
  const entries = await Promise.all(
    result.entries.map(async (e): Promise<PortfolioEntry> => {
      // the row's number goes with its name, since a shared name resolves to nobody or to the wrong account
      const account = await accountOf(e.accountNumber ? `${e.name} (account ${e.accountNumber})` : e.name).catch(() => null);
      const top = account ? await topGroupOf(account).catch(() => null) : null;
      if (!top) return e;
      // a name and its spend in one cell, so it carries no value of its own and the spend is allow-listed through its display
      const display = top.sales ? `${top.name}, ${top.sales.display}` : top.name;
      return { ...e, facts: [...e.facts, { key: 'top_group', label: 'Largest product group', value: null, display }] };
    }),
  );
  return { ...result, entries };
}

export function withReasons(result: PortfolioResult): PortfolioResult {
  const pct = (e: PortfolioEntry): number | null => e.facts.find((f) => f.key === 'yoy_sales_change_pct')?.value ?? null;
  const down = result.entries.filter((e) => (pct(e) ?? 0) < 0);
  const rising = result.entries.filter((e) => (pct(e) ?? 0) > 0);
  const fastest = rising.reduce<PortfolioEntry | null>((best, e) => (best === null || (pct(e) ?? 0) > (pct(best) ?? 0) ? e : best), null);
  const entries = result.entries.map((e, i) => {
    const p = pct(e);
    const why =
      p !== null && p < 0
        ? down.length === 1
          ? 'the only one of these down on the year, so the one to protect'
          : 'down on the year, so one to protect'
        : e === fastest && rising.length > 1
          ? 'the fastest growth of these, so the one to build on'
          : i === 0 && result.startAt === 1
            ? 'the largest of these by sales, so the most to keep'
            : p !== null
              ? 'growing on the year, so worth keeping the momentum'
              : null;
    return why ? { ...e, facts: [...e.facts, { key: 'why_it_matters', label: 'Why it stands out', value: null, display: why }] } : e;
  });
  return { ...result, entries };
}

export async function rowExtras(
  result: PortfolioResult,
  view: PortfolioView,
  text: string,
  accountOf: (name: string) => Promise<CustomerRef | null>,
  topGroupOf: (customer: CustomerRef) => Promise<{ name: string; sales: MetricFact | null } | null>,
): Promise<PortfolioResult> {
  if (view !== 'largest' && view !== 'assignments') return result;
  const grouped = asksForTopGroup(text) ? await withTopGroups(result, accountOf, topGroupOf) : result;
  return asksWhyEach(text) ? withReasons(grouped) : grouped;
}
