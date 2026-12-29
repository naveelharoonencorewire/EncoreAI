import {
  amountBounds,
  leavesOutTheLargest,
  asksForMore,
  asksAboutQuotes,
  asksBookReturns,
  asksForDates,
  asksForTable,
  asksForTheBook,
  asksGrowingAtLowerMargin,
  asksOneOrder,
  asksSalesBetween,
  asksSalesDownOrdersUp,
  asksBookMonth,
  asksTopAccounts,
  asksSmallestAccounts,
  asksWhoStopped,
  asksWhoToCallFirst,
  bookWindowFromText,
  buyingButNot,
  byYear,
  countFromText,
  customerTypeIn,
  datesNamed,
  daysAsked,
  isPortfolioView,
  ladderWindowsAsked,
  longDay,
  namesTheBook,
  VIEW_FEED,
  ORDER_COUNT_VIEWS,
  picksAmongAccounts,
  planGoalAim,
  portfolioRowsAreAccounts,
  RANGE_VIEWS,
  rangeForWindow,
  withoutTop,
} from '@nudge/shared';
import type { CustomerRef, GeneratedAnswer, PermissionScope, PortfolioResult, PortfolioView } from '@nudge/shared';
import { rowExtras } from '../answer/portfolio-extras';
import { heldWithItems } from '../answer/answer-layout';
import { portfolioNotice } from '../answer/list-notices';
import { biggestOpportunity } from '../answer/portfolio-answer';
import { finishTurn } from './turn-context';
import type { PipelineDeps, RoutedTurn, TurnContext } from './turn-context';
import type { PipelineResult } from './pipeline-result';
import { say } from './answer-shapes';
import { ASKS_FOR_ITEMS, asksForOneAccount, asksForTheBiggest } from './words';
import { fromTheTrade, isWork } from './trade-turn';
import { productLineFor } from './account-lists';

// the views a customer type said in the question narrows, as in "my largest industrial customers"
const TYPED_VIEWS: readonly PortfolioView[] = ['growth', 'type_mix', 'largest', 'largest_gp', 'smallest'];

const BOOK_TREND_NOT_IN_FEED = "Sales figures aren't in your feed, so I can't say how your book is moving.";

export async function nextBookPage(ctx: TurnContext): Promise<PipelineResult | null> {
  const { scope, text, spans, voice, state, timed, mark } = ctx;
  const { tools, answers, validator, stateStore } = ctx.deps;
  // out loud the next page arrives as the ranking asked again from a later row, with words that need not say more
  const readOn = voice?.hint?.intent === 'portfolio' && (voice.startAt ?? 0) > 1;
  const held = state.pendingBook;
  // a spoken turn leaves its ranking held, and a bare "more" after another answer means that answer
  const justGiven = held?.turn === undefined || held.turn >= (state.turnNo ?? 0) - 1;
  if (!state.pendingMore && held && ((asksForMore(text) && justGiven) || readOn)) {
    const page = held;
    const view = isPortfolioView(page.view) ? page.view : 'declines';
    const result = await timed('tool', 'ok', () =>
      tools.runPortfolio({
        scope,
        view,
        groupQuery: page.groupQuery,
        startAt: page.startAt,
        window: page.window ?? null,
        range: page.range ?? null,
        amounts: page.amounts ?? null,
        customerType: page.customerType ?? null,
        otherGroupQuery: page.otherGroupQuery ?? null,
      }),
    );
    mark('classify', 'ok', `read on from ${page.startAt}, ${result.entries.length} of ${result.accountsConsidered} accounts`);
    const built = answers.portfolio(result);
    const datesLine =
      result.covers && (result.window || result.span || ORDER_COUNT_VIEWS.includes(view)) ? `Dates covered: ${result.covers}.` : null;
    const answer = datesLine ? { ...built, written: `${built.written}\n\n${datesLine}`, spoken: `${built.spoken} ${datesLine}` } : built;
    const v = validator.validatePortfolio(answer, result);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    state.pendingBook = result.nextStartAt
      ? {
          view,
          groupQuery: page.groupQuery,
          startAt: result.nextStartAt,
          window: page.window ?? null,
          range: page.range,
          amounts: page.amounts,
          customerType: page.customerType ?? null,
          otherGroupQuery: page.otherGroupQuery ?? null,
          turn: state.turnNo,
        }
      : null;
    state.pendingMore = heldWithItems(answer);
    stateStore.save(state);
    return {
      outcome: result.entries.length === 0 ? 'not_found' : 'answered',
      answer,
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf: result.asOf,
      intent: 'portfolio',
      tool: 'GetPortfolio',
      resolvedCustId: null,
      resolvedCustomerName: null,
      spans,
      llmCalls: [],
      listNotice: portfolioNotice(result),
    };
  }
  return null;
}

function withRowExtras(
  deps: PipelineDeps,
  result: PortfolioResult,
  view: PortfolioView,
  text: string,
  scope: PermissionScope,
): Promise<PortfolioResult> {
  const accountOf = async (name: string): Promise<CustomerRef | null> => {
    const r = await deps.resolver.resolve(name, scope);
    return r.status === 'resolved' ? (r.customer ?? null) : null;
  };
  return rowExtras(result, view, text, accountOf, (c) => deps.tools.topGroupOf(c, scope));
}

export async function heldListTurn(t: RoutedTurn): Promise<PipelineResult | null> {
  const { state, annotate, onList } = t;
  const { answers, stateStore } = t.deps;
  const held = state.heldList ?? null;
  if (held && (onList?.kind === 'filter' || onList?.kind === 'drop_top')) {
    const n = held.shown.entries.length;
    let answer: GeneratedAnswer;
    if (onList.kind === 'filter') {
      const way = onList.direction;
      const kept = byYear(held.shown.entries, way);
      answer =
        kept === null
          ? say("That list doesn't carry last year's figures beside this year's, so I can't split it that way.")
          : answers.heldList(`of those ${n}, the ones ${way} on last year`, kept, false, `None of those ${n} is ${way} on last year.`);
      if (kept) state.heldList = { ...held, shown: { ...held.shown, entries: kept } };
      annotate(`kept the ${kept?.length ?? 0} of ${n} on the list shown that are ${way} on the year`);
    } else {
      const rest = withoutTop(held.original.entries);
      const top = held.original.entries[0]?.name ?? 'the first';
      answer = answers.heldList(
        `the rest of that list, without ${top}`,
        rest,
        true,
        'There is nothing left on that list without its first account.',
      );
      state.heldList = { ...held, shown: { ...held.original, entries: rest } };
      annotate(`the list first shown without ${top}, in the order it was ranked`);
    }
    state.listAge = 0;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(t, 'answered', answer, null, [], null, 'GetPortfolio', null);
  }
  return null;
}

export async function bookTrend(t: RoutedTurn): Promise<PipelineResult | null> {
  const { scope, state, timed, mark, annotate, out, intent, bookTrendAsked } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  if (intent === 'portfolio' && bookTrendAsked) {
    const read = await timed('tool', 'ok', () => tools.runBookTrend(scope));
    annotate(
      `book over the year from the ledger, ${read.trend.groups.length} groups and ${read.trend.items.length} items that moved it, as of ${read.asOf}`,
    );
    const { answer, facts } = answers.bookTrend(read.trend, asksBookMonth(t.askedText));
    const v = validator.validateFacts(answer, facts, read.asOf, null);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    out.alsoAsked = [];
    state.lastIntent = 'portfolio';
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    if (!read.allowed) return finishTurn(t, 'not_found', say(BOOK_TREND_NOT_IN_FEED), null, [], read.asOf, 'GetPortfolio', null);
    return finishTurn(t, 'answered', answer, null, [], read.asOf, 'GetPortfolio', null);
  }
  return null;
}

export async function wholeBook(t: RoutedTurn): Promise<PipelineResult | null> {
  const {
    deps,
    scope,
    text,
    voice,
    state,
    timed,
    mark,
    annotate,
    out,
    turn,
    intent,
    bookScoped,
    lackingGroup,
    byShare,
    bookGroup,
    planGoal,
    missingGroup,
  } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  if (intent === 'portfolio' && bookScoped) {
    const viewInWords =
      asksWhoToCallFirst(text) ||
      asksAboutQuotes(text) ||
      asksWhoStopped(text) ||
      asksBookReturns(text) ||
      asksGrowingAtLowerMargin(text) ||
      asksSalesDownOrdersUp(text) ||
      asksOneOrder(text) ||
      asksSalesBetween(text) ||
      asksTopAccounts(text) ||
      asksSmallestAccounts(text) ||
      picksAmongAccounts(text) ||
      asksForTheBook(text) ||
      bookGroup !== null ||
      Boolean(missingGroup) ||
      planGoal !== null ||
      buyingButNot(text) !== null ||
      t.onList?.kind === 'resort' ||
      t.onList?.kind === 'rewindow';
    const pageFrom = voice && (voice.startAt ?? 0) > 1 ? (voice.startAt ?? null) : null;
    if (!pageFrom && !viewInWords && !namesTheBook(text) && (await isWork(t)))
      return fromTheTrade(
        t,
        'read as the whole book by the classifier with nothing in the words naming it, and read as a work question, so answered as general knowledge',
      );
    const rawView = turn.classification.portfolioView;
    const view = rawView && isPortfolioView(rawView) ? rawView : 'declines';
    // an empty list here would read as none of them, when the figures are behind a feed this login does not carry
    const feed = VIEW_FEED[view];
    if (feed && !scope.allowedCategories.includes(feed)) {
      stateStore.save(state);
      return finishTurn(
        t,
        'unsupported',
        say(
          view === 'largest_gp'
            ? "Gross profit sits in the Pricing feed, which your login doesn't have, so I can't rank your accounts by it."
            : view === 'returns'
              ? "Returns sit in the Operations feed, which your login doesn't have, so I can't rank your accounts by them."
              : feed === 'Operations'
                ? "Order counts sit in the Operations feed, which your login doesn't have, so I can't rank your accounts by them."
                : "Margins sit in the Pricing feed, which your login doesn't have, so I can't rank your accounts by them.",
        ),
        null,
        [],
        null,
        'GetPortfolio',
        null,
      );
    }
    // the group a ranking is narrowed to rides in on the product entity
    const namedProduct = turn.classification.entities.productName;
    // a kind of product narrower than any group, as VFDs are, is ranked in the group their data files it under
    const filed =
      !pageFrom && namedProduct && (view === 'group_leaders' || view === 'group_items')
        ? await productLineFor(t.deps, text, namedProduct, annotate)
        : null;
    const groupQuery = filed?.group ?? namedProduct;
    const coverage = datesNamed(text).length > 0 ? await tools.coverageDate() : null;
    const named = coverage ? daysAsked(datesNamed(text), coverage) : null;
    if (named?.kind === 'backwards' && !pageFrom) {
      const q = `That range runs backwards, ${named.said}, so I haven't put another period in its place. Did you mean ${named.turned}?`;
      annotate(`a range written backwards across the book, ${named.said}, said rather than answered with another period`);
      stateStore.save(state);
      return finishTurn(t, 'clarify', say(q), q, [], null, 'GetPortfolio', null);
    }
    const typed = named?.kind === 'days' ? { from: named.from, to: named.to, said: named.said } : null;
    const span = !typed && !pageFrom && (view === 'stopped' || view === 'declines') ? bookWindowFromText(text) : null;
    const end = span ? await tools.coverageDate() : null;
    const written = typed ?? (span && end ? rangeForWindow(span, end) : null);
    const held = pageFrom ? (state.heldRange ?? null) : null;
    const range = RANGE_VIEWS.includes(view) ? (written ?? held?.range ?? null) : null;
    const amounts = view === 'sales_between' ? (amountBounds(text) ?? held?.amounts ?? null) : null;
    const swapped =
      written && !range && !pageFrom
        ? `You asked for ${written.said}. This list can't be cut to those days, so it covers its own period.`
        : null;
    // the ledger stops where their data does, so days past it are read up to then and that is said
    const pastEnd =
      range && coverage && range.to > coverage ? `Their data runs to ${longDay(coverage)}, so the list covers up to then.` : null;
    const window = view === 'largest' && !range ? (bookWindowFromText(text) ?? (pageFrom ? (state.heldWindow ?? null) : null)) : null;
    const typeAsked = TYPED_VIEWS.includes(view)
      ? customerTypeIn(text, await timed('resolve', 'ok', () => tools.customerTypes(scope)))
      : null;
    const ranked0 = await timed('tool', 'ok', () =>
      tools.runPortfolio({
        scope,
        view,
        groupQuery,
        otherGroupQuery: lackingGroup,
        window,
        range,
        amounts,
        startAt: pageFrom ?? ((view === 'largest' || view === 'largest_gp') && leavesOutTheLargest(text) ? 2 : null),
        topN: pageFrom ? null : countFromText(text),
        customerType: typeAsked,
      }),
    );
    if (!pageFrom) state.heldWindow = ranked0.window ? window : null;
    if (!pageFrom) state.heldRange = range || amounts ? { range, amounts } : null;
    // a group nobody in the book bought answers "who buys it" no better than a group they don't hold, so both are answered from the trade
    const boughtByNone = view === 'group_leaders' && (ranked0.group?.accounts ?? null) === 0 && !window && !range;
    if (
      (view === 'group_leaders' || view === 'group_items') &&
      groupQuery &&
      (!ranked0.group || boughtByNone) &&
      ranked0.entries.length === 0 &&
      !/\b(my|our|mine|accounts?|customers?|clients?)\b/i.test(text)
    ) {
      const said = await timed('answer_gen', 'ok', () => answers.industry(text));
      const note = boughtByNone
        ? `None of your accounts bought ${ranked0.group?.name ?? groupQuery} last year, so this is who buys it in general.`
        : `${groupQuery} isn't a product group in your data, so this is who buys it in general rather than which of your accounts do.`;
      annotate(
        boughtByNone
          ? `none of their accounts bought "${ranked0.group?.name ?? groupQuery}", so answered from the trade`
          : `"${groupQuery}" matched no group they hold, so answered from the trade`,
      );
      state.clarifyStreak = 0;
      stateStore.save(state);
      return finishTurn(
        t,
        'answered',
        { ...said, spoken: `${note} ${said.spoken}`, written: `${note}\n\n${said.written}` },
        null,
        [],
        null,
        null,
        null,
      );
    }
    const result = await withRowExtras(deps, ranked0, view, text, scope);
    if (result !== ranked0)
      out.alsoAsked = out.alsoAsked.filter(
        (a) => !['group_performance', 'product_groups', 'trend_facts', 'customer_briefing'].includes(a.intent),
      );
    if (result.customerType) out.alsoAsked = out.alsoAsked.filter((a) => !['revenue_facts', 'trend_facts', 'trending'].includes(a.intent));
    state.pendingBook = result.nextStartAt
      ? {
          view,
          groupQuery: groupQuery ?? null,
          startAt: result.nextStartAt,
          window: result.window ? window : null,
          range,
          amounts,
          customerType: result.customerType ?? typeAsked,
          otherGroupQuery: lackingGroup ?? null,
          turn: state.turnNo,
        }
      : null;
    if (view === 'group_opportunity' && result.matched !== null) state.bookGroup = groupQuery ?? null;
    if (result.startAt === 1 && result.entries.length > 0 && (portfolioRowsAreAccounts(view) || view === 'week_plan')) {
      const shown = { view, group: result.group?.name ?? null, entries: result.entries };
      state.heldList = { original: shown, shown };
      state.listAge = 0;
    }
    annotate(
      `GetPortfolio view=${view}${result.group ? ` group=${result.group.name}` : ''}, ${result.entries.length} of ${result.accountsConsidered} accounts, as of ${result.asOf}`,
    );
    const ranked = answers.portfolio(result, asksForTable(text));
    out.listNotice = portfolioNotice(result);
    const shareLine =
      byShare && result.entries.length > 0
        ? `That ranks them by what they spend in ${result.group?.name ?? groupQuery}, not by the share of their spend it makes up, which I don't rank.`
        : null;
    const datesLine =
      result.covers && (asksForDates(text) || ORDER_COUNT_VIEWS.includes(view) || result.window || result.span)
        ? `Dates covered: ${result.covers}.`
        : null;
    const added = [shareLine, pastEnd, datesLine].filter(Boolean).join(' ');
    const withAdded = added ? { ...ranked, written: `${ranked.written}\n\n${added}`, spoken: `${ranked.spoken} ${added}` } : ranked;
    const many =
      view === 'one_order' && (result.matched ?? 0) > 1 && asksForOneAccount(text)
        ? `${(result.matched ?? 0).toLocaleString('en-US')} accounts placed exactly one order ${result.span ? `from ${result.span}` : 'in the last 24 months'}, so there isn't a single one. These are the largest.`
        : null;
    const none =
      missingGroup && !pageFrom
        ? `There are no ${missingGroup} whispers across your accounts, since that isn't one of the product groups in your data. These are your largest whispers of every kind.`
        : null;
    const goalTaken =
      t.planGoalTaken && view === 'week_plan' && !pageFrom
        ? `I'd ${planGoalAim(result.planGoal)}, so that's the goal this plan takes.`
        : null;
    const filedLine =
      filed && result.group
        ? `Your data files ${filed.product} under ${result.group.name}, so ${view === 'group_items' ? 'these are the items your accounts buy most in' : 'these are your accounts buying'} ${result.group.name}.`
        : null;
    const lead = [goalTaken, filedLine, none, swapped, many].filter(Boolean).join(' ');
    const counted = lead ? { ...withAdded, written: `${lead}\n\n${withAdded.written}`, spoken: `${lead} ${withAdded.spoken}` } : withAdded;
    // the one asked for leads the list on screen, and out loud it is all that is said
    const one = asksForTheBiggest(text) ? biggestOpportunity(result) : null;
    if (one) annotate(`asked for the biggest one, so ${result.entries[0]?.name ?? ''} leads with why`);
    const oneFirst = one
      ? {
          ...counted,
          written: `${one.written}\n\n${counted.written}`,
          spoken: one.spoken,
          factualClaims: [...counted.factualClaims, one.written],
        }
      : counted;
    const legend =
      view === 'opportunity' && result.startAt === 1 && result.entries.length > 0
        ? `Openings are the opportunities Data Whispers has found on an account, and the opportunity behind it adds them up to rank accounts against each other, not as money to expect. A good first step: ask me to brief you on ${result.entries[0].name}.`
        : null;
    const legended = legend ? { ...oneFirst, written: `${oneFirst.written}\n\n${legend}` } : oneFirst;
    out.alsoAsked = out.alsoAsked.filter((a) => a.intent !== 'portfolio');
    const itemsToo = view === 'group_leaders' && result.group && !pageFrom && ASKS_FOR_ITEMS.test(text);
    const items = itemsToo
      ? await timed('tool', 'ok', () => tools.runPortfolio({ scope, view: 'group_items', groupQuery: result.group?.name ?? groupQuery }))
      : null;
    if (items)
      annotate(`GetPortfolio view=group_items group=${items.group?.name ?? groupQuery}, ${items.entries.length} items, beside the leaders`);
    const bestWindows = view === 'top_items' && !pageFrom ? ladderWindowsAsked(text) : [];
    const codes = result.entries.map((e) => e.name).filter((n) => /^[A-Za-z0-9-]+$/.test(n));
    const sold =
      bestWindows.length > 0 && codes.length > 0
        ? await timed('tool', 'ok', () =>
            tools.runPeriodLadder({ scope, customer: null, windows: bestWindows, measures: ['units'], itemCodes: codes }),
          )
        : null;
    if (sold) annotate(`GetPeriodSales by period for ${codes.length} items across the book, ${sold.facts.length} figures`);
    const itemsPart = items && items.entries.length > 0 ? answers.portfolio(items) : null;
    const soldPart = sold && sold.facts.length > 0 ? answers.ladder(sold) : null;
    const extra = [itemsPart, soldPart].filter((a): a is GeneratedAnswer => a !== null);
    // out loud the ranking is said and the parts beside it go on screen
    const laid = extra.length > 0 ? answers.withParts(legended, extra, Boolean(voice)) : null;
    const answer = laid?.answer ?? legended;
    if (laid?.onScreen) out.shownApart = laid.onScreen;
    if (sold) out.alsoAsked = out.alsoAsked.filter((a) => !['period_sales', 'monthly', 'revenue_facts', 'trend_facts'].includes(a.intent));
    // each part is checked against the read that served it, since the items beside the leaders are in no row of the leaders' read
    const checks = [
      validator.validatePortfolio(legended, result),
      ...(itemsPart && items ? [validator.validatePortfolio(itemsPart, items)] : []),
      ...(soldPart && sold ? [validator.validateMetrics(soldPart, sold)] : []),
    ];
    const violations = checks.flatMap((c) => (c.ok ? [] : c.violations));
    mark('validate', violations.length === 0 ? 'ok' : 'fallback', violations.length === 0 ? undefined : violations.join('; '));
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(t, result.entries.length === 0 ? 'not_found' : 'answered', answer, null, [], result.asOf, 'GetPortfolio', null);
  }
  return null;
}
