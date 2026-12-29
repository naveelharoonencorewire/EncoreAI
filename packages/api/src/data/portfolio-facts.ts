import { daysOpen, productSubject } from '@nudge/shared';
import type { MetricFact, PortfolioEntry, PortfolioView } from '@nudge/shared';
import type { PortfolioRow, WindowSalesRow } from './data-provider';
import { metricDisplay, metricFact, metricValue, ROLLING_YEAR } from './metric-format';
import { buildTrendFacts } from './trend-facts';

function usable(n: number | null): n is number {
  return n !== null && Number.isFinite(n);
}

function counted(n: number | null | undefined): n is number {
  return usable(n ?? null) && (n as number) > 0;
}

// an item row falls back to their own code when the feed carries no description, and a rep cannot say "SIEM-A6X30175050 (N)" out loud
function sayable(name: string, view: PortfolioView): string {
  if (view !== 'group_items' && view !== 'top_items') return name;
  return productSubject(name)?.searchFor ?? name;
}

export function toPortfolioEntry(row: PortfolioRow, view: PortfolioView): PortfolioEntry {
  const entry = entryOf(row, view);
  const coded = view === 'group_items' || view === 'top_items' ? { ...entry, itemCode: row.name } : entry;
  return row.custId != null ? { ...coded, custId: row.custId } : coded;
}

function entryOf(row: PortfolioRow, view: PortfolioView): PortfolioEntry {
  const name = sayable(row.name, view);
  const facts: MetricFact[] = [];
  if (view === 'type_mix') {
    const accounts = usable(row.accounts) ? [metricFact('accounts_of_type', 'Accounts of this type', 'count', row.accounts)] : [];
    const year = buildTrendFacts({
      lastYearSales: row.currentSales,
      previousYearSales: row.previousSales,
      yoySalesChange: null,
      lastMonthSales: null,
      previousMonthSales: null,
      momSalesChange: null,
    }).filter((f) => f.key !== 'yoy_sales_change');
    // types with sales are ranked by them, so sales leads and the figure said first is the one the list is in order of
    const [current, ...rest] = year;
    facts.push(...(current?.key === 'sales_this_year' ? [current, ...accounts, ...rest] : [...accounts, ...year]));
    if (counted(row.orders)) facts.push(metricFact('type_orders', 'Orders in the last 12 months', 'count', row.orders));
    if (usable(row.orderValue ?? null))
      facts.push(metricFact('type_order_value', 'Average order value', 'money', row.orderValue as number));
    return { name, facts, rank: row.rank };
  }
  if (view === 'opportunity') {
    if (usable(row.opportunity)) facts.push(metricFact('opportunity_value', 'Opportunity behind the account', 'money', row.opportunity));
    if (usable(row.accounts)) facts.push(metricFact('opportunity_count', 'Openings on the account', 'count', row.accounts));
    return { name, facts, rank: row.rank };
  }
  if (view === 'week_plan') {
    const kind = [row.whisperKind, row.group].filter(Boolean).join(', ');
    if (kind) facts.push({ key: 'plan_kind', label: 'Whisper', value: null, display: kind });
    if (row.whisperSaid) facts.push({ key: 'plan_said', label: 'It says', value: null, display: row.whisperSaid });
    if (usable(row.opportunity)) facts.push(metricFact('opportunity_gross_profit', 'Gross profit opportunity', 'money', row.opportunity));
    else if (usable(row.revenueImpact ?? null))
      facts.push(metricFact('opportunity_revenue', 'Revenue opportunity', 'money', row.revenueImpact as number));
    return { name, facts, rank: row.rank };
  }
  if (view === 'group_opportunity') {
    if (usable(row.opportunity)) facts.push(metricFact('opportunity_gross_profit', 'Gross profit opportunity', 'money', row.opportunity));
    if (usable(row.realistic ?? null))
      facts.push(metricFact('opportunity_realistic', 'Realistic sales opportunity', 'money', row.realistic as number));
    if (usable(row.bought ?? null))
      facts.push(metricFact('opportunity_bought', 'Bought in the last 24 months', 'money', row.bought as number));
    if (usable(row.couldBuy ?? null))
      facts.push(metricFact('opportunity_could_buy', 'Could buy in the same 24 months', 'money', row.couldBuy as number));
    // only where one word covered several of their groups, so the rep can tell an LTNG line from a Lighting Dimmers one
    if (row.group) facts.push({ key: 'opportunity_group', label: 'Product group', value: null, display: row.group });
    return { name, facts, rank: row.rank };
  }
  if (view === 'assignments') {
    if (usable(row.currentSales)) facts.push(metricFact('sales_this_year', ROLLING_YEAR, 'money', row.currentSales));
    if (usable(row.orders ?? null)) facts.push(metricFact('total_orders', 'Orders', 'count', row.orders as number));
    return { name, facts, rank: row.rank };
  }
  if (view === 'group_items' || view === 'top_items') {
    if (usable(row.currentSales)) facts.push(metricFact('item_sales', 'Sales across your accounts', 'money', row.currentSales));
    if (usable(row.accounts)) facts.push(metricFact('item_accounts', 'Accounts buying it', 'count', row.accounts));
    return { name, facts, rank: row.rank };
  }
  if (view === 'largest_gp') {
    if (usable(row.grossProfit ?? null))
      facts.push(metricFact('gross_profit_this_year', 'Gross profit in the last 12 months', 'money', row.grossProfit as number));
    if (usable(row.marginNow ?? null))
      facts.push(metricFact('margin_this_year', 'Gross margin in the last 12 months', 'rate', row.marginNow as number));
    if (usable(row.currentSales)) facts.push(metricFact('sales_this_year', ROLLING_YEAR, 'money', row.currentSales));
    if (usable(row.grossProfitBefore ?? null))
      facts.push(metricFact('gross_profit_previous_year', 'Gross profit the year before', 'money', row.grossProfitBefore as number));
    return { name, facts, rank: row.rank };
  }
  if (view === 'largest' || view === 'smallest' || view === 'declines' || view === 'growth') {
    const year = buildTrendFacts({
      lastYearSales: row.currentSales,
      previousYearSales: row.previousSales,
      yoySalesChange: view === 'declines' || view === 'growth' ? row.change : null,
      lastMonthSales: null,
      previousMonthSales: null,
      momSalesChange: null,
    });
    return { name, facts: year, rank: row.rank };
  }
  if (view === 'orders_up_sales_down') {
    const year = buildTrendFacts({
      lastYearSales: row.currentSales,
      previousYearSales: row.previousSales,
      yoySalesChange: null,
      lastMonthSales: null,
      previousMonthSales: null,
      momSalesChange: null,
    });
    if (usable(row.orders ?? null))
      year.push(metricFact('orders_this_year', 'Orders in the last 12 months', 'count', row.orders as number));
    if (usable(row.ordersBefore ?? null))
      year.push(metricFact('orders_previous_year', 'Orders the 12 months before', 'count', row.ordersBefore as number));
    if (usable(row.orders ?? null) && usable(row.ordersBefore ?? null)) {
      const more = (row.orders as number) - (row.ordersBefore as number);
      year.push({
        key: 'orders_change',
        label: 'Change in orders',
        value: more,
        display: `${more > 0 ? '+' : ''}${metricDisplay('count', more)}`,
      });
    }
    return { name, facts: year, rank: row.rank };
  }
  if (view === 'one_order') {
    if (usable(row.currentSales)) facts.push(metricFact('order_value', 'Order value', 'money', row.currentSales));
    if (row.lastBought) facts.push({ key: 'order_day', label: 'Ordered on', value: null, display: row.lastBought });
    return { name, facts, rank: row.rank };
  }
  if (view === 'margin_down') {
    if (usable(row.currentSales)) facts.push(metricFact('sales_this_year', ROLLING_YEAR, 'money', row.currentSales));
    if (usable(row.previousSales)) facts.push(metricFact('sales_previous_year', 'Sales the year before', 'money', row.previousSales));
    if (usable(row.marginNow ?? null))
      facts.push(metricFact('margin_this_year', 'Gross margin in the last 12 months', 'rate', row.marginNow as number));
    if (usable(row.marginBefore ?? null))
      facts.push(metricFact('margin_previous_year', 'Gross margin the year before', 'rate', row.marginBefore as number));
    return { name, facts, rank: row.rank };
  }
  if (view === 'returns') {
    if (usable(row.currentSales)) facts.push(metricFact('returns_value', 'Returns in the last 12 months', 'money', row.currentSales));
    if (usable(row.orders ?? null)) facts.push(metricFact('returns_count', 'Returns', 'count', row.orders as number));
    return { name, facts, rank: row.rank };
  }
  if (view === 'call_first') {
    if (usable(row.signals ?? null))
      facts.push({ key: 'call_signals', label: 'Signals', value: null, display: `${row.signals} of ${row.signalsOf ?? 3}` });
    if (usable(row.change)) {
      facts.push(
        ...buildTrendFacts({
          lastYearSales: row.currentSales,
          previousYearSales: row.previousSales,
          yoySalesChange: row.change,
          lastMonthSales: null,
          previousMonthSales: null,
          momSalesChange: null,
        }),
      );
    }
    if (row.group) facts.push({ key: 'stopped_group', label: 'Product group stopped', value: null, display: row.group });
    if (usable(row.groupBefore ?? null))
      facts.push(metricFact('group_sales_before', 'Sales in it the 12 months before', 'money', row.groupBefore as number));
    if (usable(row.opportunity)) facts.push(metricFact('opportunity_value', 'Opportunity behind the account', 'money', row.opportunity));
    if (counted(row.quotesOpen)) facts.push(metricFact('quotes_open', 'Open quotes', 'count', row.quotesOpen));
    if (counted(row.quotesOpen) && usable(row.quoteValue ?? null))
      facts.push(metricFact('quotes_value', 'Value of open quotes', 'money', row.quoteValue as number));
    return { name, facts, rank: row.rank };
  }
  // how long it has been open counted to today since nothing in the feed closes it
  if (view === 'open_quotes') {
    if (usable(row.quoteValue ?? null)) facts.push(metricFact('quote_value', 'Quote value', 'money', row.quoteValue as number));
    if (row.quotedOn) facts.push({ key: 'quoted_on', label: 'Quoted on', value: null, display: row.quotedOn });
    const open = row.quotedOn ? daysOpen(row.quotedOn) : null;
    if (usable(open)) facts.push(metricFact('days_open', 'Days open', 'count', open));
    return { name, facts, rank: row.rank };
  }
  if (view === 'group_stopped') {
    if (row.group) facts.push({ key: 'stopped_group', label: 'Product group', value: null, display: row.group });
    if (usable(row.previousSales))
      facts.push(metricFact('group_sales_before', 'Sales in it the 12 months before', 'money', row.previousSales));
    if (usable(row.currentSales)) facts.push(metricFact('group_sales_now', 'Sales in it in the last 12 months', 'money', row.currentSales));
    if (row.lastBought) facts.push({ key: 'last_bought', label: 'Last bought in it', value: null, display: row.lastBought });
    return { name, facts, rank: row.rank };
  }
  if (view === 'stopped') {
    if (usable(row.previousSales)) facts.push(metricFact('sales_before', 'Sales the 12 months before', 'money', row.previousSales));
    // credits can outweigh what little was sold, and saying the net is why an account with ledger lines in the span is still on the list
    if (usable(row.currentSales) && (row.currentSales as number) < 0)
      facts.push(
        metricFact('net_sales_in_span', 'Net sales in that time, after credits that outweigh what they bought', 'money', row.currentSales),
      );
    // a day and not a figure, so it carries no value for the allow-list
    if (row.lastBought) facts.push({ key: 'last_bought', label: 'Last bought', value: null, display: row.lastBought });
    return { name, facts, rank: row.rank };
  }
  if (view === 'group_leaders' || view === 'group_gap') {
    if (usable(row.currentSales)) facts.push(metricFact('group_sales', 'Sales in this group', 'money', row.currentSales));
    if (view === 'group_leaders' && usable(row.previousSales))
      facts.push(metricFact('group_sales_before', 'Sales in it the 12 months before', 'money', row.previousSales));
    // their table leaves both counts at 0 on rows with sales in the group, so a 0 there is an empty column and not a count
    if (counted(row.orders)) facts.push(metricFact('group_orders', 'Orders', 'count', row.orders));
    if (counted(row.items)) facts.push(metricFact('group_items', 'Items bought', 'count', row.items));
    return { name, facts, rank: row.rank };
  }
  if (usable(row.currentSales)) facts.push(metricFact('sales_this_year', ROLLING_YEAR, 'money', row.currentSales));
  if (usable(row.previousSales)) facts.push(metricFact('sales_previous_year', 'Sales previous year', 'money', row.previousSales));
  if (usable(row.change)) facts.push(metricFact('yoy_sales_change', 'Year-over-year change', 'money', row.change));
  return { name, facts, rank: row.rank };
}

// labelled for the span since "the last 12 months" would be wrong on it
export function toRangedDeclineEntry(row: { custId: number; name: string; now: number; before: number }, noun: string): PortfolioEntry {
  const change = row.now - row.before;
  return {
    name: row.name,
    custId: row.custId,
    rank: change,
    facts: [
      metricFact('window_sales', `Sales in ${noun}`, 'money', row.now),
      metricFact('window_sales_before', `Sales in the same ${noun.replace(/^(the|those) /, '')} a year before`, 'money', row.before),
      metricFact('window_change', 'Change', 'money', change),
      ...(row.before > 0
        ? [
            {
              key: 'window_change_pct',
              label: 'Change in percent',
              value: metricValue('rate', change / row.before),
              display: `${change > 0 ? '+' : ''}${metricDisplay('rate', change / row.before)}`,
            },
          ]
        : []),
    ],
  };
}

export function toWindowEntry(row: WindowSalesRow, label: string): PortfolioEntry {
  const days = /^\d/.test(label);
  const on = label.startsWith('the last day') || (days && !label.includes(' to ')) ? 'on' : days ? 'from' : 'in';
  return {
    name: row.name,
    custId: row.custId,
    rank: row.sales,
    facts: [
      metricFact('window_sales', `Sales ${on} ${label}`, 'money', row.sales),
      metricFact('window_orders', `Orders ${on} ${label}`, 'count', row.orders),
    ],
  };
}
