import { isAnswerChart, periodPhrase } from '@nudge/shared';
import type {
  AccountMetrics,
  AccountItemList,
  GroupPerformanceList,
  AccountComparison,
  AnswerChart,
  MetricFact,
  PortfolioResult,
} from '@nudge/shared';

type Row = { label: string; fact: MetricFact | undefined };
type Context = Pick<AnswerChart, 'title' | 'period' | 'source' | 'asOf' | 'partial'>;

function chart(
  context: Context,
  rows: Row[],
  measure: string,
  unit: AnswerChart['unit'],
  kind: AnswerChart['kind'] = 'bar',
): AnswerChart | undefined {
  // a missing value is not a zero, and dropping its row would misstate a ranking
  if (rows.some((r) => !r.fact || r.fact.value === null)) return undefined;
  const result = {
    ...context,
    kind,
    measure,
    unit,
    points: rows.map(({ label, fact }) => ({ label, value: fact!.value!, display: fact!.display })),
  };
  return isAnswerChart(result) ? result : undefined;
}

export function salesSeriesChart(group: AccountMetrics, quarterly = false): AnswerChart | undefined {
  const pattern = quarterly ? /^quarter_\d+$/ : /^month_sales_\d+$/;
  const facts = group.facts.filter((f) => pattern.test(f.key));
  if (quarterly) {
    const quarters = ['January', 'April', 'July', 'October'];
    const order = (f: MetricFact) => {
      const match = /^Sales in (January|April|July|October) to \w+ (\d{4})$/.exec(f.label);
      return match ? Number(match[2]) * 4 + quarters.indexOf(match[1]) : NaN;
    };
    facts.sort((a, b) => order(a) - order(b));
    if (facts.some((f, i) => !Number.isFinite(order(f)) || (i > 0 && order(f) - order(facts[i - 1]) !== 1))) return undefined;
  }
  if (!quarterly) {
    facts.sort((a, b) => Number(b.key.split('_').at(-1)) - Number(a.key.split('_').at(-1)));
    // a line must not bridge an unreported month as if the series ran on through it
    if (facts.some((f, i) => i > 0 && Number(facts[i - 1].key.split('_').at(-1)) - Number(f.key.split('_').at(-1)) !== 1)) return undefined;
  }
  const rows = facts.map((fact) => ({ label: fact.label.replace(/^Sales in /, ''), fact }));
  return chart(
    {
      title: `${group.customer.name} · sales ${quarterly ? 'by quarter' : 'by month'}`,
      period: `${rows[0]?.label ?? ''} to ${rows.at(-1)?.label ?? ''}`,
      source: group.source,
      asOf: group.asOf,
      partial: group.partial,
    },
    rows,
    'Sales',
    'money',
    'line',
  );
}

export function itemsChart(list: AccountItemList, lapsed = false): AnswerChart | undefined {
  if (lapsed && list.sort && list.sort !== 'sales') return undefined;
  const sort = lapsed ? 'sales' : (list.sort ?? 'sales');
  const measure = lapsed ? 'Sales in the purchase period' : { sales: 'Sales', units: 'Units', orders: 'Orders' }[sort];
  const key = lapsed ? 'item_was_worth' : `item_${sort}`;
  const rows = list.items.slice(0, 10).map((r) => ({ label: r.label, fact: r.facts.find((f) => f.key === key) }));
  // the tool title carries the actual window, so an assumed year never takes its place
  return chart(
    {
      title: `${list.customer.name} · ${lapsed ? 'products they stopped buying' : `${measure.toLowerCase()} by product`}`,
      period: exactRange(list) || list.title,
      source: list.source,
      asOf: list.asOf,
      partial: list.partial || list.items.length > 10 || (lapsed && Boolean(list.also?.items.length)),
    },
    rows,
    measure,
    sort === 'sales' ? 'money' : 'count',
  );
}

export function groupsChart(list: GroupPerformanceList): AnswerChart | undefined {
  const changes = ['growth', 'decline', 'drift'].includes(list.view);
  // margin and concentration questions need chart definitions of their own
  if (!changes && list.view !== 'size') return undefined;
  const key = changes ? 'group_change' : 'group_sales';
  const rows = list.groups.slice(0, 10).map((r) => ({ label: r.name, fact: r.facts.find((f) => f.key === key) }));
  return chart(
    {
      title: `${list.customer.name} · product groups`,
      period: exactRange(list) || periodPhrase(list.window, list.covers),
      source: 'Their own transaction data',
      asOf: list.asOf,
      partial: list.partial || list.groups.length > 10,
    },
    rows,
    changes ? 'Change in sales against the year before' : 'Sales',
    'money',
  );
}

export function comparisonChart(c: AccountComparison): AnswerChart | undefined {
  // only the same measure is compared across accounts, and a single scorecard stays as text
  const rows = c.accounts.map((a) => ({
    label: `${a.customer.name}${a.customer.accountNumber ? ` (${a.customer.accountNumber})` : ''}`,
    fact: a.facts.find((f) => f.key === 'sales_this_year'),
  }));
  return chart(
    {
      title: 'Account sales comparison',
      period: `Last 12 months${c.covers ? ` · ${c.covers}` : ''}`,
      source: 'Their own transaction data',
      asOf: c.asOf,
      partial: c.partial,
    },
    rows,
    'Sales',
    'money',
  );
}

export function portfolioChart(result: PortfolioResult): AnswerChart | undefined {
  const keys: Partial<Record<PortfolioResult['view'], string>> = {
    largest: 'sales_this_year',
    type_mix: 'sales_this_year',
    top_items: 'item_sales',
    group_items: 'item_accounts',
  };
  const key = keys[result.view];
  // opportunity, mixed signals and assignments have no comparable sales series
  if (!key) return undefined;
  const rows = result.entries
    .slice(0, 10)
    .map((r) => ({ label: `${r.name}${r.accountNumber ? ` (${r.accountNumber})` : ''}`, fact: r.facts.find((f) => f.key === key) }));
  return chart(
    {
      title:
        result.view === 'type_mix'
          ? 'Sales by customer type'
          : result.view === 'largest'
            ? 'Sales by account'
            : result.view === 'group_items'
              ? 'Accounts buying each product'
              : 'Sales by product',
      period: result.covers || result.span || 'Last 12 months',
      source: 'Their own transaction data',
      asOf: result.asOf,
      partial: result.partial || result.startAt > 1 || result.nextStartAt !== null || result.entries.length > 10,
    },
    rows,
    result.view === 'group_items' ? 'Accounts buying' : 'Sales',
    result.view === 'group_items' ? 'count' : 'money',
  );
}

// the exact date range a newer build adds to item and group lists; older lists fall back to their own period wording
function exactRange(list: object): string | null {
  const between = (list as { between?: unknown }).between;
  return typeof between === 'string' && between ? between : null;
}
