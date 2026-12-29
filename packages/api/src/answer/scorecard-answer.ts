import { asksTwoYears, groupsAsked, SCORECARD_ROWS, SCORECARD_TWO_YEAR_ROWS } from '@nudge/shared';
import type { AccountComparison, AccountScorecard, GeneratedAnswer, MetricFact } from '@nudge/shared';
import { whisperItems } from './speakable';

const TOP_GROUP = 'Largest product group';
const TOP_GROUPS = 'Largest product groups';

type Group = { name: string; sales: MetricFact | null };

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function cell(card: AccountScorecard, key: string): string {
  return card.facts.find((f) => f.key === key)?.display ?? '';
}

function groupText(g: Group): string {
  return g.sales ? `${g.name}, ${g.sales.display}` : g.name;
}

function groupCell(card: AccountScorecard): string {
  return card.topGroup ? groupText(card.topGroup) : '';
}

function allGroups(card: AccountScorecard): Group[] {
  return card.topGroups ?? (card.topGroup ? [card.topGroup] : []);
}

function rowsHeld(cards: AccountScorecard[], twoYears: boolean): { key: string; label: string }[] {
  return [...SCORECARD_ROWS, ...(twoYears ? SCORECARD_TWO_YEAR_ROWS : [])].filter((r) => cards.some((c) => cell(c, r.key) !== ''));
}

// the direction said in words, since a minus sign read aloud is heard as a pause
function spokenChange(card: AccountScorecard): string {
  const pct = card.facts.find((f) => f.key === 'yoy_sales_change_pct');
  const now = card.facts.find((f) => f.key === 'sales_this_year');
  if (!now) return card.customer.name;
  if (!pct || pct.value === null) return `${card.customer.name} ${now.display} in the last 12 months`;
  return `${card.customer.name} ${now.display} in the last 12 months, ${pct.value < 0 ? 'down' : 'up'} ${pct.display.replace(/^[-+]/, '')}`;
}

function claims(cards: AccountScorecard[]): string[] {
  const out: string[] = [];
  for (const c of cards) {
    for (const f of c.facts) out.push(`${f.label} for ${c.customer.name}: ${f.display}`);
    if (c.topGroup) out.push(`${TOP_GROUP} for ${c.customer.name}: ${groupCell(c)}`);
    for (const g of allGroups(c).slice(1)) out.push(`Product group for ${c.customer.name}: ${groupText(g)}`);
  }
  return out;
}

const RANK_MEASURES: Array<{ asked: RegExp; key: string; label: string }> = [
  { asked: /\bgrowth\b|\bgrow\w*\b|\bsales\b/i, key: 'yoy_sales_change_pct', label: 'sales growth' },
  { asked: /\bmargin\b/i, key: 'gross_margin_pct', label: 'gross margin' },
  { asked: /\bdiversity\b|\bproduct[\s-]?groups?\b|\bbreadth\b/i, key: 'product_groups_purchased', label: 'product groups bought' },
  { asked: /\borders?\b/i, key: 'total_orders', label: 'orders' },
];

const ASKS_TO_RANK = /\brank(?:ed|ing|s)?\b|\border them\b|\bbest to worst\b/i;

// a model asked to rank them can call 10.7% lower than 8.7%, so the order is built from the table's own figures and never written by a model
export function rankingLines(cards: AccountScorecard[], asked: string): string[] {
  if (cards.length < 2 || !ASKS_TO_RANK.test(asked)) return [];
  const named = RANK_MEASURES.filter((m) => m.asked.test(asked));
  const lines: string[] = [];
  for (const m of named.length > 0 ? named : RANK_MEASURES.slice(0, 2)) {
    const held = cards
      .map((card) => ({ card, fact: card.facts.find((f) => f.key === m.key) }))
      .filter((x): x is { card: AccountScorecard; fact: MetricFact } => x.fact !== undefined && typeof x.fact.value === 'number');
    if (held.length < 2) continue;
    held.sort((a, b) => (b.fact.value as number) - (a.fact.value as number));
    // "then" carries the order, since a position written as a digit is a figure nothing served
    lines.push(`Ranked by ${m.label}: ${held.map((x) => `${x.card.customer.name} ${x.fact.display}`).join(', then ')}`);
  }
  return lines;
}

export function scorecardAnswer(c: AccountComparison, table: boolean, opportunity: string | null = null, asked = ''): GeneratedAnswer {
  const cards = c.accounts;
  const names = cards.map((a) => a.customer.name);
  const twoYears = asksTwoYears(asked);
  const rows = rowsHeld(cards, twoYears);
  const lines: string[] = [];
  const span = twoYears
    ? 'the last 24 months, as the last 12 months against the 12 months before'
    : 'the last 12 months against the 12 months before';
  if (cards.length === 1 && !table) {
    const card = cards[0];
    lines.push(`## ${card.customer.name}, ${span}`);
    for (const r of rows) lines.push(`- ${r.label}: ${cell(card, r.key)}`);
    const shown = allGroups(card).slice(0, groupsAsked(asked));
    if (shown.length > 1) lines.push(`- ${TOP_GROUPS}: ${shown.map(groupText).join('; ')}`);
    else if (card.topGroup) lines.push(`- ${TOP_GROUP}: ${groupCell(card)}`);
  } else {
    lines.push(cards.length === 1 ? `## ${names[0]}, ${span}` : `## ${joinNames(names)} side by side`);
    lines.push(`| | ${names.join(' | ')} |`, `|---|${names.map(() => '---').join('|')}|`);
    for (const r of rows) lines.push(`| ${r.label} | ${cards.map((card) => cell(card, r.key)).join(' | ')} |`);
    if (cards.some((card) => card.topGroup)) lines.push(`| ${TOP_GROUP} | ${cards.map(groupCell).join(' | ')} |`);
  }
  const ranked = rankingLines(cards, asked);
  if (ranked.length > 0) lines.push('', ...ranked.map((r) => `- ${r}`));
  if (opportunity) lines.push('', `Largest opportunity: ${opportunity}`);
  if (c.covers) lines.push('', `Dates covered: ${c.covers}.`);
  const spoken =
    cards.length === 1
      ? `${spokenChange(cards[0])}. The rest is on screen.`
      : `${cards.map(spokenChange).join('; ')}. The rest of the comparison is on screen.`;
  return {
    spoken,
    written: lines.join('\n'),
    factualClaims: [...claims(cards), ...(opportunity ? [`Largest opportunity: ${opportunity}`] : [])],
    suggestedTalkingPoints: [],
    ...(opportunity ? { spokenItems: whisperItems([{ text: opportunity, productCategory: null }]) } : {}),
  };
}

export function scorecardLines(card: AccountScorecard): string[] {
  const lines = card.facts.map((f) => `${f.label}: ${f.display}`);
  if (card.topGroup) lines.push(`${TOP_GROUP}: ${groupCell(card)}`);
  return lines;
}

export function scorecardAllowList(c: AccountComparison): { value: number | null; display: string; label?: string }[] {
  const flat: { value: number | null; display: string; label?: string }[] = [];
  for (const card of c.accounts) {
    flat.push({ value: null, display: card.customer.name });
    for (const f of card.facts) flat.push(f);
    for (const g of allGroups(card)) {
      flat.push({ value: null, display: g.name });
      if (g.sales) flat.push(g.sales);
    }
  }
  return flat;
}

const SALES_FALL_PCT = 10;
const MARGIN_FALL_POINTS = 1;
const COUNT_FALL_PCT = 10;

// a fall in sales outranks a margin squeeze only once it is material, since a small dip beside a margin a point lower is the lesser worry
export function biggestIssue(card: AccountScorecard): string | null {
  const f = (key: string): MetricFact | undefined => card.facts.find((x) => x.key === key && typeof x.value === 'number');
  const fell = (now: MetricFact | undefined, was: MetricFact | undefined): number | null =>
    now && was && (was.value as number) > 0 ? (((was.value as number) - (now.value as number)) / (was.value as number)) * 100 : null;
  const salesNow = f('sales_this_year');
  const salesWas = f('sales_previous_year');
  const salesFall = fell(salesNow, salesWas);
  const sales = `Sales fell from ${salesWas?.display} the 12 months before to ${salesNow?.display} in the last 12 months`;
  if (salesFall !== null && salesFall >= SALES_FALL_PCT) return sales;
  const marginNow = f('gross_margin_pct');
  const marginWas = f('previous_gross_margin_pct');
  if (marginNow && marginWas && (marginWas.value as number) - (marginNow.value as number) >= MARGIN_FALL_POINTS)
    return `Gross margin fell from ${marginWas.display} the 12 months before to ${marginNow.display} in the last 12 months`;
  if (salesFall !== null && salesFall > 0) return sales;
  const ordersNow = f('total_orders');
  const ordersWas = f('previous_total_orders');
  const ordersFall = fell(ordersNow, ordersWas);
  if (ordersFall !== null && ordersFall >= COUNT_FALL_PCT)
    return `Orders fell from ${ordersWas?.display} the 12 months before to ${ordersNow?.display} in the last 12 months`;
  const valueNow = f('average_order_value');
  const valueWas = f('previous_average_order_value');
  const valueFall = fell(valueNow, valueWas);
  if (valueFall !== null && valueFall >= COUNT_FALL_PCT)
    return `Average order value fell from ${valueWas?.display} the 12 months before to ${valueNow?.display} in the last 12 months`;
  return null;
}

const MEASURES = [
  { name: 'sales', dip: 'sales', now: 'sales_this_year', was: 'sales_previous_year' },
  { name: 'margin', dip: 'gross margin', now: 'gross_margin_pct', was: 'previous_gross_margin_pct' },
  { name: 'orders', dip: 'orders', now: 'total_orders', was: 'previous_total_orders' },
  { name: 'order value', dip: 'order value', now: 'average_order_value', was: 'previous_average_order_value' },
];

// a fall too small to be the issue is still named, so the line never says nothing fell beside a margin a fraction of a point lower
export function concernLine(card: AccountScorecard): string {
  const issue = biggestIssue(card);
  if (issue) return `Biggest concern: ${issue}.`;
  const held: string[] = [];
  const dips: string[] = [];
  for (const m of MEASURES) {
    const now = card.facts.find((x) => x.key === m.now && typeof x.value === 'number');
    const was = card.facts.find((x) => x.key === m.was && typeof x.value === 'number');
    if (!now || !was) continue;
    if ((now.value as number) < (was.value as number) && now.display !== was.display) {
      dips.push(`${dips.length === 0 ? `${m.dip} slipped` : m.dip} from ${was.display} to ${now.display}`);
    } else held.push(m.name);
  }
  const heldWords = joinNames(held);
  if (dips.length === 0) {
    if (held.length === 0) return 'Biggest concern: nothing on their card has fallen.';
    const all = held.length > 2 ? 'all held' : 'held';
    return `Biggest concern: nothing on their card has fallen. ${heldWords.charAt(0).toUpperCase()}${heldWords.slice(1)} ${all} or rose on the year.`;
  }
  const dipWords = joinNames(dips);
  const rest = held.length > 0 ? `, and ${heldWords} held or rose` : '';
  return `Biggest concern: nothing on their card fell by much. ${dipWords.charAt(0).toUpperCase()}${dipWords.slice(1)} on the year${rest}.`;
}

export function pickLine(card: AccountScorecard, why: string): string {
  const change: MetricFact | undefined = card.facts.find((f) => f.key === 'yoy_sales_change');
  const pct = card.facts.find((f) => f.key === 'yoy_sales_change_pct');
  const margin = card.facts.find((f) => f.key === 'gross_margin_pct');
  const was = card.facts.find((f) => f.key === 'previous_gross_margin_pct');
  const figures = [
    change && pct ? `sales ${change.display} on the year, ${pct.display}` : null,
    margin && was ? `gross margin ${margin.display} against ${was.display}` : null,
  ].filter(Boolean);
  return `**My pick:** ${card.customer.name}${figures.length > 0 ? ` (${figures.join('; ')})` : ''}: ${why}`;
}
