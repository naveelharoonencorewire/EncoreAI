import { ladderSpan, yearBeforeSpan } from '@nudge/shared';
import type { BookMonth, BookTrend, BookTrendLine, GeneratedAnswer, MetricFact } from '@nudge/shared';
import { spokenItems } from './speakable';

function monthName(day: string, back = 0): string {
  const [y, m] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 - back, 1)).toLocaleString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function bookTrendAnswer(trend: BookTrend, monthAsked = false): { answer: GeneratedAnswer; facts: MetricFact[] } {
  const money = (n: number): string =>
    n < 0 ? `-$${Math.round(Math.abs(n)).toLocaleString('en-US')}` : `$${Math.round(n).toLocaleString('en-US')}`;
  const pct = (now: number, before: number): string | null =>
    before > 0 ? `${now >= before ? '+' : ''}${(((now - before) / before) * 100).toFixed(1)}%` : null;
  const facts: MetricFact[] = [];
  const fact = (key: string, label: string, value: number, display: string): string => {
    facts.push({ key, label, value, display });
    return `${label}: ${display}`;
  };
  const year = trend.on ? ladderSpan('year', trend.on) : null;
  const before = trend.on ? yearBeforeSpan(trend.on) : null;
  const change = trend.current - trend.previous;
  const changePct = pct(trend.current, trend.previous);
  const totals = [
    fact('book_sales', `Sales in the last 12 months${year ? `, ${year}` : ''}`, Math.round(trend.current), money(trend.current)),
    fact(
      'book_sales_before',
      `Sales the 12 months before${before ? `, ${before}` : ''}`,
      Math.round(trend.previous),
      money(trend.previous),
    ),
    fact('book_change', 'Change on the year', Math.round(change), money(change)),
    ...(changePct ? [fact('book_change_pct', 'Change in percent', Number(changePct.replace(/[+%]/g, '')), changePct)] : []),
  ];
  const moved = (l: BookTrendLine, key: string): string => {
    const d = l.current - l.previous;
    const p = pct(l.current, l.previous);
    fact(`${key}_change`, `${l.name} change`, Math.round(d), money(d));
    if (p) fact(`${key}_pct`, `${l.name} change in percent`, Number(p.replace(/[+%]/g, '')), p);
    fact(`${key}_now`, `${l.name} sales`, Math.round(l.current), money(l.current));
    fact(`${key}_before`, `${l.name} last year`, Math.round(l.previous), money(l.previous));
    const name = l.group ? `${l.name} (${l.group})` : l.name;
    return `- ${name} - Change on last year ${money(d)}${p ? `, Change in percent ${p}` : ''}, Sales ${money(l.current)}, Last year ${money(l.previous)}`;
  };
  const month = monthAsked ? (trend.month ?? null) : null;
  const told = month ? monthTold(month, fact, money, pct) : null;
  const groups = trend.groups.map((g, i) => moved(g, `book_group_${i}`));
  const items = trend.items.map((it, i) => moved(it, `book_item_${i}`));
  const way = change < 0 ? 'Your book is down on the year.' : 'Your book is up on the year.';
  const written = [
    ...(told ? told.written : []),
    '## Your whole book, the last 12 months against the 12 months before',
    way,
    '',
    ...totals.map((t) => `- ${t}`),
    ...(groups.length > 0 ? ['', '## The product groups that moved it most', ...groups] : []),
    ...(items.length > 0 ? ['', '## The items that moved it most', ...items] : []),
  ].join('\n');
  const lead = trend.groups[0];
  const spoken = [
    told?.spoken ?? '',
    told
      ? `Over the last 12 months, sales are ${money(trend.current)} against ${money(trend.previous)} the year before${changePct ? `, ${changePct}` : ''}.`
      : `Across your whole book, sales are ${money(trend.current)} over the last 12 months against ${money(trend.previous)} the year before${changePct ? `, ${changePct}` : ''}.`,
    lead ? `The biggest move is ${lead.name}, ${money(lead.current - lead.previous)}.` : '',
    'The groups and items behind it are on your screen.',
  ]
    .filter(Boolean)
    .join(' ');
  const said = spokenItems(
    trend.items.map((l) => ({ shown: [l.group ? `${l.name} (${l.group})` : l.name, l.name], codes: [l.name], group: l.group })),
  );
  return {
    answer: { spoken, written, factualClaims: facts.map((f) => `${f.label}: ${f.display}`), suggestedTalkingPoints: [], spokenItems: said },
    facts,
  };
}

// a rep asking about this month gets the last complete one, named, since the current month is still being invoiced
function monthTold(
  m: BookMonth,
  fact: (key: string, label: string, value: number, display: string) => string,
  money: (n: number) => string,
  pct: (now: number, before: number) => string | null,
): { written: string[]; spoken: string } {
  const [now, prior, ago] = [0, 1, 12].map((back) => monthName(m.end, back));
  const count = (n: number): string => Math.round(n).toLocaleString('en-US');
  const share = (key: string, label: string, a: number, b: number): string[] => {
    const p = pct(a, b);
    return p ? [fact(key, label, Number(p.replace(/[+%]/g, '')), p)] : [];
  };
  const rows = [
    fact('book_month_sales', `Sales in ${now}`, Math.round(m.now.sales), money(m.now.sales)),
    fact('book_month_orders', `Orders in ${now}`, Math.round(m.now.orders), count(m.now.orders)),
    fact('book_month_before_sales', `Sales in ${prior}`, Math.round(m.before.sales), money(m.before.sales)),
    fact('book_month_before_orders', `Orders in ${prior}`, Math.round(m.before.orders), count(m.before.orders)),
    ...share('book_month_before_pct', `Sales change on ${prior}`, m.now.sales, m.before.sales),
    fact('book_month_last_year_sales', `Sales in ${ago}`, Math.round(m.lastYear.sales), money(m.lastYear.sales)),
    fact('book_month_last_year_orders', `Orders in ${ago}`, Math.round(m.lastYear.orders), count(m.lastYear.orders)),
    ...share('book_month_last_year_pct', `Sales change on ${ago}`, m.now.sales, m.lastYear.sales),
  ];
  const way = (a: number, b: number): string => (a < b ? 'down' : 'up');
  return {
    written: [
      `## Your whole book in ${now}, the last complete month in your data`,
      `Your book is ${way(m.now.sales, m.before.sales)} on ${prior} and ${way(m.now.sales, m.lastYear.sales)} on ${ago}.`,
      '',
      ...rows.map((r) => `- ${r}`),
      '',
    ],
    spoken: `In ${now}, the last complete month, your whole book sold ${money(m.now.sales)} on ${count(m.now.orders)} orders, against ${money(m.before.sales)} in ${prior} and ${money(m.lastYear.sales)} in ${ago}.`,
  };
}
