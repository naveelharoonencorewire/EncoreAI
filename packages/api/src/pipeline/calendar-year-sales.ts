import { isAnswerChart, longDay } from '@nudge/shared';
import type { AnswerChart, CustomerRef, IntentName, MetricFact } from '@nudge/shared';
import { attachTables, metricTables } from '../answer/table-evidence';
import { finishTurn } from './turn-context';
import type { RoutedTurn } from './turn-context';
import { say } from './answer-shapes';
import { ASKS_A_BRIEFING } from './words';

// a calendar year is separate from the rolling annual summary and from the monthly trend
export function calendarYearsAsked(text: string): number[] | { latest: number } | null {
  if (
    /\b(?:monthly|quarterly|margin|profit|units|orders|items?|products?|groups?|categories)\b|\bby\s+(?:month|quarter)\b|\bmonth[\s-]+by[\s-]+month\b/i.test(
      text,
    )
  )
    return null;
  const years = [...new Set([...text.matchAll(/\b((?:19|20)\d{2})\b/g)].map((m) => Number(m[1])))];
  const yearly = /\b(?:yearly|calendar[ -]year)\s+sales\b|\bsales\s+(?:by|per|each|for each)\s+(?:calendar\s+)?year\b/i.test(text);
  const named = years.length > 1 && /\bsales\b/i.test(text);
  const comparison = years.length > 1 && /\b(?:compare|versus|vs|against)\b/i.test(text);
  if (!yearly && !named && !comparison) return null;
  // a named month or day keeps its existing, more specific reading
  if (
    /\b(?:january|february|march|april|may|june|july|august|september|october|november|december|q[1-4]|quarter)\b|\b\d{4}-\d{2}-\d{2}\b/i.test(
      text,
    )
  )
    return null;
  if (years.length === 2 && /\b(?:from|between)\b|\d{4}\s*[-\u2013]\s*\d{4}/i.test(text)) {
    const [from, to] = years;
    return to >= from ? Array.from({ length: to - from + 1 }, (_, i) => from + i) : [];
  }
  const count = /\b(?:last|past)\s+(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten)\s+years\b/i.exec(text);
  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  const n = count ? Number(count[1]) || words.indexOf(count[1].toLowerCase()) : 2;
  return years.length ? years.sort((a, b) => a - b) : { latest: Math.max(1, n) };
}

// a briefing, routed or asked for in the words, keeps its own answer when it names two years
const ASKED_AS_SALES = new Set<IntentName>(['period_sales', 'revenue', 'revenue_facts']);

export async function calendarYearSales(t: RoutedTurn, customer: CustomerRef) {
  if (!ASKED_AS_SALES.has(t.intent) || t.callPrep || ASKS_A_BRIEFING.test(t.text)) return null;
  const requested = calendarYearsAsked(t.text);
  if (requested === null) return null;
  const { tools, stateStore, validator } = t.deps;
  const asOf = await tools.asOf();
  const finish = (answer: ReturnType<typeof say>, found = true) => {
    t.state.activeCustomer = customer;
    t.state.lastIntent = 'period_sales';
    t.out.answeredAs = 'period_sales';
    t.out.alsoAsked = [];
    t.state.pendingClarification = null;
    t.state.clarifyStreak = 0;
    stateStore.save(t.state);
    return finishTurn(t, found ? 'answered' : 'not_found', answer, null, [], asOf, 'GetPeriodSales', customer.custId);
  };
  if (Array.isArray(requested) && requested.length === 0)
    return finish(say('That year range runs backwards. Please give the earlier year first.'), false);
  const coverage = await tools.coverageDate();
  if (!coverage || !t.scope.allowedCategories.includes('Revenue'))
    return finish(
      say("I don't have calendar-year sales available for this account. You can ask for its available monthly sales history."),
      false,
    );
  const year = Number(coverage.slice(0, 4));
  const read = (from: string, to: string, said: string) =>
    t.timed('tool', 'ok', () => tools.runAccountDays({ customer, scope: t.scope, from, to, said }));
  // the bounds are the entity's ledger coverage, not this account's first or last purchase
  const bounds = await read(`${year}-01-01`, coverage, 'the latest calendar year');
  if (!bounds?.heldFrom || !bounds.heldTo)
    return finish(
      say("I don't have dated ledger coverage to verify calendar-year totals. You can ask for the available monthly sales history."),
      false,
    );
  const end = coverage < bounds.heldTo ? coverage : bounds.heldTo;
  const latest = Number(end.slice(0, 4));
  const years = Array.isArray(requested)
    ? requested
    : Array.from({ length: requested.latest }, (_, i) => latest - requested.latest + 1 + i);
  const matchYtd =
    years.includes(latest) &&
    /\b(?:growth|change|compare|versus|vs|against)\b|\byear[\s-]+(?:over|on)[\s-]+year\b/i.test(t.text) &&
    !end.endsWith('-12-31');
  const facts: MetricFact[] = [];
  const unavailable: number[] = [];
  for (const y of years.slice(0, 10)) {
    const from = `${y}-01-01`;
    const fullEnd = `${y}-12-31`;
    if (from < bounds.heldFrom || from > end) {
      unavailable.push(y);
      continue;
    }
    // growth is compared over matching dates, with a leap day clamped in a year that has none
    const month = Number(end.slice(5, 7));
    const day = Math.min(Number(end.slice(8, 10)), new Date(Date.UTC(y, month, 0)).getUTCDate());
    const matchedEnd = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const to = matchYtd ? matchedEnd : fullEnd < end ? fullEnd : end;
    const label = to === fullEnd ? String(y) : `${y} YTD through ${longDay(to)}`;
    const row = await read(from, to, label);
    const sales = row?.facts.find((f) => f.key === 'days_sales');
    if (!sales || sales.value === null || !Number.isFinite(sales.value)) {
      unavailable.push(y);
      continue;
    }
    facts.push({ ...sales, key: `calendar_sales_${y}`, label });
  }
  const partial = facts.some((f) => f.label.includes('YTD'));
  const note = [
    partial
      ? matchYtd
        ? 'Matching year-to-date periods are shown for a like-for-like comparison.'
        : 'YTD totals cover part of a year; full-year and YTD totals are not like-for-like growth comparisons.'
      : '',
    unavailable.length ? `Complete calendar-year coverage is unavailable for ${unavailable.join(', ')}.` : '',
    years.length > 10 ? 'Only the first ten requested years are shown.' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const period = facts.map((f) => f.label).join('; ');
  const chart: AnswerChart = {
    kind: 'bar',
    title: `${customer.name} · sales by calendar year`,
    measure: 'Sales',
    unit: 'money',
    period: [period, note].filter(Boolean).join('. '),
    source: 'Their invoice ledger, by calendar year',
    asOf,
    partial: partial || unavailable.length > 0 || years.length > 10,
    points: facts.map((f) => ({ label: f.label, value: f.value!, display: f.display })),
  };
  const lines = facts.map((f) => `${f.label}: ${f.display}`);
  const fallback =
    facts.length < 2
      ? 'There are fewer than two verified calendar-year totals to chart. You can ask for a monthly sales chart instead.'
      : '';
  const answer = {
    ...say([`${customer.name} · sales by calendar year`, ...lines, note, fallback].filter(Boolean).join('\n')),
    factualClaims: lines,
    chart: isAnswerChart(chart) ? chart : undefined,
  };
  const checked = validator.validateFacts(answer, facts, asOf, customer.name);
  t.mark('validate', checked.ok ? 'ok' : 'fallback', checked.ok ? undefined : checked.violations.join('; '));
  t.annotate(`GetPeriodSales calendar years ${years.join(', ')}, ${facts.length} verified totals from the dated ledger`);
  return finish(
    attachTables(answer, metricTables(customer, asOf, facts, period, { table: 'MainSlsHist', category: 'Revenue' })),
    facts.length > 0,
  );
}
