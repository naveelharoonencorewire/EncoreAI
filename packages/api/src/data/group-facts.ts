import type { GroupPerformance, GroupView, MetricFact, WhisperCategory } from '@nudge/shared';
import type { GroupPerformanceRow } from './data-provider';
import { metricDisplay, metricFact, metricValue } from './metric-format';

export const GROUP_TOP_N = 5;

// the least of an account's sales a group needs, both years, before its margin change is ranked
const MATERIAL_SHARE = 0.01;

const PRICING_FACTS = new Set(['group_cost', 'group_gross_profit', 'group_margin', 'group_margin_before', 'group_margin_change']);

function marginBeforeOf(row: GroupPerformanceRow): number | null {
  if (!usable(row.previousYear) || row.previousCosts === undefined || !usable(row.previousCosts) || row.previousYear <= 0) return null;
  return (row.previousYear - row.previousCosts) / row.previousYear;
}

// a change between two served rates, already in percent, is said in points, since "down 5.9%" of a margin reads as a share of it when it is a move
function points(change: number): string {
  const p = Math.round(change * 10) / 10;
  return `${p > 0 ? '+' : ''}${p.toFixed(1)} points`;
}

function usable(n: number | null): n is number {
  return n !== null && n !== undefined && Number.isFinite(n);
}

// the change is a dollar delta between the two years the trend table holds, computed here because the source carries neither the delta nor the rate
function changeOf(row: GroupPerformanceRow): number | null {
  if (!usable(row.currentYear) || !usable(row.previousYear)) return null;
  return row.currentYear - row.previousYear;
}

export function buildGroupFacts(row: GroupPerformanceRow, allowed: readonly WhisperCategory[]): MetricFact[] {
  const facts: MetricFact[] = [];
  if (usable(row.sales)) facts.push(metricFact('group_sales', 'Sales', 'money', row.sales));
  if (usable(row.costs)) facts.push(metricFact('group_cost', 'Cost', 'money', row.costs));
  if (usable(row.grossProfit)) facts.push(metricFact('group_gross_profit', 'Gross profit', 'money', row.grossProfit));
  // a rate the source does not carry, so it is divided here, since a model may not do the arithmetic
  if (usable(row.sales) && usable(row.grossProfit) && row.sales !== 0) {
    facts.push(metricFact('group_margin', 'Gross margin', 'rate', row.grossProfit / row.sales));
  }
  const before = marginBeforeOf(row);
  if (before !== null) facts.push(metricFact('group_margin_before', 'Gross margin the year before', 'rate', before));
  if (before !== null && usable(row.sales) && usable(row.grossProfit) && row.sales > 0) {
    const change = Math.round((metricValue('rate', row.grossProfit / row.sales) - metricValue('rate', before)) * 10) / 10;
    facts.push({ key: 'group_margin_change', label: 'Change in margin', value: change, display: points(change) });
  }
  if (usable(row.items)) facts.push(metricFact('group_items', 'Different items bought', 'count', row.items));
  const change = changeOf(row);
  if (change !== null) facts.push(metricFact('group_change', 'Change on last year', 'money', change));
  if (change !== null && usable(row.previousYear) && row.previousYear > 0) {
    const rate = change / row.previousYear;
    facts.push({
      key: 'group_change_pct',
      label: 'Change on last year in percent',
      value: metricValue('rate', rate),
      display: `${rate > 0 ? '+' : ''}${metricDisplay('rate', rate)}`,
    });
  }
  if (usable(row.previousYear)) facts.push(metricFact('group_previous_year', 'Last year', 'money', row.previousYear));

  const hasPricing = allowed.includes('Pricing');
  return facts.filter((f) => hasPricing || !PRICING_FACTS.has(f.key));
}

const MARGIN_FACTS = ['group_margin', 'group_gross_profit', 'group_sales'];

const VIEW_FACTS: Record<GroupView, readonly string[]> = {
  size: ['group_sales'],
  growth: ['group_change', 'group_change_pct', 'group_sales', 'group_previous_year'],
  decline: ['group_change', 'group_change_pct', 'group_sales', 'group_previous_year'],
  drift: ['group_change', 'group_change_pct', 'group_sales', 'group_previous_year'],
  concentration: ['group_sales'],
  margin: MARGIN_FACTS,
  // the sales sit beside the rate on purpose, since the worst rate on the book can be a group worth a few hundred dollars
  margin_low: MARGIN_FACTS,
  margin_high: MARGIN_FACTS,
  margin_change: ['group_margin_change', 'group_margin', 'group_margin_before', 'group_sales'],
};

export const GROUP_DETAIL_FACTS = ['group_sales', 'group_cost', 'group_gross_profit', 'group_margin', 'group_items'] as const;

export function factsForView(facts: readonly MetricFact[], view: GroupView, detail = false): MetricFact[] {
  return (detail ? GROUP_DETAIL_FACTS : VIEW_FACTS[view]).flatMap((key) => facts.filter((f) => f.key === key));
}

function marginOf(row: GroupPerformanceRow, allowed: readonly WhisperCategory[]): number | null {
  if (!allowed.includes('Pricing')) return null;
  if (!usable(row.sales) || !usable(row.grossProfit) || row.sales === 0) return null;
  return row.grossProfit / row.sales;
}

export function toGroupPerformance(
  row: GroupPerformanceRow,
  allowed: readonly WhisperCategory[],
  view: GroupView,
  detail = false,
): GroupPerformance {
  return {
    name: row.name,
    facts: factsForView(buildGroupFacts(row, allowed), view, detail),
    sales: usable(row.sales) ? row.sales : 0,
    changeValue: changeOf(row),
    marginValue: marginOf(row, allowed),
    marginBefore: allowed.includes('Pricing') ? marginBeforeOf(row) : null,
  };
}

// a group with no prior year sorts last on a growth question and never counts as flat, since flat is a claim the data does not make
function byChange(direction: 1 | -1) {
  return (a: GroupPerformance, b: GroupPerformance): number => {
    if (a.changeValue === null) return b.changeValue === null ? 0 : 1;
    if (b.changeValue === null) return -1;
    return direction * (b.changeValue - a.changeValue);
  };
}

// a direction question is filtered as well as sorted, since sorting alone would put growing groups under "moving the wrong way"
export function sortForView(groups: GroupPerformance[], view: GroupView): GroupPerformance[] {
  const bySales = (a: GroupPerformance, b: GroupPerformance): number => b.sales - a.sales;
  if (view === 'growth') {
    return groups.filter((g) => g.changeValue !== null && g.changeValue > 0).sort(byChange(1));
  }
  if (view === 'decline') {
    return groups.filter((g) => g.changeValue !== null && g.changeValue < 0).sort(byChange(-1));
  }
  if (view === 'drift') {
    return [...sortForView(groups, 'growth'), ...sortForView(groups, 'decline')];
  }
  if (view === 'margin_change') {
    const now = groups.reduce((s, g) => s + g.sales, 0);
    const before = groups.reduce((s, g) => s + (g.changeValue !== null ? g.sales - g.changeValue : 0), 0);
    const fell = (g: GroupPerformance): number => (g.marginValue ?? 0) - (g.marginBefore ?? 0);
    return groups
      .filter((g) => g.marginValue != null && g.marginBefore != null && g.changeValue !== null)
      .filter((g) => g.sales >= now * MATERIAL_SHARE && g.sales - (g.changeValue as number) >= before * MATERIAL_SHARE)
      .filter((g) => fell(g) < 0)
      .sort((a, b) => fell(a) - fell(b));
  }
  if (view === 'margin') return groups.filter((g) => g.marginValue !== null && g.marginValue !== undefined).sort(bySales);
  if (view === 'margin_low' || view === 'margin_high') {
    const direction = view === 'margin_low' ? 1 : -1;
    return groups
      .filter((g) => g.marginValue !== null && g.marginValue !== undefined)
      .sort((a, b) => direction * ((a.marginValue ?? 0) - (b.marginValue ?? 0)));
  }
  // a group bought only in the year before has no sales in the days asked, so it is neither ranked nor counted as one they bought
  return groups.filter((g) => g.sales > 0).sort(bySales);
}

export function accountMargins(rows: readonly GroupPerformanceRow[], before: string | null = null): MetricFact[] {
  const sum = (pick: (r: GroupPerformanceRow) => number | null | undefined): number =>
    rows.reduce((s, r) => s + (usable(pick(r) ?? null) ? (pick(r) as number) : 0), 0);
  const sales = sum((r) => r.sales);
  const costs = sum((r) => r.costs);
  const salesBefore = sum((r) => r.previousYear);
  const costsBefore = sum((r) => r.previousCosts);
  const facts: MetricFact[] = [];
  if (sales > 0)
    facts.push(metricFact('account_margin', 'Gross margin across the account in the last 12 months', 'rate', (sales - costs) / sales));
  if (salesBefore > 0)
    facts.push(
      metricFact(
        'account_margin_before',
        `Gross margin across the account the 12 months before${before ? `, ${before}` : ''}`,
        'rate',
        (salesBefore - costsBefore) / salesBefore,
      ),
    );
  return facts;
}

// a distributor files a product it never classified under this name, which is no product type at all
export function isUnassignedGroup(name: string): boolean {
  return name.trim().toLowerCase() === 'unassigned';
}

// each group's share of everything the account bought, typed or not, so the shares and the total they are of come from the one read
export function withAccountShares(groups: readonly GroupPerformance[], accountSales: number): GroupPerformance[] {
  if (!(accountSales > 0)) return [...groups];
  return groups.map((g) => {
    const share = metricFact('share_of_account', "Share of the account's sales", 'rate', g.sales / accountSales);
    const sales = g.facts.filter((f) => f.key === 'group_sales');
    return { ...g, facts: [...sales, share, ...g.facts.filter((f) => f.key !== 'group_sales')] };
  });
}

// a share asked of the largest groups comes with the year before and the change, which is what the question puts beside it
export const SHARE_FACTS_VIEW: GroupView = 'drift';

export function accountSalesFact(accountSales: number): MetricFact[] {
  return accountSales > 0 ? [metricFact('account_sales', "The account's sales across every product group", 'money', accountSales)] : [];
}

export function untypedFacts(groups: readonly GroupPerformance[]): MetricFact[] {
  const sales = groups.reduce((s, g) => s + g.sales, 0);
  return sales > 0 ? [metricFact('untyped_sales', 'Purchases with no product type in your data', 'money', sales)] : [];
}

export function totalsFor(groups: GroupPerformance[], view: GroupView, untyped = 0): MetricFact[] {
  const total = groups.reduce((s, g) => s + g.sales, 0);
  if (total <= 0) return [];
  const facts = [metricFact('group_total_sales', 'Sales across all groups', 'money', total)];
  // what the growing groups added against the account's change as a whole, since four small rises can sit inside a large fall
  if (view === 'growth') {
    const moved = groups.filter((g) => g.changeValue !== null);
    const grew = moved.filter((g) => (g.changeValue as number) > 0);
    if (moved.length > 0 && grew.length > 0) {
      facts.push(metricFact('grown_count', 'Product groups that grew', 'count', grew.length));
      facts.push(
        metricFact(
          'grown_total',
          'Growth across the groups that grew',
          'money',
          grew.reduce((s, g) => s + (g.changeValue as number), 0),
        ),
      );
      facts.push(
        metricFact(
          'all_groups_change',
          'Change across all groups on last year',
          'money',
          moved.reduce((s, g) => s + (g.changeValue as number), 0),
        ),
      );
    }
  }
  if (view !== 'concentration') return facts;
  const ranked = [...groups].sort((a, b) => b.sales - a.sales);
  const top = ranked[0];
  // a share is of everything they bought, the purchases with no product type included
  const whole = total + untyped;
  if (top) facts.push(metricFact('top_group_share', `Share in ${top.name}`, 'rate', top.sales / whole));
  const three = ranked.slice(0, 3).reduce((s, g) => s + g.sales, 0);
  facts.push(metricFact('top_three_share', 'Share in the top three groups', 'rate', three / whole));
  facts.push(metricFact('group_count', 'Product groups with sales', 'count', groups.filter((g) => g.sales > 0).length));
  return facts;
}
