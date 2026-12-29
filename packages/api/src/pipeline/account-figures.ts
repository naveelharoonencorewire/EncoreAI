import {
  asksAboutMargin,
  asksAboutMarginChange,
  asksAboutTheMonth,
  asksAboutTheYearOnly,
  asksBiggestConcern,
  asksForDates,
  asksForScorecard,
  asksForTheYear,
  asksMarginOverTime,
  asksBestAndWorstMonths,
  asksMonthByMonth,
  asksOnlyOrderTotals,
  asksQuarterByQuarter,
  asksTwoYears,
  asksWhenItFell,
  asksWhatChanged,
  asksWhatWasBought,
  asksYearToDate,
  countedMonths,
  countFromText,
  datesNamed,
  daysAsked,
  yearAsDays,
  isMonthWindow,
  isPeriodWindow,
  isRevenueFocus,
  ladderSplitsAsked,
  ladderWindowsAsked,
  longDay,
  MONTHLY_FEED_N,
  orderKindsAsked,
  quarterRange,
  quartersAsked,
  possessive,
  windowFromText,
  windowUnderAYear,
  yearNamed,
} from '@nudge/shared';
import { MONTHLY_GROUP_DROP } from '../data/whisper-period';
import type { CustomerRef, IntentName, PermissionScope, Whisper } from '@nudge/shared';
import { ITEM_VIEW_TOPIC } from '../answer/framing';
import { withBestAndWorst } from '../answer/best-months';
import { itemsNotice } from '../answer/list-notices';
import { whereItFell } from '../answer/figures-answer';
import { groupNamedIn } from '../data/portfolio-group';
import { yearFactsOnly } from '../data/trend-facts';
import { readPeriod } from '../tools/period-span';
import { finishTurn } from './turn-context';
import type { PipelineDeps, RoutedTurn } from './turn-context';
import { serveScorecard } from './scorecard-turn';
import type { PipelineResult } from './pipeline-result';
import { say } from './answer-shapes';
import {
  askedWindow,
  ASKS_FOR_MONTHLY_WHISPERS,
  asksHowManyOrders,
  asksWhatOneBought,
  NAMES_ITEMS,
  NAMES_PRODUCT_LINES,
  NAMES_SALES,
} from './words';
import { withLeads } from './account-feeds';
import { namedDays, windowDays } from './named-days';

export const MONTH_BY_MONTH_FROM = new Set<IntentName>(['period_sales', 'monthly', 'trend_facts', 'revenue_facts']);

const GROUP_BREADTH = new Set(['product_groups_purchased', 'potential_product_groups']);

async function monthlyFeed(
  deps: PipelineDeps,
  customer: CustomerRef,
  scope: PermissionScope,
  annotate: (detail: string) => void,
): Promise<Whisper[]> {
  const bundle = await deps.tools.run({ tool: 'GetWhispersByCategory', customer, category: 'Monthly', scope });
  annotate(`GetWhispersByCategory category=Monthly, ${bundle.whispers.length} whispers beside the figures`);
  return bundle.whispers;
}

export async function figuresAcrossIntents(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  // a name given to a question asked back is not the question, so its shape is read from the question resumed
  const { scope, askedText: text, voice, state, timed, mark, annotate, out, turn, intent } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  const periodNamed =
    askedWindow(text, turn.classification) !== null ||
    datesNamed(text).length > 0 ||
    asksYearToDate(text) ||
    yearNamed(text) !== null ||
    (countedMonths(text) ?? 12) !== 12;
  if (asksAboutMarginChange(text) && intent !== 'recommendation') {
    mark('classify', 'ok', `asked where ${customer.name}'s margin compressed, answered group by group against the year before`);
    const list = await timed('tool', 'ok', () =>
      tools.runGroupPerformance({
        customer,
        scope,
        view: 'margin_change',
        window: null,
        groupQuery: null,
        topN: countFromText(text),
      }),
    );
    annotate(`GetProductGroupPerformance view=margin_change, ${list.groups.length} groups, as of ${list.asOf}`);
    const served = answers.groupPerformance(list);
    const v = validator.validateGroupPerformance(served, list);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    const pricing =
      list.groups.length > 0 ? await timed('tool', 'ok', () => tools.runPriceMethod({ customer, scope, window: null })) : null;
    const answer = pricing ? answers.withPriceEvidence(served, pricing) : served;
    state.activeCustomer = customer;
    state.lastIntent = 'group_performance';
    out.answeredAs = 'group_performance';
    state.lastGroupView = 'margin_change';
    state.groupsShown = list.groups.map((g) => g.name);
    state.lastGroupAsk = null;
    state.groupsBelowFloor = null;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    out.gap = null;
    out.alsoAsked = [];
    stateStore.save(state);
    return finishTurn(
      t,
      list.groups.length === 0 ? 'not_found' : 'answered',
      answer,
      null,
      [],
      list.asOf,
      'GetProductGroupPerformance',
      customer.custId,
    );
  }
  // a brief, a payback or a comparison the model chose already carries what concerns the account, so "labor is their biggest worry" never turns it into the card
  const ownAnswer = intent === 'recommendation' || intent === 'visit_brief' || intent === 'money_case' || intent === 'against_incumbent';
  if ((asksForScorecard(text) || asksBiggestConcern(text)) && !periodNamed && !ownAnswer) {
    mark('classify', 'ok', `asked for ${customer.name} on several measures at once, answered as one card`);
    return serveScorecard(t, [customer]);
  }

  // an item question takes this path only for a named period, and leaves the window the model picked to its own list
  const between =
    MONTH_BY_MONTH_FROM.has(intent) && asksWhatOneBought(text)
      ? await windowDays(t, text)
      : intent === 'item_facts' && asksWhatWasBought(text)
        ? await namedDays(t, text)
        : null;
  if (between) {
    const fetched = await timed('tool', 'ok', () => tools.runItems({ customer, scope, sort: 'sales', view: 'top', between }));
    // "the top two" is how many the rep asked to see, so the list stops there and is not a cut list
    const count = countFromText(text);
    const list = count && count < fetched.items.length ? { ...fetched, items: fetched.items.slice(0, count), partial: false } : fetched;
    annotate(`GetCustomerItems between ${between.from} and ${between.to}, ${list.items.length} items from ${list.source}`);
    const answer = answers.items(list, ITEM_VIEW_TOPIC.top);
    const v = validator.validateItemList(answer, list);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    out.listNotice = itemsNotice(list);
    state.activeCustomer = customer;
    state.lastIntent = 'item_facts';
    out.answeredAs = 'item_facts';
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(
      t,
      list.items.length === 0 ? 'not_found' : 'answered',
      answer,
      null,
      [],
      list.asOf,
      'GetCustomerItems',
      customer.custId,
    );
  }

  // the monthly columns hold sales only, so an order count over a window is read off the dated ledger
  const orderDays = intent === 'period_sales' && asksHowManyOrders(text) ? await windowDays(t, text) : null;
  const counted = orderDays ? await timed('tool', 'ok', () => tools.runAccountDays({ customer, scope, ...orderDays })) : null;
  if (orderDays && counted) {
    annotate(`asked how many orders in ${orderDays.said}, read off the dated ledger for ${customer.name}`);
    const answer = answers.accountDays(customer.name, orderDays.said, counted.facts);
    const v = validator.validateFacts(answer, counted.facts, counted.asOf, customer.name);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    state.activeCustomer = customer;
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(t, 'answered', answer, null, [], counted.asOf, 'GetPeriodSales', customer.custId);
  }

  const whenItFell = asksWhenItFell(text);
  // a sales history is read as the calendar quarters, the one basis for a largest quarter, unless the words ask for a year or name a period
  const salesHistory =
    intent === 'revenue_facts' &&
    turn.classification.focus === 'sales_history' &&
    !periodNamed &&
    !asksForTheYear(text) &&
    !asksTwoYears(text);
  const quartersNamed = MONTH_BY_MONTH_FROM.has(intent) ? quartersAsked(text) : null;
  // one quarter the monthly series reaches keeps its comparison with the quarter before
  const ofTheYear =
    quartersNamed && (quartersNamed.quarters.length !== 1 || quarterRange(text, await tools.coverageDate()) === null)
      ? quartersNamed
      : null;
  if (
    MONTH_BY_MONTH_FROM.has(intent) &&
    (asksQuarterByQuarter(text) || whenItFell || salesHistory || ofTheYear) &&
    ladderWindowsAsked(text).length === 0
  ) {
    const quarters = await timed('tool', 'ok', () => tools.runQuarterly({ customer, scope, only: ofTheYear }));
    const asked = ofTheYear
      ? `${ofTheYear.quarters.length > 0 ? `Q${ofTheYear.quarters.join(', Q')} of` : 'the quarters of'} ${ofTheYear.year}`
      : '';
    const which = ofTheYear ? ` for ${asked}` : '';
    annotate(
      `GetPeriodSales quarter by quarter${which}${whenItFell ? ' for when it fell' : ''}, ${quarters.facts.length} figures, as of ${quarters.asOf}`,
    );
    if (ofTheYear && quarters.facts.length === 0 && quarters.covers) {
      state.activeCustomer = customer;
      state.pendingClarification = null;
      stateStore.save(state);
      const missing = `I don't hold ${asked} for ${customer.name}. Their quarters run from ${quarters.covers}.`;
      return finishTurn(t, 'not_found', say(missing), null, [], quarters.asOf, 'GetPeriodSales', customer.custId);
    }
    const answer = answers.quarterly(quarters, whenItFell ? whereItFell(quarters) : null);
    const v = validator.validateMetrics(answer, quarters);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    out.alsoAsked = out.alsoAsked.filter((a) => !['period_sales', 'monthly', 'trend_facts', 'revenue_facts'].includes(a.intent));
    state.activeCustomer = customer;
    state.lastIntent = 'period_sales';
    state.periodAsked = text;
    out.answeredAs = 'period_sales';
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(
      t,
      quarters.facts.length === 0 ? 'not_found' : 'answered',
      answer,
      null,
      [],
      quarters.asOf,
      'GetPeriodSales',
      customer.custId,
    );
  }

  const ladderWindows = MONTH_BY_MONTH_FROM.has(intent) ? ladderWindowsAsked(text) : [];
  if (ladderWindows.length > 0) {
    const splits = ladderSplitsAsked(text);
    const [ladder, ...split] = await timed('tool', 'ok', () =>
      Promise.all([
        tools.runPeriodLadder({ scope, customer, windows: ladderWindows, measures: ['sales'] }),
        ...splits.map((by) => tools.runPeriodLadder({ scope, customer, windows: ladderWindows, measures: ['sales'], by })),
      ]),
    );
    annotate(
      `GetPeriodSales by period, ${ladderWindows.join(', ')}${splits.length > 0 ? `, split by ${splits.join(' and ')}` : ''}, ${ladder.facts.length} figures, as of ${ladder.asOf}`,
    );
    const laid = answers.ladderSplit(
      ladder,
      split.map((metrics, i) => ({ metrics, by: splits[i] })),
      Boolean(voice),
    );
    const answer = laid.answer;
    out.shownApart = laid.onScreen;
    const v = validator.validateMetrics(answer, { ...ladder, facts: [ladder, ...split].flatMap((s) => s.facts) });
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    out.alsoAsked = out.alsoAsked.filter((a) => !['period_sales', 'monthly', 'trend_facts', 'revenue_facts'].includes(a.intent));
    state.activeCustomer = customer;
    state.lastIntent = 'period_sales';
    state.periodAsked = text;
    out.answeredAs = 'period_sales';
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(
      t,
      ladder.facts.length === 0 ? 'not_found' : 'answered',
      answer,
      null,
      [],
      ladder.asOf,
      'GetPeriodSales',
      customer.custId,
    );
  }

  if ((MONTH_BY_MONTH_FROM.has(intent) || intent === 'pricing') && asksMarginOverTime(text)) {
    const series = await timed('tool', 'ok', () => tools.runMarginByMonth({ customer, scope }));
    annotate(`GetPeriodSales margin month by month, ${series.facts.length} months, as of ${series.asOf}`);
    const answer = answers.marginByMonth(series);
    const v = validator.validateMetrics(answer, series);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    out.alsoAsked = out.alsoAsked.filter((a) => !['period_sales', 'monthly', 'trend_facts', 'revenue_facts', 'pricing'].includes(a.intent));
    state.activeCustomer = customer;
    state.lastIntent = 'period_sales';
    state.periodAsked = text;
    out.answeredAs = 'period_sales';
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(
      t,
      series.facts.length === 0 ? 'not_found' : 'answered',
      answer,
      null,
      [],
      series.asOf,
      'GetPeriodSales',
      customer.custId,
    );
  }

  // the highest and lowest months are only ever in the month series, so that ask is served from it whatever it was routed as
  const bestMonths = asksBestAndWorstMonths(text);
  if (bestMonths || (MONTH_BY_MONTH_FROM.has(intent) && asksMonthByMonth(text))) {
    const series = await timed('tool', 'ok', () => tools.runMonthByMonth({ customer, scope, months: countedMonths(text) ?? 12 }));
    annotate(`GetPeriodSales month by month, ${series.facts.length} months, ${series.covers ?? 'no months'}, as of ${series.asOf}`);
    const listed = answers.monthByMonth(series);
    const answer = bestMonths ? withBestAndWorst(listed, series, text) : listed;
    const v = validator.validateMetrics(answer, series);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    out.alsoAsked = out.alsoAsked.filter((a) => !['period_sales', 'monthly', 'trend_facts', 'revenue_facts'].includes(a.intent));
    state.activeCustomer = customer;
    state.lastIntent = 'period_sales';
    state.periodAsked = text;
    out.answeredAs = 'period_sales';
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(
      t,
      series.facts.length === 0 ? 'not_found' : 'answered',
      answer,
      null,
      [],
      series.asOf,
      'GetPeriodSales',
      customer.custId,
    );
  }
  return null;
}

export async function revenueFacts(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { scope, askedText: text, state, timed, mark, annotate, out, turn, intent } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  // revenue facts come from the NudgeRevenueTable snapshot, and the answer is deterministic with no model on this path
  if (intent === 'revenue_facts') {
    const raw = turn.classification.focus;
    const focus = raw && isRevenueFocus(raw) ? raw : 'headline';
    const window = askedWindow(text, turn.classification);
    // the rollup holds two annual columns, and asking for two years would otherwise be answered with the more recent one under a heading saying the last year
    const twoYears = asksTwoYears(text);
    const served = await timed('tool', 'ok', () =>
      tools.runRevenue({
        customer,
        focus,
        scope,
        window,
        twoYears,
        onlyOrderTotals: asksOnlyOrderTotals(text) || /\baverage\s+order\s+(?:size|value)\b/i.test(text),
        orderKinds: orderKindsAsked(text),
        wantsDates: t.datesAsked === true || asksForDates(text),
      }),
    );
    // a name given to a question asked back is not the question, which is what decides lines or items
    const asked = t.askedText;
    const lines = focus === 'product_breadth' && !window && NAMES_PRODUCT_LINES.test(asked) && !NAMES_ITEMS.test(asked);
    // "how many lines" beside the items may be product lines, so the group counts stay in, since dropping them would be a guess
    const items =
      focus === 'product_breadth' && !window && NAMES_ITEMS.test(asked) && !NAMES_PRODUCT_LINES.test(asked) && !/\blines?\b/i.test(asked);
    const kept = lines || items ? served.facts.filter((f) => GROUP_BREADTH.has(f.key) === lines) : served.facts;
    const summary = kept.length > 0 && kept.length < served.facts.length ? { ...served, facts: kept } : served;
    if (lines && out.gap === 'sku_count') out.gap = null;
    annotate(
      `GetRevenueSummary focus=${focus} window=${twoYears ? 'two years' : (window ?? 'annual')}, ${summary.facts.length} facts, as of ${summary.asOf}`,
    );
    const answer = answers.revenue(summary);
    const v = validator.validateRevenue(answer, summary);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    const yearBeforeShown = summary.facts.some((f) => f.key.startsWith('previous_'));
    out.alsoAsked = out.alsoAsked.filter(
      (a) =>
        !(a.intent === 'revenue_facts' && (a.focus ?? 'headline') === focus) &&
        !(a.intent === 'trend_facts' && yearBeforeShown && focus !== 'headline' && !NAMES_SALES.test(text)),
    );
    state.activeCustomer = customer;
    state.activePeriod = turn.period;
    state.activeRegion = turn.region;
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(t, 'answered', answer, null, [], summary.asOf, 'GetRevenueSummary', customer.custId);
  }
  return null;
}

export async function trendFacts(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { scope, askedText: text, voice, state, timed, mark, annotate, out, turn, intent, claim } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  if (intent === 'trend_facts') {
    // the trend is year on year and month on month, so a window under a year is answered from the period sales that hold it
    if (windowUnderAYear(text)) {
      mark('classify', 'ok', 'a trend over a window under a year, answered from the sales for that window and the one before');
      return periodSales({ ...t, intent: 'period_sales' }, customer);
    }
    // the drift read needs nothing from the trend, so both run at once under one span and its notes stay on that span
    const [whole, moved] = await timed('tool', 'ok', () =>
      Promise.all([
        tools.runTrend({ customer, scope }),
        asksWhatChanged(text)
          ? tools.runGroupPerformance({ customer, scope, view: 'drift', window: null, groupQuery: null, topN: null })
          : null,
      ]),
    );
    const group = asksAboutTheYearOnly(text) ? { ...whole, facts: yearFactsOnly(whole.facts) } : whole;
    annotate(`GetCustomerTrend, ${group.facts.length} of ${whole.facts.length} facts from ${group.source}, as of ${group.asOf}`);
    const shown = answers.trend(group);
    const year = whole.facts.find((f) => f.key === 'sales_this_year');
    const refuted =
      claim && year && typeof year.value === 'number' && claim.amount > year.value && !/\b(?:19|20)\d{2}\b/.test(text)
        ? `Their figures don't show ${claim.said}. ${customer.name} bought ${year.display} in the whole of the last 12 months.`
        : null;
    const said = refuted ? { ...shown, written: `${refuted}\n\n${shown.written}`, spoken: `${refuted} ${shown.spoken}` } : shown;
    if (moved) annotate(`GetProductGroupPerformance view=drift beside the trend, ${moved.groups.length} groups`);
    // out loud the trend is said and the groups that moved go on screen
    const laid = moved && moved.groups.length > 0 ? answers.withParts(said, [answers.groupPerformance(moved)], Boolean(voice)) : null;
    const answer = laid?.answer ?? said;
    if (laid?.onScreen) out.shownApart = laid.onScreen;
    // checked before the rep's own number is quoted back, since that figure is theirs to have said and not one a tool served
    const v = validator.validateMetrics(shown, group);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    state.activeCustomer = customer;
    state.activePeriod = turn.period;
    state.activeRegion = turn.region;
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(t, 'answered', answer, null, [], group.asOf, 'GetCustomerTrend', customer.custId);
  }
  return null;
}

export async function periodSales(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { deps, scope, state, timed, mark, annotate, out, turn, intent, askedText, othersInMonth } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  if (intent === 'period_sales' || intent === 'monthly') {
    if (othersInMonth) {
      const feed = await monthlyFeed(deps, customer, scope, annotate);
      const shown = new Set(state.monthFlagsShown ?? []);
      const others = feed.filter((w) => w.channelId === MONTHLY_GROUP_DROP && !shown.has(w.text));
      annotate(`the month's other flagged groups: ${others.length} beyond the ${shown.size} already shown`);
      const answer = answers.otherMonthFlags(customer.name, others);
      state.activeCustomer = customer;
      state.lastIntent = intent;
      state.monthFlagsShown = [...shown, ...others.map((w) => w.text)];
      state.pendingClarification = null;
      state.clarifyStreak = 0;
      stateStore.save(state);
      return finishTurn(t, 'answered', answer, null, [], null, 'GetWhispersByCategory', customer.custId);
    }
    state.monthFlagsShown = null;
    // a question resumed once the account is named carries its period in the question, and the reply is only the name
    const said = askedText;
    state.periodAsked = said;
    const rawWindow = intent === 'monthly' ? 'last_month' : turn.classification.periodWindow;
    const window = windowFromText(said) ?? (rawWindow && isPeriodWindow(rawWindow) ? rawWindow : 'last_month');
    const twoYears = asksTwoYears(said);
    if (asksForTheYear(said) || twoYears) {
      const annual = await timed('tool', 'ok', () =>
        tools.runRevenue({ customer, scope, focus: 'headline', twoYears, wantsDates: asksForDates(said) }),
      );
      annotate(
        twoYears
          ? 'asked about two years, which is both of their annual columns added up rather than the most recent one'
          : 'asked about a year, which their windows do not reach, so the annual rollup answered it',
      );
      const answer = answers.revenue(annual);
      state.activeCustomer = customer;
      state.lastIntent = 'revenue_facts';
      out.answeredAs = 'revenue_facts';
      state.pendingDetail = answer.framing ?? null;
      state.pendingClarification = null;
      state.clarifyStreak = 0;
      stateStore.save(state);
      return finishTurn(t, 'answered', answer, null, [], annual.asOf, 'GetRevenueSummary', customer.custId);
    }
    const byGroup = turn.classification.byGroup === true;
    // the monthly series is calendar months off the ledger, so a month the rep named picks its own bucket, whatever the most recent one is
    const [coverage, asOfNow] = await Promise.all([tools.coverageDate(), tools.asOf()]);
    // the one reading both paths use, so the spoken path cannot answer a question about one month with another
    const read = readPeriod(said, coverage, asOfNow);
    const yearDays = yearAsDays(said, coverage);
    const named = daysAsked(datesNamed(said), coverage) ?? (yearDays && (read.refusal || !read.span) ? yearDays : null);
    if (named?.kind === 'backwards') {
      const q = `That range runs backwards, ${named.said}, so I haven't put another period in its place. Did you mean ${named.turned}?`;
      annotate(`a range written backwards, ${named.said}, said rather than answered with another period`);
      state.activeCustomer = customer;
      state.pendingClarification = null;
      stateStore.save(state);
      return finishTurn(
        t,
        'clarify',
        null,
        q,
        [`What were ${possessive(customer.name)} sales from ${named.turned}?`],
        asOfNow,
        'GetPeriodSales',
        customer.custId,
      );
    }
    // one day is read off their ledger, since it is dated to the day and runs further back than the monthly series
    if (named?.kind === 'days' && (read.finerThanAMonth || read.refusal || named === yearDays)) {
      const days = await timed('tool', 'ok', () =>
        tools.runAccountDays({ customer, scope, from: named.from, to: named.to, said: named.said }),
      );
      if (days) {
        annotate(`read ${named.said} off the dated ledger for ${customer.name}`);
        state.activeCustomer = customer;
        state.lastIntent = intent;
        state.pendingClarification = null;
        stateStore.save(state);
        const outside = (days.heldFrom !== null && named.from < days.heldFrom) || (days.heldTo !== null && named.to > days.heldTo);
        if (outside) {
          const held = days.heldFrom && days.heldTo ? ` Their ledger runs from ${longDay(days.heldFrom)} to ${longDay(days.heldTo)}.` : '';
          return finishTurn(
            t,
            'not_found',
            say(`I don't have ${named.said}.${held}`),
            null,
            [],
            days.asOf,
            'GetPeriodSales',
            customer.custId,
          );
        }
        const answer = answers.accountDays(customer.name, named.said, days.facts);
        const v = validator.validateFacts(answer, days.facts, days.asOf, customer.name);
        mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
        return finishTurn(t, 'answered', answer, null, [], days.asOf, 'GetPeriodSales', customer.custId);
      }
    }
    if (read.refusal) {
      annotate(`their figures cannot cover the period asked for, so it is said: ${read.refusal}`);
      state.activeCustomer = customer;
      state.pendingClarification = null;
      state.clarifyStreak = 0;
      stateStore.save(state);
      return finishTurn(t, 'not_found', say(read.refusal), null, [], asOfNow, 'GetPeriodSales', customer.custId);
    }
    const span = read.span;
    const spanKind = read.spanKind;
    if (span) annotate(`asked about ${span.count} month(s) starting ${span.from} buckets back from the last complete one, as ${spanKind}`);
    // the classifier drops the product name once a period is in the question, so the words are read for one as well
    const askedGroup = turn.classification.entities.productName ?? groupNamedIn(await tools.entityGroupNames(), said);
    const summary = await timed('tool', 'ok', () =>
      tools.runPeriod({
        customer,
        scope,
        window: span && span.count === 1 ? 'last_month' : window,
        byGroup,
        wantsMargin: asksAboutMargin(said),
        span,
        spanKind,
        groupQuery: askedGroup,
        // their smallest grain is a whole month, so a week, a day, or the month their data stops inside is answered with the month and the swap is said
        finerThanAMonth: read.finerThanAMonth,
        grainVariant: state.grainNotesSaid ?? 0,
        wantsDates: asksForDates(said),
      }),
    );
    if (read.finerThanAMonth) state.grainNotesSaid = (state.grainNotesSaid ?? 0) + 1;
    annotate(
      `GetPeriodSales window=${window}${byGroup ? ' byGroup' : ''}, ${summary.facts.length} facts, ` +
        `${summary.groups.length} groups, as of ${summary.asOf}`,
    );
    const built = answers.period(summary);
    const v = validator.validatePeriod(built, summary);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    const feed = isMonthWindow(window) && (span?.from ?? 0) === 0 ? await monthlyFeed(deps, customer, scope, annotate) : null;
    const withFeed = feed ? answers.monthly(built, feed, asksAboutTheMonth(askedText)) : built;
    // the figures are the monthly answer either way, but concerns asked for and none held would otherwise read as none looked for
    const noneHeld =
      feed?.length === 0 && scope.allowedCategories.includes('Monthly') && ASKS_FOR_MONTHLY_WHISPERS.test(askedText)
        ? `There are no monthly whispers for ${customer.name}, so here are their figures for the month.`
        : null;
    const answer = noneHeld ? withLeads(withFeed, [noneHeld]) : withFeed;
    state.monthFlagsShown = feed ? feed.slice(0, MONTHLY_FEED_N).map((w) => w.text) : null;
    state.activeCustomer = customer;
    state.activePeriod = turn.period;
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(
      t,
      summary.facts.length === 0 && summary.groups.length === 0 ? 'not_found' : 'answered',
      answer,
      null,
      [],
      summary.asOf,
      'GetPeriodSales',
      customer.custId,
    );
  }
  return null;
}
