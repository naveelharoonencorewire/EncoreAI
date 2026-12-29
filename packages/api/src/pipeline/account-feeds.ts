import {
  asksAboutPriceObjection,
  asksForWhispersOfNoKind,
  asksAboutQuotes,
  asksForRanked,
  asksHowToRaise,
  asksHowToWork,
  asksWhichQuoteFirst,
  asksTheirDistributors,
  asksWhoToCallFirst,
  countedMonths,
  INTENT_CATEGORY,
  memoryLines,
  notInCallPrep,
  OTHER_DISTRIBUTORS_NOT_IN_DATA,
  QUOTE_ORDER_OPTIONS,
  possessive,
  QUOTE_ORDER_QUESTION,
  quoteOrderIn,
  rankedCount,
} from '@nudge/shared';
import type { CustomerRef, GeneratedAnswer, ToolName, Whisper, WhisperCategory } from '@nudge/shared';
import { itemsNotice, whispersNotice } from '../answer/list-notices';
import { repeatsAnAmount, withoutPartRestated } from '../answer/repeats';
import { finishTurn } from './turn-context';
import type { RoutedTurn } from './turn-context';
import type { PipelineResult } from './pipeline-result';
import { repWords } from './pipeline-result';
import { say } from './answer-shapes';
import { withCheckedDraft } from '../common/answer-stream';
import { withIdentity } from '../answer/identity-answer';
import { writtenInHouseStyle } from '../answer/house-written';
import { answerModesOn, focusOn } from '../answer/focused-evidence';
import { briefingSectionsOn } from '../answer/structured-briefing';
import { askedWindow, ASKS_OFF_AGREEMENT, ASKS_OVERRIDES, ASKS_WHAT_PEERS_PAY, WHAT_TYPE_THEY_ARE } from './words';

const NO_OVERRIDES = 'None of their sales over this period were at an overridden price.';

export async function priceMethod(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { scope, askedText: text, state, timed, mark, annotate, out, turn, intent } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  if (intent === 'price_method') {
    const window = askedWindow(text, turn.classification);
    const mix = await timed('tool', 'ok', () => tools.runPriceMethod({ customer, scope, window }));
    annotate(`GetPriceMethodMix window=${window ?? 'annual'}, ${mix.facts.length} facts, as of ${mix.asOf}`);
    const priced = answers.priceMethod(mix, ASKS_OFF_AGREEMENT.test(text));
    const noOverrides =
      ASKS_OVERRIDES.test(text) &&
      mix.facts.some((f) => f.key === 'price_total_sales') &&
      !mix.facts.some((f) => f.key === 'override_sales');
    if (noOverrides) out.gap = null;
    const answer = noOverrides
      ? { ...priced, written: `${NO_OVERRIDES}\n\n${priced.written}`, spoken: `${NO_OVERRIDES} ${priced.spoken}` }
      : priced;
    const v = validator.validatePriceMethod(answer, mix);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    state.activeCustomer = customer;
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(
      t,
      mix.facts.length === 0 ? 'not_found' : 'answered',
      answer,
      null,
      [],
      mix.asOf,
      'GetPriceMethodMix',
      customer.custId,
    );
  }
  return null;
}

export async function pricingRisk(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { scope, askedText: text, state, timed, mark, annotate, intent } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  if (intent === 'pricing_risk') {
    const risk = await timed('tool', 'ok', () => tools.runPricingRisk({ customer, scope }));
    annotate(`GetPricingRisk, ${risk.facts.length} facts, ${risk.gaps.length} groups, as of ${risk.asOf}`);
    const objection = asksAboutPriceObjection(text);
    if (objection) annotate('the customer pushed back on price, so the pricing lines were served under steps for answering it');
    const answer = objection
      ? await timed('answer_gen', 'ok', () => answers.pricingObjection(risk, text))
      : answers.pricingRisk(risk, ASKS_WHAT_PEERS_PAY.test(text));
    const v = validator.validatePricingRisk(answer, risk);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    state.activeCustomer = customer;
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(
      t,
      risk.facts.length === 0 && risk.gaps.length === 0 ? 'not_found' : 'answered',
      answer,
      null,
      [],
      risk.asOf,
      'GetPricingRisk',
      customer.custId,
    );
  }
  return null;
}

export async function frequentItems(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { scope, state, timed, mark, annotate, out, intent } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  // thirteen times a year is their own threshold, none invented here
  if (intent === 'frequent_items') {
    const list = await timed('tool', 'ok', () => tools.runFrequentItems({ customer, scope }));
    annotate(`GetFrequentItems, ${list.items.length} items, as of ${list.asOf}`);
    const answer = answers.frequentItems(list);
    const v = validator.validateItemList(answer, list);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    out.listNotice = itemsNotice(list);
    state.activeCustomer = customer;
    state.lastIntent = intent;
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
      'GetFrequentItems',
      customer.custId,
    );
  }
  return null;
}

export async function opportunityTotal(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { scope, state, timed, mark, annotate, intent } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  // what the open opportunities add up to, summed in code because the model is forbidden from adding figures
  if (intent === 'opportunity_total') {
    const group = await timed('tool', 'ok', () => tools.runOpportunityTotal({ customer, scope }));
    annotate(`GetOpportunityTotal, ${group.facts.length} facts, as of ${group.asOf}`);
    const answer = answers.opportunityTotal(group);
    const v = validator.validateMetrics(answer, group);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    state.activeCustomer = customer;
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(
      t,
      group.facts.length === 0 ? 'not_found' : 'answered',
      answer,
      null,
      [],
      group.asOf,
      'GetOpportunityTotal',
      customer.custId,
    );
  }
  return null;
}

export async function returnsFacts(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult | null> {
  const { scope, askedText: text, state, timed, mark, annotate, turn, intent } = t;
  const { tools, answers, validator, stateStore } = t.deps;
  if (intent === 'returns_facts') {
    const window = askedWindow(text, turn.classification);
    // their returns read really does cut a rolling range, so a counted period gives it the days it asked for, with no snapping to the nearest window
    const askedReturnMonths = countedMonths(text);
    const group = await timed('tool', 'ok', () =>
      tools.runReturns({
        customer,
        scope,
        window,
        days: askedReturnMonths ? askedReturnMonths * 30 : null,
        said: askedReturnMonths ? `the last ${askedReturnMonths} months` : null,
      }),
    );
    annotate(`GetCustomerReturns window=${window ?? 'all'}, ${group.facts.length} facts from ${group.source}, as of ${group.asOf}`);
    const answer = answers.returns(group);
    const v = validator.validateMetrics(answer, group);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    state.activeCustomer = customer;
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(
      t,
      group.facts.length === 0 ? 'not_found' : 'answered',
      answer,
      null,
      [],
      group.asOf,
      'GetCustomerReturns',
      customer.custId,
    );
  }
  return null;
}

export async function quotesOrBriefing(t: RoutedTurn, customer: CustomerRef): Promise<PipelineResult> {
  const { scope, voice, state, timed, mark, annotate, out, turn, intent, askedText, quotesFollowOn, callPrep } = t;
  const { tools, answers, validator, stateStore, logger } = t.deps;
  const category: WhisperCategory | null =
    quotesFollowOn || (asksAboutQuotes(askedText) && !asksWhoToCallFirst(askedText)) ? 'Quotes' : (INTENT_CATEGORY[intent] ?? null);
  if (!category && !callPrep && asksForWhispersOfNoKind(repWords(askedText, voice))) {
    const options = [
      `Brief me on ${customer.name}`,
      ...WHISPER_KINDS.filter((k) => scope.allowedCategories.includes(k.category)).map((k) => k.ask(customer.name)),
    ];
    const question = `Which whispers for ${customer.name}: the briefing, or one kind?`;
    state.activeCustomer = customer;
    state.pendingFollowUp = null;
    state.clarifyStreak += 1;
    stateStore.save(state);
    annotate(`whispers on ${customer.name} named no kind, so which kind was asked`);
    return finishTurn(t, 'clarify', say(question), question, options, null, null, customer.custId);
  }
  if (category === 'Quotes' && asksWhichQuoteFirst(askedText)) {
    const order = quoteOrderIn(askedText);
    state.activeCustomer = customer;
    if (!order) {
      state.pendingFollowUp = null;
      state.pendingClarification = {
        question: QUOTE_ORDER_QUESTION,
        expecting: 'quote_order',
        candidates: [customer.name],
        originalText: askedText,
      };
      state.clarifyStreak += 1;
      stateStore.save(state);
      annotate(`which of ${customer.name}'s quotes first names no order, so largest or oldest was asked`);
      return finishTurn(t, 'clarify', say(QUOTE_ORDER_QUESTION), QUOTE_ORDER_QUESTION, QUOTE_ORDER_OPTIONS, null, null, customer.custId);
    }
    const quotes = await timed('tool', 'ok', () => tools.runAccountQuotes(customer, scope, order));
    annotate(`open quotes for ${customer.name}, ${order} first, ${quotes.entries.length} of ${quotes.matched ?? 0}`);
    const answer = answers.accountQuotes(quotes, customer.name, order);
    const v = validator.validatePortfolio(answer, quotes);
    mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
    state.activeCategory = 'Quotes';
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(
      t,
      quotes.entries.length === 0 ? 'not_found' : 'answered',
      answer,
      null,
      [],
      quotes.asOf,
      'GetPortfolio',
      customer.custId,
    );
  }

  const asked: ToolName = category ? 'GetWhispersByCategory' : 'GetCustomerBriefing';
  const ranked = asked === 'GetCustomerBriefing' && asksForRanked(askedText);
  const topN = ranked ? rankedCount(askedText) : null;
  const first = await timed('tool', 'ok', () =>
    tools.run({
      tool: asked,
      customer,
      category,
      scope,
      ranked,
      topN,
      groupQuery: turn.classification.entities.productName ?? null,
      startAt: voice?.startAt ?? null,
    }),
  );
  annotate(
    `${asked}${category ? ` category=${category}` : ''}, ` + `${first.whispers.length} whispers after feed stripping, as of ${first.asOf}`,
  );

  // many accounts hold no whispers in a permitted category, so it is named and the briefing served beneath, while a gated feed keeps the plain line
  const emptyWords =
    category && first.whispers.length === 0 && !voice?.startAt && scope.allowedCategories.includes(category)
      ? EMPTY_CATEGORY_WORDS[category]
      : undefined;
  const briefing = emptyWords
    ? await timed('tool', 'ok', () =>
        tools.run({
          tool: 'GetCustomerBriefing',
          customer,
          category: null,
          scope,
          ranked: false,
          topN: null,
          groupQuery: null,
          startAt: null,
        }),
      )
    : null;
  const fellBack = briefing !== null && briefing.whispers.length > 0;
  const onTopic = fellBack && category ? onTheCategory(briefing.whispers, category) : [];
  const narrowed = onTopic.length > 0;
  if (fellBack)
    annotate(
      narrowed
        ? `no ${category} whispers for ${customer.name}, so the briefing's ${onTopic.length} rows on it were served beneath a line saying so`
        : `no ${category} whispers for ${customer.name}, so the briefing was served beneath a line saying so`,
    );
  const tool: ToolName = fellBack ? 'GetCustomerBriefing' : asked;
  const bundle = fellBack ? (narrowed ? { ...briefing, whispers: onTopic, total: onTopic.length, nextStartAt: null } : briefing) : first;
  const served: WhisperCategory | null = fellBack ? null : category;
  const held = first.total ?? first.whispers.length;
  const leads = [
    ...(category === 'Revenue' && asksTheirDistributors(askedText) ? [OTHER_DISTRIBUTORS_NOT_IN_DATA] : []),
    // a top five from an account holding two would otherwise read as the five asked for
    ...(topN !== null && held > 0 && held < topN
      ? [`There ${held === 1 ? 'is only one whisper' : `are only ${held} whispers`} for ${customer.name}, so that's all of them.`]
      : []),
    // and a top five from an account holding twelve says so, or the five read as everything there is
    ...(topN !== null && topN > 1 && held > first.whispers.length && first.whispers.length > 1
      ? [`These are the top ${first.whispers.length} of ${held} whispers for ${customer.name}, the largest first.`]
      : []),
    ...(fellBack
      ? [
          narrowed && category
            ? `There are no ${emptyWords} whispers for ${customer.name}, so here's what their briefing says about ${BRIEFING_ROWS_ON[category]!.about}.`
            : `There are no ${emptyWords} whispers for ${customer.name}, so here's their briefing.`,
        ]
      : []),
    ...(!fellBack && first.groupMissed && category
      ? [
          `None of ${possessive(customer.name)} ${EMPTY_CATEGORY_WORDS[category] ?? category.toLowerCase()} whispers are about ${first.groupMissed}, so here are all of them.`,
        ]
      : []),
  ];

  // the model is never asked to write an answer from nothing, with no figures to quote the validator has nothing to reject
  if (bundle.whispers.length === 0) {
    state.activeCustomer = customer;
    state.activeCategory = category ?? state.activeCategory;
    state.lastIntent = intent;
    state.pendingClarification = null;
    state.clarifyStreak = 0;
    stateStore.save(state);
    return finishTurn(t, 'not_found', withLeads(answers.template(bundle), leads), null, [], bundle.asOf, tool, customer.custId);
  }

  const orFallback = async <T>(write: () => Promise<T>, fallback: () => T, what: string): Promise<T> => {
    try {
      return await timed('answer_gen', 'ok', write);
    } catch (e) {
      logger.warn(`${what} failed for ${customer.name}, the deterministic answer was served: ${(e as Error)?.message ?? String(e)}`);
      mark('answer_gen', 'fallback', `${what} failed, so the deterministic answer was given instead`);
      return fallback();
    }
  };
  const how =
    (!callPrep && tool === 'GetWhispersByCategory' && asksHowToRaise(askedText)) ||
    (callPrep && tool === 'GetCustomerBriefing' && asksHowToWork(askedText));
  if (how)
    annotate(
      tool === 'GetCustomerBriefing'
        ? `asked how to work ${customer.name}, so the steps are written from the briefing`
        : `asked how to raise a figure at ${customer.name}, so the steps are written from the ${category} whispers`,
    );
  const prepared =
    (callPrep && tool === 'GetCustomerBriefing') || how
      ? await orFallback<GeneratedAnswer | null>(
          () => answers.callPrep(bundle, askedText, how),
          () => null,
          'the call preparation writer',
        )
      : null;
  const prepChecked = prepared && validator.validate(prepared, bundle).ok ? prepared : null;
  if (prepared && !prepChecked)
    mark('validate', 'fallback', 'the call preparation carried a figure it was not served, so the briefing was given instead');
  if (prepChecked) out.alsoAsked = notInCallPrep(out.alsoAsked);
  const expedited = tool !== 'GetCustomerBriefing';
  // a feed question asked in words gets the few whispers that answer it, and the rest of the page is held for "more"
  const focus =
    answerModesOn() && !voice && !prepChecked && tool === 'GetWhispersByCategory' && topN === null && !WHAT_TYPE_THEY_ARE.test(askedText)
      ? focusOn(bundle, askedText)
      : null;
  const shown = focus?.shown ?? bundle;
  // the realtime model voices the template itself, and a type question keeps only the type line, so neither needs the writer
  let answer =
    prepChecked ??
    (voice || WHAT_TYPE_THEY_ARE.test(askedText)
      ? answers.template(bundle)
      : await orFallback(
          () =>
            withCheckedDraft(
              (written) => validator.validate({ spoken: '', written, factualClaims: [], suggestedTalkingPoints: [] }, shown).ok,
              () => answers.generate(shown, expedited, memoryLines(t.state, true), focus ? askedText : undefined),
              (written) =>
                withIdentity(
                  { spoken: '', written: writtenInHouseStyle(written, shown), factualClaims: [], suggestedTalkingPoints: [] },
                  shown,
                ).written,
            ),
          () => answers.template(shown, briefingSectionsOn() && tool === 'GetCustomerBriefing'),
          'the answer writer',
        ));
  if (voice && !prepChecked) mark('answer_gen', 'ok', 'deterministic template, voiced by the realtime model');
  out.listNotice = focus ? null : whispersNotice(bundle);
  const v = validator.validate(answer, shown);
  const split = v.ok && !prepChecked && !voice && repeatsAnAmount(answer.written, bundle.whispers);
  const trimmed = split ? { ...answer, written: withoutPartRestated(answer.written) } : null;
  const mended =
    trimmed !== null &&
    trimmed.written !== answer.written &&
    !repeatsAnAmount(trimmed.written, bundle.whispers) &&
    validator.validate(trimmed, shown).ok;
  if (!v.ok) {
    answer = answers.template(shown, briefingSectionsOn() && !voice && tool === 'GetCustomerBriefing');
    mark('validate', 'fallback', v.violations.join('; '));
  } else if (mended) {
    answer = trimmed;
    mark('validate', 'ok', 'a line giving part of a whisper the answer then gave whole was left out');
  } else if (split) {
    answer = answers.template(shown);
    mark(
      'validate',
      'fallback',
      'the writer said one amount in more lines than the whispers hold it, so the whispers were served as written',
    );
  } else {
    mark('validate', 'ok');
  }

  state.activeCustomer = customer;
  state.activeCategory = served ?? state.activeCategory;
  state.activePeriod = turn.period;
  state.activeRegion = turn.region;
  state.lastIntent = fellBack ? 'customer_briefing' : intent;
  state.lastBundle = bundle;
  state.pendingPage = bundle.nextStartAt ? { category: served, startAt: bundle.nextStartAt, turn: state.turnNo } : null;
  if (focus && focus.held.length > 0) {
    answer = withMoreHeld(answer, focus.held, customer.name);
    annotate(`answered from ${focus.shown.whispers.length} of the page's ${bundle.whispers.length} whispers, the rest held for more`);
  }
  state.pendingClarification = null;
  state.clarifyStreak = 0;
  stateStore.save(state);

  return finishTurn(t, 'answered', withLeads(answer, leads), null, [], bundle.asOf, tool, customer.custId);
}

// each option names its kind, so picking one is a question that asks no kind question again
const WHISPER_KINDS: readonly { category: WhisperCategory; ask: (name: string) => string }[] = [
  { category: 'Revenue', ask: (name) => `What are the revenue opportunities for ${name}?` },
  { category: 'Operations', ask: (name) => `What are the operations whispers for ${name}?` },
  { category: 'Pricing', ask: (name) => `What are the pricing whispers for ${name}?` },
  { category: 'Trending', ask: (name) => `What are the trend whispers for ${name}?` },
];

// briefing rows that answer the category: 702 stock and drop ship, 704 how often items are bought, 706 small orders, 707 margin
const BRIEFING_ROWS_ON: Readonly<Partial<Record<WhisperCategory, { channels: ReadonlySet<number>; about: string }>>> = {
  Operations: { channels: new Set([702, 704, 706]), about: 'how they order' },
  Pricing: { channels: new Set([707]), about: 'their margin' },
};

function onTheCategory(whispers: readonly Whisper[], category: WhisperCategory): Whisper[] {
  const rows = BRIEFING_ROWS_ON[category];
  return rows ? whispers.filter((w) => w.category === 'Briefing' && rows.channels.has(w.channelId)) : [];
}

const EMPTY_CATEGORY_WORDS: Readonly<Partial<Record<WhisperCategory, string>>> = {
  Revenue: 'revenue opportunity',
  Operations: 'operations',
  Pricing: 'pricing',
  Trending: 'trend',
  Monthly: 'monthly',
  Inventory: 'inventory',
};

// said first, under the heading, as the cause line is
export function withLeads(answer: GeneratedAnswer, leads: readonly string[]): GeneratedAnswer {
  if (leads.length === 0) return answer;
  const rows = answer.written.split('\n');
  const at = rows[0]?.startsWith('## ') ? 1 : 0;
  const written = [...rows.slice(0, at), ...leads, '', ...rows.slice(at)].join('\n');
  return { ...answer, spoken: `${leads.join(' ')} ${answer.spoken}`, written };
}

// said after the answer is checked, since the count is the page's and no figure the writer was served
function withMoreHeld(answer: GeneratedAnswer, held: Whisper[], name: string): GeneratedAnswer {
  const line =
    held.length === 1
      ? `There's one more on this for ${name}. Say more for it.`
      : `There are ${held.length} more on this for ${name}. Say more for them.`;
  return {
    ...answer,
    spoken: `${answer.spoken} ${line}`.trim(),
    written: `${answer.written.trimEnd()}\n\n${line}`,
    heldBack: { lines: held.map((w) => w.text), noun: 'whispers' },
  };
}
