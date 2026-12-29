import { LADDER_WINDOWS } from '@nudge/shared';
import type { LadderSplit, LadderWindow, AccountMetrics, GeneratedAnswer, MetricFact } from '@nudge/shared';
import { insertBeforeTail } from './answer-layout';
import { factsAnswer } from './figures-answer';
import { shownItem, spokenItems } from './speakable';

const LADDER_COLUMNS: Readonly<Record<LadderWindow, string>> = {
  month: 'Last month',
  quarter: 'Last quarter',
  six_months: 'Six months',
  ytd: 'Year to date',
  year: '12 months',
  two_years: 'Two years',
};

const LADDER_MEASURES = { sales: 'Sales', orders: 'Orders', units: 'Units' } as const;

function ladderCells(
  facts: readonly MetricFact[],
): { item: string; window: LadderWindow; measure: string; display: string; span: string }[] {
  const out: { item: string; window: LadderWindow; measure: string; display: string; span: string }[] = [];
  for (const f of facts) {
    const m = /^ladder_(.+)_(month|quarter|six_months|ytd|year|two_years)_(sales|orders|units)$/.exec(f.key);
    if (!m) continue;
    const span = f.label.split(', ').slice(-1)[0] ?? '';
    out.push({
      item: m[1],
      window: m[2] as LadderWindow,
      measure: m[3],
      display: f.display,
      span: `${LADDER_COLUMNS[m[2] as LadderWindow].toLowerCase()} ${span}`,
    });
  }
  return out;
}

export function ladderAnswer(group: AccountMetrics, rowNoun = 'item'): GeneratedAnswer {
  const cells = ladderCells(group.facts);
  const items = [...new Set(cells.map((c) => c.item))];
  const windows = LADDER_WINDOWS.filter((w) => cells.some((c) => c.window === w));
  const measures = (['sales', 'orders', 'units'] as const).filter((m) => cells.some((c) => c.measure === m));
  const coded =
    rowNoun === 'item'
      ? spokenItems(
          items
            .filter((i) => i !== 'all')
            .map((i) => {
              const it = shownItem(i);
              return { ...it, shown: [...it.shown, `Item ${i}`, `item ${i}`] };
            }),
        )
      : [];
  if (items.length === 1 && measures.length === 1) {
    return {
      ...factsAnswer(group.customer.name, group.facts, 'sales by period', 'Revenue', 'trend', false, 'by period', null),
      spokenItems: coded,
    };
  }
  const at = (item: string, w: LadderWindow, m: string): string =>
    cells.find((c) => c.item === item && c.window === w && c.measure === m)?.display ?? '';
  const head = (cols: string[]): string[] => [`| ${cols.join(' | ')} |`, `|${cols.map(() => '---').join('|')}|`];
  const rows =
    items.length > 1
      ? [
          ...head([rowNoun[0].toUpperCase() + rowNoun.slice(1), ...windows.map((w) => LADDER_COLUMNS[w])]),
          ...items.map((i) => `| ${i} | ${windows.map((w) => at(i, w, measures[0])).join(' | ')} |`),
        ]
      : [
          ...head(['Period', ...measures.map((m) => LADDER_MEASURES[m])]),
          ...windows.map((w) => `| ${LADDER_COLUMNS[w]} | ${measures.map((m) => at(items[0], w, m)).join(' | ')} |`),
        ];
  const spans = windows.map((w) => cells.find((c) => c.window === w)?.span).filter(Boolean);
  const what =
    items.length > 1
      ? `${LADDER_MEASURES[measures[0]].toLowerCase()} of each ${rowNoun}`
      : items[0] === 'all'
        ? 'their figures'
        : `item ${items[0]}`;
  const written = [`## ${group.customer.name} - ${what} by period`, ...rows, '', `Dates covered: ${spans.join('; ')}.`].join('\n');
  const first = group.facts.find((f) => f.key.endsWith('_year_' + measures[0])) ?? group.facts[0];
  const spoken = `${group.customer.name}, ${what} by period. ${first ? `${first.label}: ${first.display}.` : ''} The rest is on your screen.`;
  return {
    spoken,
    written,
    factualClaims: group.facts.map((f) => `${f.label}: ${f.display}`),
    suggestedTalkingPoints: [],
    spokenItems: coded,
  };
}

export function ladderSplitAnswer(
  whole: AccountMetrics,
  splits: { metrics: AccountMetrics; by: LadderSplit }[],
  spoken = false,
): { answer: GeneratedAnswer; onScreen: string | null } {
  const base = ladderAnswer(whole);
  const NOUN = { group: 'product group', item: 'item' } as const;
  const shown = splits.filter((s) => s.metrics.facts.length > 0);
  if (shown.length === 0) return { answer: base, onScreen: null };
  const tables = shown.map((s) => ladderAnswer(s.metrics, NOUN[s.by]));
  const written = tables
    .map((t, i) => (i < tables.length - 1 ? t.written.replace(/\n+Dates covered: [^\n]*$/, '') : t.written))
    .join('\n\n');
  const answer: GeneratedAnswer = {
    ...base,
    spoken: `${base.spoken} The split by ${shown.map((s) => NOUN[s.by]).join(' and by ')} is on your screen.`,
    written: spoken ? base.written : insertBeforeTail(base.written, written, base.framing),
    factualClaims: [...base.factualClaims, ...tables.flatMap((t) => t.factualClaims)],
    spokenItems: [...(base.spokenItems ?? []), ...tables.flatMap((t) => t.spokenItems ?? [])],
  };
  return { answer, onScreen: spoken ? written : null };
}
