import { randomUUID } from 'node:crypto';
import type {
  AccountItemList,
  AccountMetrics,
  CustomerRef,
  FactOrigin,
  GeneratedAnswer,
  GroupPerformanceList,
  MetricFact,
  ProductGroupList,
  RevenueSummary,
  SourceRow,
  TableSourceSnapshot,
  WhisperBundle,
  WhisperCategory,
} from '@nudge/shared';

const columns = [
  { id: 'metric', label: 'Measure / record', width: 230 },
  { id: 'value', label: 'Value used in answer', width: 230 },
  { id: 'customer', label: 'Customer', width: 220 },
  { id: 'account', label: 'Account number', width: 155 },
  { id: 'period', label: 'Period', width: 235 },
  { id: 'fields', label: 'Source fields', width: 300 },
  { id: 'inputs', label: 'Inputs / source values', width: 350 },
  { id: 'calculation', label: 'Calculation / definition', width: 350 },
];

export function attachTables(answer: GeneratedAnswer, snapshots: TableSourceSnapshot[]): GeneratedAnswer {
  return snapshots.length ? { ...answer, tableSnapshots: [...(answer.tableSnapshots ?? []), ...snapshots] } : answer;
}

export function metricTables(
  customer: CustomerRef,
  asOf: string,
  facts: readonly MetricFact[],
  period: string,
  fallback?: { table: string; category: WhisperCategory },
): TableSourceSnapshot[] {
  const grouped = new Map<string, TableSourceSnapshot>();
  for (const fact of facts) {
    const origin: FactOrigin | undefined =
      fact.origin ??
      (fallback
        ? {
            ...fallback,
            category: /margin|profit|cost|price/i.test(fact.key)
              ? 'Pricing'
              : /orders?|returns?/i.test(fact.key)
                ? 'Operations'
                : fallback.category,
            fields: [],
            calculation: 'Validated tool result; the displayed value is preserved from the answer.',
          }
        : undefined);
    if (!origin) continue;
    const categories = origin.requiredCategories ?? [origin.category];
    const key = `${origin.table}|${categories.join('+')}`;
    let snapshot = grouped.get(key);
    if (!snapshot) {
      snapshot = {
        id: randomUUID(),
        title: `${origin.table} · ${categories.join(' + ')}`,
        table: origin.table,
        asOf,
        capturedAt: new Date().toISOString(),
        customerId: customer.custId,
        categories,
        columns,
        rows: [],
        rowCount: 0,
        partial: false,
      };
      grouped.set(key, snapshot);
    }
    snapshot.rows.push({
      id: `${fact.key}:${snapshot.rows.length}`,
      sortValues: { value: fact.value },
      highlighted: ['value'],
      cells: {
        metric: fact.label,
        value: fact.display,
        customer: customer.name,
        account: customer.accountNumber ?? null,
        period,
        fields: origin.fields.join(', ') || 'Tool projection',
        inputs: origin.inputs
          ? Object.entries(origin.inputs)
              .map(([k, v]) => `${k} = ${v ?? 'not recorded'}`)
              .join('; ')
          : 'Not retained at field level',
        calculation: origin.calculation ?? 'Source value, formatted for display',
      },
    });
    snapshot.rowCount = snapshot.rows.length;
  }
  return [...grouped.values()];
}

export function quarterTables(group: AccountMetrics): TableSourceSnapshot[] {
  return metricTables(group.customer, group.asOf, group.facts, group.covers ?? 'Calendar quarters', {
    table: 'MainSlsHist',
    category: 'Revenue',
  });
}

export function groupPerformanceTables(list: GroupPerformanceList): TableSourceSnapshot[] {
  return metricTables(
    list.customer,
    list.asOf,
    [...list.totals, ...list.groups.flatMap((g) => g.facts.map((f) => ({ ...f, label: `${g.name} · ${f.label}` })))],
    list.covers ?? 'Product-group reporting window',
    {
      table: list.window || list.view === 'margin_change' ? 'MainSlsHist' : 'WebCustDiv + WebTndProd',
      category: list.view.startsWith('margin') ? 'Pricing' : 'Revenue',
    },
  );
}

export function itemTables(list: AccountItemList): TableSourceSnapshot[] {
  return metricTables(
    list.customer,
    list.asOf,
    list.items.flatMap((item) => item.facts.map((f) => ({ ...f, label: `${item.label} · ${f.label}` }))),
    list.title,
    { table: list.source, category: 'Revenue' },
  );
}

export function revenueTables(summary: RevenueSummary): TableSourceSnapshot[] {
  return metricTables(
    summary.customer,
    summary.asOf,
    summary.facts,
    summary.covers ??
      summary.said ??
      (summary.window ? summary.window.replace(/_/g, ' ') : 'Annual rollup; prior-year measures are labelled separately'),
  );
}

export function productGroupTables(list: ProductGroupList): TableSourceSnapshot[] {
  if (!list.groups.length) return [];
  return [
    {
      id: randomUUID(),
      title: 'Product-category evidence',
      table: 'NudgeRevenueProductCategoryTable + ChannelRev201',
      customerId: list.customer.custId,
      categories: ['Revenue'],
      asOf: list.asOf,
      capturedAt: new Date().toISOString(),
      rowCount: list.groups.length,
      partial: list.partial,
      columns: [
        { id: 'group', label: 'Product category', width: 230 },
        { id: 'customer', label: 'Customer', width: 230 },
        { id: 'sales', label: 'Sales over two years', width: 190 },
        { id: 'target', label: 'TargetAnnualSales (source measure)', width: 240 },
        { id: 'model', label: 'Modelled sales over two years', width: 230 },
        { id: 'peers', label: 'Peer benchmark (aggregate)', width: 290 },
        { id: 'definition', label: 'Basis', width: 340 },
      ],
      rows: list.groups.map((g, i) => ({
        id: String(i),
        highlighted: ['sales', 'model'],
        sortValues: { sales: g.sales?.value ?? null, target: g.target?.value ?? null, model: g.model?.value ?? null },
        cells: {
          group: g.name,
          customer: list.customer.name,
          sales: g.sales?.display ?? null,
          target: g.target?.display ?? null,
          model: g.model?.display ?? null,
          peers: g.peers ? `${g.peers.buyers} of ${g.peers.of} ${g.peers.customerType} accounts` : null,
          definition:
            'Category projection and cohort aggregates served to the answer. Modelled sales use the two-year category basis; no peer identities are exposed.',
        },
      })),
    },
  ];
}

export function whisperTables(bundle: WhisperBundle): TableSourceSnapshot[] {
  const grouped = new Map<string, TableSourceSnapshot>();
  for (const whisper of bundle.whispers) {
    const table = whisper.evidence.source;
    const key = `${table}|${whisper.category}`;
    let source = grouped.get(key);
    if (!source) {
      source = {
        id: randomUUID(),
        title: `${table} · ${whisper.category}`,
        table,
        asOf: whisper.evidence.asOf,
        capturedAt: new Date().toISOString(),
        customerId: bundle.customer.custId,
        categories: [whisper.category],
        rowCount: 0,
        partial: bundle.partial,
        columns: [
          { id: 'record', label: 'Analytics record', width: 210 },
          { id: 'text', label: 'Evidence used in answer', width: 450 },
          { id: 'customer', label: 'Customer', width: 230 },
          { id: 'account', label: 'Account number', width: 150 },
          { id: 'group', label: 'Product category', width: 200 },
          { id: 'channel', label: 'Channel', width: 120 },
        ],
        rows: [],
      };
      grouped.set(key, source);
    }
    source.rows.push({
      id: `${whisper.id}:${source.rows.length}`,
      highlighted: ['text'],
      cells: {
        record: whisper.channelDescription,
        text: whisper.text,
        customer: bundle.customer.name,
        account: bundle.customer.accountNumber ?? null,
        group: whisper.productCategory,
        channel: whisper.channelId,
      },
    } satisfies SourceRow);
    source.rowCount = source.rows.length;
  }
  return [...grouped.values()];
}
