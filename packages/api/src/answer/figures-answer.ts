import { PERIOD_LABEL, periodPhrase } from '@nudge/shared';
import type {
  AccountMetrics,
  GeneratedAnswer,
  PeriodSummary,
  MetricFact,
  RevenueFocus,
  RevenueSummary,
  WhisperCategory,
} from '@nudge/shared';
import { frame, looksDeclining } from './framing';
import type { AnswerTopic } from './framing';
import { trendWorkings } from '../data/trend-facts';
import { heldBack, joinWords, insertBeforeTail, compose } from './answer-layout';
import { namedItemsSaid } from './speakable';

export interface FactLike {
  label: string;
  display: string;
}

const REVENUE_TOPIC: Record<RevenueFocus, AnswerTopic> = {
  headline: 'sales_headline',
  sales_history: 'sales_headline',
  orders: 'order_pattern',
  margin: 'margin',
  product_breadth: 'product_breadth',
  fulfilment: 'fulfilment',
  sale_base: 'sale_base',
  profitability: 'margin',
};

function directionLead(facts: readonly { key: string; value: number | null }[]): string | null {
  const yoy = facts.find((f) => f.key === 'yoy_sales_change');
  const value = yoy?.value ?? null;
  if (value === null || value === 0) return null;
  return value < 0 ? "They're down year on year." : "They're up year on year.";
}

export function factsAnswer(
  name: string,
  list: readonly FactLike[],
  noun: string,
  category: WhisperCategory,
  topic: AnswerTopic,
  declining = false,
  period: string | null = null,
  covers: string | null = null,
  lead: string | null = null,
): GeneratedAnswer {
  if (list.length === 0) {
    const msg = `I don't have ${noun} for ${name}.`;
    return { spoken: msg, written: msg, factualClaims: [], suggestedTalkingPoints: [] };
  }
  const claims = list.map((f) => `${f.label}: ${f.display}`);
  const heading = period ? `## ${name}, ${period}${covers ? `, ${covers}` : ''}` : `## ${name}`;
  const written = [heading, ...(lead ? [lead, ''] : []), ...claims.map((c) => `- ${c}`)].join('\n');
  // the period rides with the first figure, where a sentence of its own could be dropped by the model, unless its label already says it
  const ride = period && !list[0].label.toLowerCase().includes(period.toLowerCase()) ? period : null;
  const say = heldBack(
    list.map((f, i) => `${f.label}${ride && i === 0 ? `, ${ride}` : ''} ${f.display}.`),
    'figures',
  );
  const base: GeneratedAnswer = {
    spoken: `${name}.${lead ? ` ${lead}` : ''} ${say.spoken}`,
    written,
    factualClaims: claims,
    suggestedTalkingPoints: [],
    heldBack: say.held,
  };
  return compose(base, frame({ category, topic, source: 'their own transaction data', hasFacts: true, incomplete: false, declining }));
}

export function revenueAnswer(summary: RevenueSummary): GeneratedAnswer {
  // the yearly columns carry dates only when they were asked for, so they are said as well as shown
  const dated = !summary.window && summary.covers ? `Dates covered: ${summary.covers}.` : null;
  const base = factsAnswer(
    summary.customer.name,
    summary.facts,
    'revenue figures',
    'Revenue',
    REVENUE_TOPIC[summary.focus],
    false,
    summary.said ? `over ${summary.said}` : periodPhrase(summary.window),
    dated ? null : summary.covers,
    dated,
  );
  if (!summary.annualOnly || summary.annualOnly.length === 0 || summary.facts.length === 0) return base;
  const note = `\nTheir own definitions of ${joinWords(summary.annualOnly)} only exist over the year, so those are not in this.`;
  return { ...base, written: insertBeforeTail(base.written, note, base.framing), spoken: base.spoken };
}

export function marginByMonthAnswer(group: AccountMetrics): GeneratedAnswer {
  const now = group.facts.find((f) => f.key === 'gross_margin_pct');
  const before = group.facts.find((f) => f.key === 'previous_gross_margin_pct');
  const months = group.facts.filter((f) => f !== now && f !== before);
  const lead = now ? `${now.label}: ${now.display}${before ? `, against ${before.display} the year before` : ''}.` : null;
  const year = [now, before].filter((f): f is NonNullable<typeof f> => f !== undefined);
  if (months.length === 0) return factsAnswer(group.customer.name, year, 'gross margin', 'Pricing', 'trend');
  const answer = factsAnswer(
    group.customer.name,
    months,
    'gross margin',
    'Pricing',
    'trend',
    false,
    'margin month by month',
    group.covers ?? null,
    lead,
  );
  return { ...answer, factualClaims: [...year.map((f) => `${f.label}: ${f.display}`), ...answer.factualClaims] };
}

export function quarterlyAnswer(group: AccountMetrics, lead: string | null = null): GeneratedAnswer {
  return factsAnswer(group.customer.name, group.facts, 'quarterly sales', 'Revenue', 'trend', false, 'quarter by quarter', null, lead);
}

// where a fall began, read off the quarter figures already served, so the sentence quotes nothing the tool did not
export function whereItFell(group: AccountMetrics): string | null {
  const quarters = group.facts.filter((f) => /^quarter_\d+$/.test(f.key) && typeof f.value === 'number');
  if (quarters.length < 2) return null;
  const value = (f: MetricFact): number => f.value as number;
  const at = quarters.reduce((best, f, i) => (value(f) > value(quarters[best]) ? i : best), 0);
  const peak = quarters[at];
  if (value(peak) <= 0) return null;
  const name = (f: MetricFact): string => f.label.replace(/^Sales in /, '');
  const last = quarters[quarters.length - 1];
  if (at === quarters.length - 1)
    return `Their latest quarter, ${name(last)}, was their largest of the last two years at ${peak.display}, so these quarters show no fall.`;
  // the peak alone can sit long before the break, so the sharpest quarter on quarter fall after it is named too, as the two quarters served
  let sharp = at + 1;
  for (let i = at + 2; i < quarters.length; i++)
    if (value(quarters[i - 1]) - value(quarters[i]) > value(quarters[sharp - 1]) - value(quarters[sharp])) sharp = i;
  const count = quarters.length === 8 ? 'eight' : String(quarters.length);
  const opening =
    at === 0
      ? `Their largest quarter of the last two years was ${name(peak)} at ${peak.display}, the first of these ${count}, so the fall may have begun earlier.`
      : `Their sales started dropping after ${name(peak)}, their largest quarter of the last two years at ${peak.display}.`;
  const fall = `The sharpest fall came in ${name(quarters[sharp])}: ${quarters[sharp - 1].display} the quarter before and ${quarters[sharp].display} in it.`;
  const latest = sharp < quarters.length - 1 ? ` The latest, ${name(last)}, was ${last.display}.` : '';
  return `${opening} ${fall}${latest}`;
}

export function monthByMonthAnswer(group: AccountMetrics): GeneratedAnswer {
  const answer = factsAnswer(
    group.customer.name,
    group.facts,
    'monthly sales',
    'Monthly',
    'trend',
    false,
    'month by month',
    group.covers ?? null,
  );
  const months = group.facts.filter((f) => /^month_sales_\d+$/.test(f.key));
  const nonzero = months.filter((f) => f.value !== 0);
  if (
    months.length < 2 ||
    months.length !== group.facts.length ||
    months.some((f) => f.value === null || !Number.isFinite(f.value)) ||
    (nonzero.length > 0 && nonzero.length >= months.length / 2)
  )
    return answer;
  const period = group.covers ? ` (${group.covers})` : '';
  const zero = months.find((f) => f.value === 0)!.display;
  const spoken = nonzero.length
    ? `${nonzero.map((f) => `${f.label} ${f.display}`).join('; ')}; the other reported months had ${zero} sales.`
    : `Sales were ${zero} in all reported months.`;
  return { ...answer, spoken: `${group.customer.name}${period}. ${spoken}`, heldBack: undefined };
}

export function trendAnswer(group: AccountMetrics): GeneratedAnswer {
  const base = factsAnswer(
    group.customer.name,
    group.facts,
    'trend figures',
    'Trending',
    'trend',
    looksDeclining(group.facts),
    null,
    null,
    directionLead(group.facts),
  );
  const workings = trendWorkings(group.facts);
  if (workings.length === 0) return base;
  const note = `\nHow the ${workings.length === 1 ? 'change is' : 'changes are'} worked out:\n${workings.map((w) => `- ${w}`).join('\n')}`;
  return { ...base, written: insertBeforeTail(base.written, note, base.framing) };
}

export function returnsAnswer(group: AccountMetrics): GeneratedAnswer {
  // a counted period cuts its own days, so calling sixty of them the last month is the wrong label on a right figure
  const phrase = group.said ? `over ${group.said}` : periodPhrase(group.window);
  const answer = factsAnswer(group.customer.name, group.facts, 'returns figures', 'Operations', 'returns', false, phrase, group.covers);
  return group.namedItems?.length ? { ...answer, spokenItems: namedItemsSaid(group.namedItems) } : answer;
}

export function opportunityTotalAnswer(group: AccountMetrics): GeneratedAnswer {
  return factsAnswer(group.customer.name, group.facts, 'any open opportunities to add up', 'Revenue', 'opportunity_total');
}

export function accountDaysAnswer(name: string, said: string, facts: readonly MetricFact[]): GeneratedAnswer {
  const sales = facts.find((f) => f.key === 'days_sales');
  const orders = facts.find((f) => f.key === 'days_orders');
  const written = [`## ${name} - ${said}`, ...facts.map((f) => `- ${f.label}: ${f.display}`)].join('\n');
  const spoken =
    sales && orders
      ? `${name}: ${sales.label.replace(/^Sales /, 'sales ')} were ${sales.display}, on ${orders.display} ${orders.value === 1 ? 'order' : 'orders'}.`
      : `${name}, ${said}.`;
  return { spoken, written, factualClaims: facts.map((f) => `${f.label}: ${f.display}`), suggestedTalkingPoints: [] };
}

// the window is always shorter than a year, since the twelve buckets cover 361 days and cannot make one
export function periodAnswer(summary: PeriodSummary): GeneratedAnswer {
  const name = summary.customer.name;
  // year to date carries a window it is not named after
  const label = summary.said ?? PERIOD_LABEL[summary.window];
  if (summary.facts.length === 0 && summary.groups.length === 0) {
    const msg = `I don't have sales for ${name} over ${label}.`;
    return { spoken: msg, written: msg, factualClaims: [], suggestedTalkingPoints: [] };
  }
  const oneMonth = summary.named === true && Boolean(summary.covers);
  const asked = summary.group ? String(summary.group) : null;
  const buysNone = asked !== null && summary.groups.length === 0;
  const claims = summary.facts.map((f) => `${f.label}: ${f.display}`);
  const totals = asked ? claims.map((c) => c.replace(/^Sales in /, 'Sales across all groups in ')) : claims;
  const groupRows = summary.groups.map((g) => `${g.name} - ${g.facts.map((f) => `${f.label} ${f.display}`).join(', ')}`);
  const written = [
    `## ${name}${asked ? ` - ${asked}` : ''} - ${oneMonth ? String(summary.covers) : `${label}${summary.covers && !summary.said ? `, ${summary.covers}` : ''}`}`,
    ...(summary.dates ? [`Dates covered: ${summary.dates}.`, ''] : []),
    ...(summary.note ? [summary.note, ''] : []),
    ...(buysNone ? [`They bought no ${asked} in this period. The account total is below.`, ''] : []),
    ...(asked ? groupRows.map((r) => `- ${r}`) : []),
    ...totals.map((c) => `- ${c}`),
    ...(asked ? [] : groupRows.map((r) => `- ${r}`)),
  ].join('\n');
  const lead = asked ? summary.groups[0]?.facts[0] : summary.facts[0];
  const account = summary.facts[0];
  const spoken =
    (summary.note ? `${summary.note} ` : '') +
    `${name}. ` +
    (buysNone ? `They bought no ${asked} in this period. ${account ? `Across all groups, ${account.display}.` : ''}` : '') +
    (!buysNone && asked && lead ? `${asked}, ${lead.label} ${lead.display}. ` : '') +
    (!asked && lead ? `${lead.label} ${lead.display}. ` : '') +
    (!asked && summary.groups[0] ? `Most of it in ${summary.groups[0].name}.` : '');
  const base: GeneratedAnswer = {
    spoken: spoken.trim(),
    written,
    factualClaims: [
      ...claims,
      ...totals,
      ...summary.groups.flatMap((g) => [`Product group: ${g.name}`, ...g.facts.map((f) => `${g.name} ${f.label}: ${f.display}`)]),
    ],
    suggestedTalkingPoints: [],
  };
  return compose(
    base,
    frame({
      category: 'Revenue',
      topic: 'period_sales',
      source: 'their own transaction data',
      hasFacts: true,
      incomplete: summary.partial,
    }),
  );
}
