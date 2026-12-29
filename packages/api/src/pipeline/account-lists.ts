import {
  acceptsFollowUp,
  asksShareOfAccountSales,
  asksForCallPrep,
  asksForMissingLines,
  asksToRankAndExplain,
  asksToSeparateKinds,
  asksWhyTheyStopped,
  BIGGEST_ISSUE,
  countFromText,
  isGroupView,
  isItemSort,
  isItemView,
  isMarginView,
  isPeriodWindow,
  isProductGroupFilter,
  jobFor,
  ladderWindowsAsked,
  makersNotInTheirData,
  makersQuestionFor,
  memoryLines,
  namedJobLead,
  NO_BASIS_FOR_RECOMMENDATION,
  productNotPlaced,
  PRODUCT_TYPE_BOUGHT_N,
  PRODUCT_TYPE_GAPS_N,
  TRADE_ASIDE_HEADING,
  viewForBothWays,
} from '@nudge/shared';
import type {
  ApplicationChoice,
  CustomerRef,
  GeneratedAnswer,
  GroupView,
  ItemTotalAsked,
  PendingClarification,
  PermissionScope,
  ProductLine,
} from '@nudge/shared';
import { ITEM_VIEW_TOPIC } from '../answer/framing';
import { leadPick } from '../answer/visit-brief-answer';
import type { Lead } from '../answer/visit-brief-answer';
import { withWhatTheySell } from '../answer/group-answer';
import { groupsNotice, itemsNotice } from '../answer/list-notices';
import { namedItemsSaid } from '../answer/speakable';
import { groupNamedIn, groupsHolding } from '../data/portfolio-group';
import { finishTurn } from './turn-context';
import type { PipelineDeps, RoutedTurn } from './turn-context';
import type { PipelineResult } from './pipeline-result';
import { say, whoMakesThese, withCauseNotInData } from './answer-shapes';
import { askedWindow, ASKS_GROUP_DETAIL, ASKS_THE_MAKER, namesAnyPeriod } from './words';
import { itemTotalPeriods, namedDays, namesItemPeriod } from './named-days';
import { asksForLines, heldItemsFor } from './item-follow-up';
import { codesEndingIn, itemTokens } from '../tools/item-words';
import { recordServed } from './going-deeper';
import { ALL_OFFERED, prefixPicked } from '../tools/history-tools';

const GROUP_LINES_FOR_QUESTION = 3;
const HOW_MUCH_OF =
  /\bhow much\s+(?:of\s+)?(.+?)[\s,]+(?:did|do|does|has|have|had)\s+(?:they|we|you|i)\s+(?:buy|bought|get|got|purchase[sd]?|order(?:ed)?|sell|sold)\b/i;

// the model sometimes starts with the very sentence code puts first, so a copy of it is taken off before it goes on
function openedWith(answer: GeneratedAnswer, first: string): GeneratedAnswer {
  const rest = (s: string): string => (s.trimStart().startsWith(first) ? s.trimStart().slice(first.length).trimStart() : s);
  return { ...answer, spoken: `${first} ${rest(answer.spoken)}`, written: `${first}\n\n${rest(answer.written)}` };
}

// the three reads the visit brief picks its lead from, each left out where it fails, as the brief leaves it
async function briefsLead(tools: PipelineDeps['tools'], customer: CustomerRef, scope: PermissionScope): Promise<Lead | null> {
  const [grew, fell, gaps] = await Promise.all([
    tools.runGroupPerformance({ customer, scope, view: 'growth' }).catch(() => null),
    tools.runGroupPerformance({ customer, scope, view: 'decline' }).catch(() => null),
    tools.runProductGroups({ customer, scope, filter: 'gap' }).catch(() => null),
  ]);
  return leadPick({ grew, fell, gaps });
}

const PROBLEM_FIRST = new Set<GroupView>(['decline', 'margin_change', 'margin_low']);

export async function productLineFor(
  deps: PipelineDeps,
  text: string,
  named: string | null,
  annotate: (detail: string) => void,
): Promise<ProductLine | null> {
  try {
    const offered = await deps.tools.entityGroupNames();
    const plain = (s: string): string => s.toLowerCase().replace(/s$/, '');
    if (named && offered.some((g) => plain(g).includes(plain(named)) || plain(named).includes(plain(g)))) return null;
    const line = await deps.answers.productLine(text, offered);
    if (line) annotate(`asked about ${line.product}, which their data files under ${line.group}`);
    return line;
  } catch {
    return null;
  }
}

async function lineForPlace(
  deps: PipelineDeps,
  text: string,
  annotate: (detail: string) => void,
  customer: CustomerRef,
  scope: PermissionScope,
): Promise<ApplicationChoice | null> {
  try {
    const gaps = asksForMissingLines(text) ? await deps.tools.gapGroupNames(customer, scope) : [];
    const offered = gaps.length > 0 ? gaps : await deps.tools.entityGroupNames();
    const choice = await deps.answers.lineFor(text, offered);
    if (choice.groups.length === 0) return null;
    annotate(
      `asked about ${choice.application ?? 'an environment'}, so ${choice.groups[0]} was chosen from the ${offered.length} ${gaps.length > 0 ? 'groups they buy nothing in' : 'groups sold'}`,
    );
    return choice;
  } catch (e) {
    annotate(`could not choose a line for the environment, recommending from spend instead: ${(e as Error)?.message ?? String(e)}`);
    return null;
  }
}

export async function missingLinesExplained(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { scope, askedText: text, state, timed, mark, annotate, out, turn, intent } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  const explainLines = (intent === 'recommendation' || intent === 'product_groups') && !turn.classification.entities.productName;
  if (explainLines && asksForMissingLines(text) && (asksToSeparateKinds(text) || asksToRankAndExplain(text))) {
    const list = await timed('tool', 'ok', () => tools.runProductGroups({ customer, scope, filter: 'all' }));
    const gaps = list.groups
      .filter((g) => !g.buying)
      .slice(0, PRODUCT_TYPE_GAPS_N)
      .map((g) => g.name);
    const bought = list.groups
      .filter((g) => g.buying)
      .slice(0, PRODUCT_TYPE_BOUGHT_N)
      .map((g) => g.name);
    const picks =
      gaps.length > 0
        ? await timed('answer_gen', 'ok', () =>
            answers.missingLinePicks({
              customer: customer.name,
              customerType: customer.customerType ?? null,
              question: text,
              bought,
              gaps,
            }),
          )
        : [];
    const explained = answers.missingLines(list, picks);
    const v = explained ? validator.validateProductGroups(explained, list) : null;
    if (explained && v?.ok) {
      annotate(
        `explained ${picks.length} of the ${gaps.length} lines they buy nothing in, with account data, general knowledge and inference apart`,
      );
      mark('validate', 'ok');
      state.activeCustomer = customer;
      state.lastIntent = intent;
      state.pendingClarification = null;
      state.pendingDetail = null;
      state.clarifyStreak = 0;
      stateStore.save(state);
      out.tradeCovered = true;
      return finishTurn(t, 'answered', explained, null, [], list.asOf, 'GetCustomerProductGroups', customer.custId);
    }
    annotate(`missing lines not explained${v ? `: ${v.violations.join('; ')}` : ', no line survived'}, answering as before`);
  }
  return null;
}

async function makersFromTheTrade(
  t: RoutedTurn,
  answer: GeneratedAnswer,
  line: string,
  subject: string,
  customer: CustomerRef,
): Promise<GeneratedAnswer> {
  const { timed, mark, annotate, out } = t;
  const said = makersNotInTheirData(line);
  try {
    const trade = await timed('answer_gen', 'ok', () => t.deps.answers.industry(makersQuestionFor(subject, customer.customerType ?? null)));
    const withSaid = { ...answer, spoken: `${answer.spoken} ${said}` };
    const joined = t.deps.answers.withTrade(withSaid, trade, `${said}\n\n${TRADE_ASIDE_HEADING}`);
    if (joined === withSaid) return answer;
    annotate(`asked for makers of ${subject}, which their data names none for, so makers from the trade follow in their own section`);
    out.tradeCovered = true;
    return joined;
  } catch (e) {
    // the recommendation is already built and validated, so a failed trade half must never cost the rep it
    mark('answer_gen', 'error', `makers from the trade failed, answering without them: ${(e as Error)?.message ?? String(e)}`);
    return answer;
  }
}

export async function recommendation(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { deps, scope, askedText: text, state, timed, mark, annotate, turn, intent } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  if (intent === 'recommendation') {
    const named = turn.classification.entities.productName ?? null;
    const productLine = await productLineFor(deps, text, named, annotate);
    const forProduct = t.qualified === 'account' ? t.qualifierProduct : null;
    // a product resumed for the account is no environment, so no line is picked for a place
    const forPlace = named || productLine || forProduct ? null : await lineForPlace(deps, text, annotate, customer, scope);
    const groupQuery = productLine?.group ?? named ?? forPlace?.groups[0] ?? null;
    const application = forPlace?.application ?? null;
    // the job as held from earlier turns, since reading it again would cost every recommendation a model call
    const job = jobFor(state, customer.custId);
    const opening = namedJobLead(job);
    // with no install named and no product resumed, the brief's own pick leads, so one account gets one lead across the conversation (D-284)
    const fromFigures = !opening && !forProduct;
    const [bundle, picked] = await timed('tool', 'ok', () =>
      Promise.all([
        tools.runRecommendation({ customer, scope, groupQuery, application, productAsked: productLine?.product ?? null }),
        fromFigures ? briefsLead(tools, customer, scope) : Promise.resolve(null),
      ]),
    );
    // a product or line the rep named leads once it lands on a line of theirs, and one that lands nowhere leaves the brief's pick
    const lead = (named || productLine) && bundle.line ? null : picked;
    // judged by where the recommendation landed, since the model can name the product as a group none of theirs matches
    if (forProduct && !bundle.line) {
      annotate(`${forProduct} matches none of their groups, so no figures of theirs were given and the trade answers how it sells`);
      state.activeCustomer = customer;
      state.lastIntent = intent;
      state.pendingClarification = null;
      state.clarifyStreak = 0;
      stateStore.save(state);
      return finishTurn(t, 'answered', say(productNotPlaced(forProduct, customer.name)), null, [], bundle.asOf, null, customer.custId);
    }
    annotate(
      `recommendation on ${bundle.strengths.length} groups, ${bundle.gaps.length} gaps, ${bundle.makersTheyBuy.length} makers bought${bundle.line ? `, pool for ${bundle.line} from the ${bundle.pool?.source}` : ''}`,
    );
    let answer: GeneratedAnswer;
    if (bundle.facts.length === 0) {
      answer = say(NO_BASIS_FOR_RECOMMENDATION);
      mark('answer_gen', 'ok', 'nothing served, so nothing to recommend from');
    } else {
      // the lead's reason is the brief's line from a tool's figures, which the bundle may not hold, so it is served beside them
      const served = lead ? { ...bundle, facts: [...bundle.facts, { value: null, display: lead.why }] } : bundle;
      answer = await timed('answer_gen', 'ok', () =>
        answers.recommendation(served, text, memoryLines(state, true), opening ? job?.installs : null, lead),
      );
      const v = validator.validateRecommendation(answer, served);
      if (!v.ok) {
        answer = answers.recommendationTemplate(bundle);
        mark('validate', 'fallback', v.violations.join('; '));
      } else {
        mark('validate', 'ok');
      }
      if (bundle.line && (bundle.pool?.makers.length ?? 0) === 0 && ASKS_THE_MAKER.test(text)) {
        answer = await makersFromTheTrade(t, answer, bundle.line, bundle.narrowerThanLine ?? bundle.line, customer);
      }
      // added after the check, since the maker the rep proposed is their word and no maker of the served pool
      if (opening) {
        answer = openedWith(answer, `Lead with ${opening}.`);
        annotate(`opened with ${opening}`);
      } else if (lead) {
        answer = openedWith(answer, lead.opening);
        annotate(`opened with the brief's pick, ${lead.name}`);
      }
    }
    state.activeCustomer = customer;
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.pendingDetail = answer.framing ?? null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(t, bundle.facts.length === 0 ? 'not_found' : 'answered', answer, null, [], bundle.asOf, null, customer.custId);
  }
  return null;
}

export async function itemFacts(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { scope, state, timed, mark, annotate, out, turn, intent, askedText } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  if (intent === 'item_facts') {
    const rawSort = turn.classification.itemSort;
    const sort = rawSort && isItemSort(rawSort) ? rawSort : 'sales';
    const rawView = turn.classification.itemView;
    const view = rawView && isItemView(rawView) ? rawView : 'top';
    // a calendar period named is read off the dated ledger, and beats the window the model picked for it
    const between = view === 'top' ? await namedDays(t, askedText) : null;
    const rawWindow = turn.classification.periodWindow;
    const window = !between && rawWindow && isPeriodWindow(rawWindow) ? rawWindow : null;
    // only the plain top list and what they stopped buying read a group, so a window or another view is never narrowed in silence
    const offered =
      (view === 'top' || view === 'lapsed') && !window && !between ? await tools.entityGroupNames().catch(() => [] as string[]) : [];
    const said = groupNamedIn(offered, askedText);
    const group = said ? { said, names: groupsHolding(offered, said) } : null;
    const fetched = await timed('tool', 'ok', () => tools.runItems({ customer, scope, sort, view, window, group, between }));
    // "the top three" is how many the rep asked to see, so the list stops there and is not a cut list
    const count = countFromText(askedText);
    const list = count && count < fetched.items.length ? { ...fetched, items: fetched.items.slice(0, count), partial: false } : fetched;
    annotate(
      `GetCustomerItems sort=${sort} view=${view}${count ? ` count=${count}` : ''}${window ? ` window=${window}` : ''}${between ? ` between ${between.from} and ${between.to}` : ''}${group ? ` groups holding ${group.said}: ${group.names.length}` : ''}, ` +
        `${list.items.length} items from ${list.source}, as of ${list.asOf}`,
    );
    if (group && list.items.length === 0) {
      // the list was narrowed to a group they never bought, which is not the same as having no item figures at all
      const none =
        view === 'lapsed'
          ? `None of the items ${customer.name} has stopped buying are filed under ${group.said}.`
          : `None of the items ${customer.name} bought over the last year are filed under ${group.said}.`;
      annotate(`nothing of theirs under ${group.names.join(', ')}`);
      state.activeCustomer = customer;
      state.lastIntent = intent;
      state.pendingClarification = null;
      state.clarifyStreak = 0;
      stateStore.save(state);
      return finishTurn(t, 'answered', say(none), null, [], list.asOf, 'GetCustomerItems', customer.custId);
    }
    const listed = answers.items(list, ITEM_VIEW_TOPIC[view]);
    const reasoned = view === 'lapsed' && asksWhyTheyStopped(askedText) ? withCauseNotInData(listed) : listed;
    const v = validator.validateItemList(reasoned, list);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    const maker = ASKS_THE_MAKER.test(askedText) && list.items.length > 0 ? whoMakesThese(list.items.map((i) => i.code)) : null;
    if (maker) annotate(`asked who makes them, answered from the item codes: ${maker}`);
    const first = maker ? { ...reasoned, written: `${reasoned.written}\n\n${maker}`, spoken: `${reasoned.spoken} ${maker}` } : reasoned;
    const other = out.alsoAsked.find((a) => a.intent === 'item_facts' && a.itemView && isItemView(a.itemView) && a.itemView !== view);
    const otherView = other?.itemView;
    let answer = first;
    if (other && otherView) {
      const second = await timed('tool', 'ok', () => tools.runItems({ customer, scope, sort, view: otherView, window }));
      annotate(`GetCustomerItems view=${otherView} as well, ${second.items.length} items`);
      const shown = answers.items(second, ITEM_VIEW_TOPIC[otherView]);
      const v2 = validator.validateItemList(shown, second);
      mark('validate', v2.ok ? 'ok' : 'fallback', v2.ok ? undefined : v2.violations.join('; '));
      answer = {
        ...first,
        written: `${first.written}\n\n${shown.written}`,
        spoken: `${first.spoken} ${shown.spoken}`,
        factualClaims: [...first.factualClaims, ...shown.factualClaims],
        spokenItems: [...(first.spokenItems ?? []), ...(shown.spokenItems ?? [])],
      };
      out.alsoAsked = out.alsoAsked.filter((a) => a !== other);
      // the second list is answered here and not as a part of its own, so more would give it again unless it is counted as given
      recordServed(t, customer, { intent: 'item_facts', itemView: otherView, periodWindow: window ?? undefined });
    }
    out.listNotice = itemsNotice(list);
    state.activeCustomer = customer;
    state.activePeriod = turn.period;
    state.activeRegion = turn.region;
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(t, 'answered', answer, null, [], list.asOf, 'GetCustomerItems', customer.custId);
  }
  return null;
}

// the product offered that a reply picks, by its own words, or by a yes when only one was offered
export function productPickedIn(resuming: PendingClarification | null, text: string): string | null {
  if (resuming?.expecting !== 'product') return null;
  const offered = resuming.candidates ?? [];
  const reply = text.trim().toLowerCase();
  return offered.find((c) => c.toLowerCase() === reply) ?? (offered.length === 1 && acceptsFollowUp(text) ? offered[0] : null);
}

// the period an item total covers, said as its own days or as the last 12 months to its as-of date
export function totalPeriod(held: { period: string | null; asOf: string }): string {
  return held.period ? `over ${held.period}, from their data as of ${held.asOf}` : `in the last 12 months, to ${held.asOf}`;
}

export async function orderHistory(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { scope, askedText: text, voice, state, timed, mark, annotate, turn, intent, resuming } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  if (intent === 'order_history') {
    const shownTotal = t.periodOfTotal;
    if (shownTotal) {
      const when = totalPeriod(shownTotal);
      state.lastIntent = intent;
      state.pendingClarification = null;
      state.clarifyStreak = 0;
      stateStore.save(state);
      return finishTurn(
        t,
        'answered',
        say(`That's ${shownTotal.covers} sales for ${customer.name} ${when}.`),
        null,
        [],
        shownTotal.asOf,
        null,
        customer.custId,
      );
    }
    // an option tapped or typed back is taken as offered, since the classifier can read "item codes starting X" as the bare word that was ambiguous
    const picked = productPickedIn(resuming, t.text);
    const pickedPrefix = picked ? prefixPicked(picked) : null;
    const pickedAll = picked === ALL_OFFERED ? (resuming?.candidates ?? []).filter((c) => c !== ALL_OFFERED && !prefixPicked(c)) : null;
    if (picked) annotate(`picked "${picked}" from the items offered`);
    // the same items asked again over another period straight after their total ("what about the last 90 days?"), read before this turn
    const again = t.itemOfTotal;
    // a follow-up to this account's item total keeps its item when it names none, a period named is read off the dated ledger, and "both" adds the other
    const held = heldItemsFor(state)?.custId === customer.custId ? heldItemsFor(state) : null;
    const namesNothing = !again && !picked && !turn.itemCode && !turn.itemQuery && !turn.invoiceNumber && !turn.latestInvoice;
    const heldAsk = namesNothing && held?.ask ? held.ask : null;
    if (heldAsk) annotate(`"${text}" names no item, so the item total just answered, ${heldAsk}, was kept`);
    // an item named after this account's item total ("what about EMT") asks the same of it, unless the words heard or resumed ask for its orders
    const lines = [t.text, voice?.heard, picked ? resuming?.originalText : null].some((w) => !!w && asksForLines(w));
    const sameAsk = !!held && !namesNothing && !turn.invoiceNumber && !turn.latestInvoice && !lines;
    if (sameAsk && turn.classification.entities.itemTotal !== true) annotate(`"${t.text}" asks the item total just asked of another item`);
    if (lines && (heldAsk || turn.classification.entities.itemTotal === true))
      annotate(`"${t.text}" asks for the item's orders or dates, not its total`);
    const itemTotal = !!again || (!lines && (turn.classification.entities.itemTotal === true || heldAsk !== null || sameAsk));
    const periods = itemTotal ? await itemTotalPeriods(t, text, held?.between ?? null) : [null];
    const between = periods[0] ?? null;
    if (between) annotate(`item total over ${between.from} to ${between.to}, read off the dated ledger`);
    // a spoken follow-up naming no period is given the words that named this one, or the default year when none did, as for period sales
    if (itemTotal && periods.length === 1) state.periodAsked = between || namesAnyPeriod(text) || namesItemPeriod(text) ? text : null;
    // a type that matched nothing said again without its size keeps the size, and a misheard type shares its first two letters where "EMT" doesn't
    const missed = itemTotal && held && !held.ask ? itemTokens(held.phrase) : [];
    const heldSize = missed.find((x) => /^\d+$/.test(x));
    // the classifier can hand on part of the item words, so the words after "how much" win when they hold all of its reading and more
    const named = turn.itemCode ?? turn.itemQuery;
    const reading = named ? itemTokens(named) : [];
    const holdsMore = (words: string | null | undefined): words is string =>
      !!words && itemTokens(words).length > reading.length && reading.every((x) => itemTokens(words).includes(x));
    const saidWords = itemTotal && !picked && named ? HOW_MUCH_OF.exec(t.text)?.[1]?.trim() : undefined;
    const fuller = [saidWords, itemTotal && !picked ? turn.itemQuery : null].find(holdsMore) ?? null;
    if (fuller) annotate(`the item words said, "${fuller}", hold more than the classifier's "${named}"`);
    const sayAgain = picked ? null : (fuller ?? named);
    const sameType =
      sayAgain !== null &&
      !/\d/.test(sayAgain) &&
      itemTokens(sayAgain).some(
        (x) => /^[a-z]{3,}$/.test(x) && missed.some((m) => /^[a-z]{3,}$/.test(m) && m.slice(0, 2) === x.slice(0, 2)),
      );
    const resized = heldSize && sameType ? `${sayAgain} ${heldSize}` : null;
    if (resized) annotate(`"${sayAgain}" names no size after "${held?.phrase}" matched nothing, so its size ${heldSize} was kept`);
    const asked: ItemTotalAsked = again ?? {
      itemCode: pickedPrefix ?? (picked || resized || fuller ? null : (turn.itemCode ?? heldAsk)),
      itemQuery: pickedPrefix || pickedAll ? null : (picked ?? resized ?? fuller ?? turn.itemQuery),
      categories: pickedAll,
    };
    const { itemCode, itemQuery } = asked;
    const historyOver = (days: typeof between) =>
      tools.runHistory({
        customer,
        scope,
        ...asked,
        invoiceNumber: again ? null : turn.invoiceNumber,
        latestInvoice: again ? false : turn.latestInvoice,
        itemTotal,
        between: days,
      });
    const runs = await timed('tool', 'ok', () => Promise.all(periods.map(historyOver)));
    // "show me those six orders" asks for the item just totalled, or the one of its codes a colour picks out ("the orders for the green one")
    if (lines && runs[0].status === 'not_found' && held?.ask && (itemCode === null || itemCode === heldAsk)) {
      const coloured = held.codes.length > 1 ? codesEndingIn(held.codes, itemTokens(itemQuery ?? t.text)) : [];
      const of = coloured.length === 1 ? coloured[0] : held.ask;
      annotate(`"${itemQuery ?? t.text}" matched no orders, so the orders are those of ${of}, of the item just totalled`);
      // as words, so a family ("THHN12") offers its codes to pick from where a code lists its orders
      runs[0] = await tools.runHistory({
        customer,
        scope,
        itemCode: null,
        itemQuery: of,
        invoiceNumber: null,
        latestInvoice: false,
        itemTotal: false,
      });
    }
    const res = runs[0];
    annotate(
      `GetInvoiceOrSkuHistory -> ${res.status}` +
        (res.status === 'ok' ? `, ${res.list.items.length} lines` : res.status === 'total' ? ` for ${res.total.covers}` : ''),
    );
    state.activeCustomer = customer;
    state.lastIntent = intent;

    if (itemTotal) {
      // kept for the follow-up: the codes answered stay the whole family when this answer picked one of them out
      const phrase = (itemCode ?? itemQuery ?? '').trim();
      const total = res.status === 'total' ? res.total : null;
      const codes = total ? (total.items.length > 0 ? total.items.flatMap((it) => (it.code ? [it.code] : [])) : [total.covers]) : [];
      const within = held && codes.length > 0 && codes.every((c) => held.codes.includes(c));
      if (total || res.status === 'not_found') {
        state.heldItems = {
          custId: customer.custId,
          phrase: within ? held.phrase : phrase,
          ask: total ? (total.items.length > 0 ? (prefixPicked(total.covers) ?? total.covers) : total.covers) : null,
          codes: within ? held.codes : codes,
          between,
        };
      }
    }

    // two periods asked together are two totals said one after the other, each checked against its own read
    if (runs.length > 1 && runs.every((r) => r.status === 'total' || r.status === 'not_found')) {
      const parts = runs.map((r) => {
        if (r.status !== 'total') return r.status === 'not_found' ? say(r.message) : say('');
        const part = answers.itemTotal(r.total);
        const v = validator.validateItemTotal(part, r.total);
        mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
        return part;
      });
      const answer = {
        ...parts[0],
        spoken: parts.map((p) => p.spoken).join(' '),
        written: parts.map((p) => p.written).join('\n\n'),
        factualClaims: parts.flatMap((p) => p.factualClaims),
      };
      const asOf = runs.find((r) => r.status === 'total');
      // the first period's total is the one "what about the last 90 days?" asks again, as after a single total
      if (asOf?.status === 'total') {
        const { covers, period } = asOf.total;
        state.lastItemTotal = { turn: state.turnNo ?? 0, custId: customer.custId, covers, period, asOf: asOf.total.asOf, asked };
      }
      state.pendingClarification = null;
      state.clarifyStreak = 0;
      stateStore.save(state);
      return finishTurn(
        t,
        'answered',
        answer,
        null,
        [],
        asOf?.status === 'total' ? asOf.total.asOf : null,
        'GetInvoiceOrSkuHistory',
        customer.custId,
      );
    }

    if (res.status === 'total') {
      const answer = answers.itemTotal(res.total);
      const v = validator.validateItemTotal(answer, res.total);
      mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
      const { covers, period, asOf } = res.total;
      state.lastItemTotal = { turn: state.turnNo ?? 0, custId: customer.custId, covers, period, asOf, asked };
      state.pendingClarification = null;
      state.clarifyStreak = 0;
      stateStore.save(state);
      return finishTurn(t, 'answered', answer, null, [], res.total.asOf, 'GetInvoiceOrSkuHistory', customer.custId);
    }

    if (res.status === 'need_input' || res.status === 'ambiguous') {
      const q = res.question;
      const opts = res.status === 'ambiguous' ? res.options : [];
      // a resumed turn already asks the held question, so a new product question or an ask for orders over it is held in the rep's words
      const heldWords = lines && !picked ? t.text : text;
      state.pendingClarification = { question: q, expecting: 'product', candidates: opts, originalText: heldWords };
      state.clarifyStreak += 1;
      stateStore.save(state);
      return finishTurn(t, 'clarify', null, q, opts, null, null, customer.custId);
    }
    if (res.status === 'not_found') {
      stateStore.save(state);
      const told = { ...say(res.message), spokenItems: namedItemsSaid(res.namedItems ?? []) };
      return finishTurn(t, 'not_found', told, null, [], null, null, customer.custId);
    }

    const listed = answers.items(res.list, 'item_history');
    // out loud the model can refuse to say when it was last bought, so it is a claim of its own
    const latest = /order history/.test(res.list.title) ? (res.list.items[0]?.label ?? '').split(' (invoice')[0] : '';
    const dated =
      latest && latest !== 'undated' ? { ...listed, factualClaims: [`Last bought: ${latest}`, ...listed.factualClaims] } : listed;
    const itemWindows = turn.itemCode ? ladderWindowsAsked(text) : [];
    const itemLadder =
      itemWindows.length > 0 && turn.itemCode
        ? await timed('tool', 'ok', () =>
            tools.runPeriodLadder({
              scope,
              customer,
              windows: itemWindows,
              measures: ['orders', 'units'],
              itemCodes: [turn.itemCode as string],
            }),
          )
        : null;
    if (itemLadder) annotate(`GetPeriodSales by period for item ${turn.itemCode}, ${itemLadder.facts.length} figures`);
    // out loud the item's history is said and its figures by period go on screen
    const laid = itemLadder && itemLadder.facts.length > 0 ? answers.withParts(dated, [answers.ladder(itemLadder)], Boolean(voice)) : null;
    const answer = laid?.answer ?? dated;
    if (laid?.onScreen) t.out.shownApart = laid.onScreen;
    const v = validator.validateItemList(answer, res.list);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(t, 'answered', answer, null, [], res.list.asOf, 'GetInvoiceOrSkuHistory', customer.custId);
  }
  return null;
}

export async function productGroups(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { scope, state, timed, mark, annotate, turn, intent } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  if (intent === 'product_groups') {
    const rawFilter = turn.classification.groupFilter;
    const filter = rawFilter && isProductGroupFilter(rawFilter) ? rawFilter : 'all';
    // the groups list is two years of spend beside the groups never bought, so a period named is answered as the groups with sales in it
    if (filter !== 'gap' && (await namedDays(t, t.askedText))) {
      mark('classify', 'ok', 'asked which groups they bought in a period named, answered as the groups with sales in those days');
      return groupPerformance(
        { ...t, intent: 'group_performance', turn: { ...turn, classification: { ...turn.classification, groupView: 'size' } } },
        customer,
      );
    }
    const list = await timed('tool', 'ok', () => tools.runProductGroups({ customer, scope, filter }));
    annotate(
      `GetCustomerProductGroups filter=${filter}, ${list.groups.length} of ${list.potentialCount} groups, ` +
        `${list.buyingCount} bought, as of ${list.asOf}`,
    );
    const answer = withWhatTheySell(answers.productGroups(list), list, t.askedText);
    const v = validator.validateProductGroups(answer, list);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    state.activeCustomer = customer;
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(
      t,
      list.groups.length === 0 ? 'not_found' : 'answered',
      answer,
      null,
      [],
      list.asOf,
      'GetCustomerProductGroups',
      customer.custId,
    );
  }
  return null;
}

export async function groupPerformance(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { scope, askedText: text, state, timed, mark, annotate, out, turn, intent, bookScoped } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  if (intent === 'group_performance' || (intent === 'portfolio' && !bookScoped && turn.classification.portfolioView !== 'opportunity')) {
    const rawView = intent === 'portfolio' ? 'decline' : turn.classification.groupView;
    const view = viewForBothWays(rawView && isGroupView(rawView) ? rawView : 'size', text);
    // a calendar period named is read off the dated ledger against the same days a year before
    const between = await namedDays(t, text);
    // their per-group table is annual, and answering "which grew last quarter" off it compares a quarter against a year
    const window = between ? null : askedWindow(text, turn.classification);
    const groupQuery = turn.classification.entities.productName ?? null;
    const detail = (view === 'size' || view === 'concentration') && ASKS_GROUP_DETAIL.test(text);
    const list = await timed('tool', 'ok', () =>
      tools.runGroupPerformance({
        customer,
        scope,
        view,
        window,
        between,
        groupQuery,
        topN: countFromText(text),
        detail,
        shareOfAccount: asksShareOfAccountSales(text),
      }),
    );
    if (detail)
      out.alsoAsked = out.alsoAsked.filter((a) => !(a.intent === 'group_performance' && a.groupView && isMarginView(a.groupView)));
    annotate(
      `GetProductGroupPerformance view=${view} ${between ? `between ${between.from} and ${between.to}` : `window=${window ?? 'annual'}`}, ${list.groups.length} groups, as of ${list.asOf}`,
    );
    const served = answers.groupPerformance(list);
    const shown = list.groups.slice(0, GROUP_LINES_FOR_QUESTION);
    const asked =
      asksForCallPrep(text) && shown.length > 0
        ? await timed('answer_gen', 'ok', () =>
            answers.withQuestion(
              served,
              customer.name,
              shown.map(
                (g, i) =>
                  `${i === 0 && PROBLEM_FIRST.has(view) ? `${BIGGEST_ISSUE}: ` : ''}${g.name}: ${g.facts.map((f) => `${f.label} ${f.display}`).join(', ')}`,
              ),
              text,
              shown.map((g) => g.name),
            ),
          )
        : served;
    // checked once the suggested question is in, since the question is model written and a rejected one is dropped
    const v = validator.validateGroupPerformance(asked, list);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    const answer = v.ok || asked === served ? asked : served;
    if (answer !== served) out.alsoAsked = out.alsoAsked.filter((a) => a.intent !== 'recommendation' && a.intent !== 'customer_briefing');
    out.listNotice = groupsNotice(list);
    state.activeCustomer = customer;
    state.activePeriod = turn.period;
    state.lastIntent = intent;
    state.lastGroupView = view;
    state.groupsShown = list.groups.map((g) => g.name);
    state.lastGroupAsk = { view, window, between, groupQuery, topN: countFromText(text), leaveOut: [] };
    state.groupsBelowFloor = list.belowFloor ?? [];
    state.pendingClarification = null;
    state.clarifyStreak = 0;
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
  return null;
}
