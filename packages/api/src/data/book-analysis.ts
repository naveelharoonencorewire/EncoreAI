import type { BookAnalysis, MetricFact, PortfolioView } from '@nudge/shared';
import type { PortfolioRow } from './data-provider';
import { metricDisplay, metricValue } from './metric-format';

// a named count lists that many, since a rep asking for 20 with a share beside each wants the 20, and the cap keeps a spoken list sayable
export const ANALYSIS_ROWS = 10;
export const ANALYSIS_ROWS_MAX = 20;

export interface AnalysisAsk {
  kind: BookAnalysis;
  rows?: number | null;
  tops?: readonly number[];
  level?: { level: number; fall: number; on?: 'previous' | 'current'; yearNamed?: string | null } | null;
  custId?: number | null;
}

export interface AnalysedPart {
  view: PortfolioView;
  rows: PortfolioRow[];
  matched: number;
  // the worked-out figures beside each account, by its id
  extra: Map<number, MetricFact[]>;
  amounts: string | null;
}

export interface BookAnalysisRead {
  parts: AnalysedPart[];
  bookFacts: MetricFact[];
}

function money(key: string, label: string, n: number): MetricFact {
  return { key, label, value: metricValue('money', n), display: metricDisplay('money', n) };
}

function rate(key: string, label: string, r: number): MetricFact {
  return { key, label, value: metricValue('rate', r), display: metricDisplay('rate', r) };
}

function count(key: string, n: number): MetricFact {
  return { key, label: key, value: n, display: String(n) };
}

const cur = (r: PortfolioRow): number => r.currentSales ?? 0;
const prev = (r: PortfolioRow): number => r.previousSales ?? 0;

export function bookTotals(rows: readonly PortfolioRow[]): {
  current: number;
  previous: number;
  change: number;
  rises: number;
  falls: number;
} {
  let current = 0;
  let previous = 0;
  let rises = 0;
  let falls = 0;
  for (const r of rows) {
    current += cur(r);
    previous += prev(r);
    const d = cur(r) - prev(r);
    if (d > 0) rises += d;
    if (d < 0) falls += d;
  }
  return { current, previous, change: current - previous, rises, falls };
}

function withChange(r: PortfolioRow): PortfolioRow {
  const change = cur(r) - prev(r);
  return { ...r, change, rank: change };
}

// the same rule the growth view uses, and a fall against a year of nothing is a new account and no decline, as the declines view has it
const rising = (r: PortfolioRow): boolean => prev(r) > 0 && cur(r) > prev(r);
const falling = (r: PortfolioRow): boolean => prev(r) > 0 && cur(r) < prev(r);

function shares(
  rows: readonly PortfolioRow[],
  key: string,
  label: string,
  of: (r: PortfolioRow) => number,
  total: number,
): Map<number, MetricFact[]> {
  const out = new Map<number, MetricFact[]>();
  if (!(total !== 0 && Number.isFinite(total))) return out;
  for (const r of rows) if (r.custId != null) out.set(r.custId, [rate(key, label, of(r) / total)]);
  return out;
}

function page(rows: number | null | undefined): number {
  return Math.min(Math.max(rows ?? ANALYSIS_ROWS, 1), ANALYSIS_ROWS_MAX);
}

// every figure here is arithmetic on the book's own sales rows, so a share and the total it is a share of come from the one read
export function analyseBook(all: readonly PortfolioRow[], ask: AnalysisAsk): BookAnalysisRead {
  const rows = all.filter((r) => r.currentSales !== null || r.previousSales !== null);
  const t = bookTotals(rows);
  const bookSales = money('book_sales', 'Sales across your book in the last 12 months', t.current);
  const bookBefore = money('book_sales_before', 'Sales across your book the year before', t.previous);
  const bookChange = money('book_change', 'Change across your book', t.change);
  const byCurrent = [...rows].sort((a, b) => cur(b) - cur(a) || (a.custId ?? 0) - (b.custId ?? 0));
  const n = page(ask.rows);

  if (ask.kind === 'share_of_book' || ask.kind === 'concentration') {
    const tops = ask.kind === 'concentration' ? (ask.tops?.length ? ask.tops : [5, 10, 20]) : [];
    const shown = byCurrent.slice(0, ask.kind === 'concentration' ? page(ask.rows ?? Math.max(...tops)) : n);
    const facts: MetricFact[] = [bookSales];
    for (const k of tops) {
      const sum = byCurrent.slice(0, k).reduce((s, r) => s + cur(r), 0);
      facts.push(count(`top_${k}`, k), money(`top_${k}_sales`, `Sales of your top ${k}`, sum));
      if (t.current > 0) facts.push(rate(`top_${k}_share`, `Share of your book held by your top ${k}`, sum / t.current));
    }
    const named = ask.custId != null ? rows.find((r) => r.custId === ask.custId) : undefined;
    if (named && t.current > 0) {
      facts.push(
        money('named_sales', 'Its sales in the last 12 months', cur(named)),
        rate('named_share', 'Its share of your book', cur(named) / t.current),
      );
    }
    return {
      parts: [
        {
          view: 'largest',
          rows: shown,
          matched: rows.length,
          extra: shares(shown, 'share_of_book', "Share of your book's sales", cur, t.current),
          amounts: null,
        },
      ],
      bookFacts: facts,
    };
  }

  if (ask.kind === 'contribution_up' || ask.kind === 'contribution_down') {
    const up = ask.kind === 'contribution_up';
    const moved = rows
      .filter(up ? rising : falling)
      .map(withChange)
      .sort((a, b) => (up ? b.rank - a.rank : a.rank - b.rank) || (a.custId ?? 0) - (b.custId ?? 0));
    const shown = moved.slice(0, n);
    // a book that moved the other way has no rise or fall to share out, so each account's part is of all the rises or all the falls
    const sameWay = up ? t.change > 0 : t.change < 0;
    const whole = sameWay ? t.change : up ? t.rises : t.falls;
    const label = up
      ? sameWay
        ? "Share of your book's rise"
        : 'Share of all the rises'
      : sameWay
        ? "Share of your book's fall"
        : 'Share of all the falls';
    const facts = [
      bookSales,
      bookBefore,
      bookChange,
      ...(sameWay ? [] : [money(up ? 'book_rises' : 'book_falls', up ? 'All the rises' : 'All the falls', whole)]),
    ];
    return {
      parts: [
        {
          view: up ? 'growth' : 'declines',
          rows: shown,
          matched: moved.length,
          extra: shares(shown, up ? 'share_of_rise' : 'share_of_fall', label, (r) => r.rank, whole),
          amounts: null,
        },
      ],
      bookFacts: facts,
    };
  }

  if (ask.kind === 'level_fall' && ask.level) {
    const { level, fall } = ask.level;
    const now = ask.level.on === 'current';
    const hit = rows
      .filter((r) => (now ? cur(r) : prev(r)) > level && falling(r) && (cur(r) - prev(r)) / prev(r) < -fall)
      .map(withChange)
      .sort((a, b) => a.rank - b.rank || (a.custId ?? 0) - (b.custId ?? 0));
    const amounts = `over ${metricDisplay('money', level)} ${now ? 'in the last 12 months' : 'the year before'} and down by more than ${Number((fall * 100).toFixed(1))}%`;
    return {
      parts: [{ view: 'declines', rows: hit.slice(0, ANALYSIS_ROWS_MAX), matched: hit.length, extra: new Map(), amounts }],
      bookFacts: [count('matched', hit.length)],
    };
  }

  const rises = rows
    .filter(rising)
    .map(withChange)
    .sort((a, b) => b.rank - a.rank || (a.custId ?? 0) - (b.custId ?? 0));
  const falls = rows
    .filter(falling)
    .map(withChange)
    .sort((a, b) => a.rank - b.rank || (a.custId ?? 0) - (b.custId ?? 0));
  return {
    parts: [
      { view: 'growth', rows: rises.slice(0, n), matched: rises.length, extra: new Map(), amounts: null },
      { view: 'declines', rows: falls.slice(0, n), matched: falls.length, extra: new Map(), amounts: null },
    ],
    bookFacts: [],
  };
}
