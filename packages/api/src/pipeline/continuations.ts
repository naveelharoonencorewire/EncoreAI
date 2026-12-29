import {
  acceptsFollowUp,
  asksForDetail,
  asksForLink,
  asksForMore,
  comparedProducts,
  daysPhrase,
  framingLines,
  kindOfProductAsked,
  leftOutOfTheList,
  periodPhrase,
  shownGroupNamed,
  linkAnswer,
  possessive,
  saysNo,
  spokenFraming,
  splitSources,
  waysIn,
} from '@nudge/shared';
import type { GeneratedAnswer, GroupView, ToolName } from '@nudge/shared';
import { GROUP_TOP_N } from '../data/group-facts';
import { groupsNotice, whispersNotice } from '../answer/list-notices';
import { heldWithItems } from '../answer/answer-layout';
import type { TurnContext } from './turn-context';
import type { PipelineResult } from './pipeline-result';
import { goDeeper } from './going-deeper';
import { shorterAnswer } from './shorter-answer';
import { heldCodesListed } from './item-follow-up';
import { isBriefKindComparison } from '../research/web-search';

const SPOKEN_MORE = 3;
const MORE_ON_COMPARISON = /^\s*(?:tell me )?more\s*[?.!]*$/i;
const MORE_COMPARISON_DETAIL =
  /^\s*(?:(?:show|give) me (?:the |more )?|what about (?:the )?)?(?:more )?(?:details?|specs?|specifications?|standards?)\s*[?.!]*$/i;

// "ignore lubricants" after a group list asks for the same list again without that group, never a question about lubricants
async function listWithout(ctx: TurnContext): Promise<PipelineResult | null> {
  const { scope, text, spans, state, timed, mark } = ctx;
  const { tools, answers, validator, stateStore } = ctx.deps;
  const ask = state.lastGroupAsk;
  const customer = state.activeCustomer;
  const words = ask && customer && state.lastIntent === 'group_performance' ? leftOutOfTheList(text) : null;
  const group = words ? shownGroupNamed(state.groupsShown ?? [], words) : null;
  const quiet = words && !group ? shownGroupNamed(state.groupsBelowFloor ?? [], words) : null;
  if (ask && customer && quiet) {
    mark(
      'classify',
      'ok',
      `asked to leave ${quiet} out of the list just shown, which it was already, for moving by under 1% of their sales`,
    );
    const said = `${quiet} is already out of that list: it moved by under 1% of ${possessive(customer.name)} sales.`;
    return {
      outcome: 'answered',
      answer: { spoken: said, written: said, factualClaims: [], suggestedTalkingPoints: [] },
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf: null,
      intent: 'group_performance',
      tool: null,
      resolvedCustId: customer.custId,
      resolvedCustomerName: customer.name,
      spans,
      llmCalls: [],
    };
  }
  if (ask && customer && words && !group && !quiet) return notInTheList(ctx, words);
  if (!ask || !customer || !group) return null;
  const leaveOut = [...ask.leaveOut, group];
  const list = await timed('tool', 'ok', () => tools.runGroupPerformance({ customer, scope, ...ask, leaveOut }));
  mark('classify', 'ok', `asked to leave ${group} out of the list just shown, so the same ${ask.view} view was given again without it`);
  const served = answers.groupPerformance(list);
  const v = validator.validateGroupPerformance(served, list);
  mark('validate', v.ok ? 'ok' : 'fallback', v.ok ? undefined : v.violations.join('; '));
  const lead = `Here it is without ${leaveOut.join(' and ')}.`;
  const rows = served.written.split('\n');
  const at = rows[0]?.startsWith('## ') ? 1 : 0;
  const answer: GeneratedAnswer = {
    ...served,
    spoken: `${lead} ${served.spoken}`,
    written: [...rows.slice(0, at), lead, '', ...rows.slice(at)].join('\n'),
  };
  state.lastGroupAsk = { ...ask, leaveOut };
  state.groupsShown = list.groups.map((g) => g.name);
  state.groupsBelowFloor = list.belowFloor ?? [];
  stateStore.save(state);
  return {
    outcome: list.groups.length === 0 ? 'not_found' : 'answered',
    answer,
    clarificationQuestion: null,
    clarificationOptions: [],
    asOf: list.asOf,
    intent: 'group_performance',
    tool: 'GetProductGroupPerformance',
    resolvedCustId: customer.custId,
    resolvedCustomerName: customer.name,
    spans,
    llmCalls: [],
    listNotice: groupsNotice(list),
  };
}

const COUNT_WORD = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

function cutByTheCap(view: GroupView, n: number): string {
  const count = COUNT_WORD[n] ?? 'few';
  if (view === 'drift' || view === 'growth' || view === 'decline') return `it isn't among the ${count} that moved most`;
  if (view === 'size' || view === 'concentration') return `it isn't among the ${count} largest`;
  return "it isn't among those shown";
}

// a group the list never showed is either one they have past the cap or one of the distributor's they bought none of, and any other words are a new question
async function notInTheList(ctx: TurnContext, words: string): Promise<PipelineResult | null> {
  const { scope, spans, state, timed, mark } = ctx;
  const ask = state.lastGroupAsk;
  const customer = state.activeCustomer;
  if (!ask || !customer || words.trim().length < 3) return null;
  const earlier = shownGroupNamed(ask.leaveOut, words);
  const list = earlier
    ? null
    : await timed('tool', 'ok', () => ctx.deps.tools.runGroupPerformance({ customer, scope, ...ask, groupQuery: words }));
  // a name matched among their own groups comes back as the one row, and one matched only among the distributor's comes back with none
  const matched = list?.group ?? null;
  const theirs = matched && list?.groups.some((g) => g.name === matched) ? matched : null;
  const elsewhere = matched && !theirs ? matched : null;
  const over = ask.between ? daysPhrase(ask.between.said) : ask.window ? periodPhrase(ask.window) : 'over the last two years';
  const said = earlier
    ? `${earlier} is already out of that list.`
    : theirs
      ? `${theirs} isn't in that list: ${cutByTheCap(ask.view, Math.min(ask.topN ?? GROUP_TOP_N, GROUP_TOP_N))}.`
      : elsewhere
        ? `${customer.name} bought no ${elsewhere} ${over}, so it isn't in that list.`
        : null;
  if (!said) return null;
  mark('classify', 'ok', `asked to leave ${earlier ?? theirs ?? elsewhere} out of the list just shown, which never showed it`);
  return {
    outcome: 'answered',
    answer: { spoken: said, written: said, factualClaims: [], suggestedTalkingPoints: [] },
    clarificationQuestion: null,
    clarificationOptions: [],
    asOf: list?.asOf ?? null,
    intent: 'group_performance',
    tool: null,
    resolvedCustId: customer.custId,
    resolvedCustomerName: customer.name,
    spans,
    llmCalls: [],
  };
}

const WHICH_COMPANY_THEN = "Which company did you mean? Give me the town or the full name and I'll look again.";

export async function sourcesOrReading(ctx: TurnContext): Promise<PipelineResult | null> {
  const { text, spans, voice, state, mark } = ctx;
  const { stateStore } = ctx.deps;
  if (state.pendingSources && asksForLink(text)) {
    const said = linkAnswer(state.pendingSources);
    const spoken = voice
      ? `The links are on screen under this answer, from ${[...new Set(state.pendingSources.map((s) => s.name))].join(' and ')}.`
      : said;
    mark('classify', 'ok', `handed back ${state.pendingSources.length} sources from the last published answer`);
    stateStore.save(state);
    return {
      outcome: 'answered',
      // no figure is introduced, so nothing here needs validating that was not validated when the answer was served
      answer: { spoken, written: said, factualClaims: [], suggestedTalkingPoints: [] },
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf: null,
      intent: state.lastIntent ?? 'research',
      tool: null,
      resolvedCustId: state.activeCustomer?.custId ?? null,
      resolvedCustomerName: state.activeCustomer?.name ?? null,
      spans,
      llmCalls: [],
    };
  }

  if (state.pendingDetail && asksForDetail(text)) {
    const detail = state.pendingDetail;
    stateStore.save(state);
    mark('classify', 'ok', 'read back the reading and the source of the previous answer');
    const answer: GeneratedAnswer = {
      spoken: spokenFraming(detail),
      written: framingLines(detail).join('\n'),
      factualClaims: [],
      suggestedTalkingPoints: [],
    };
    return {
      outcome: 'answered',
      answer,
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf: null,
      intent: state.lastIntent ?? 'customer_briefing',
      tool: null,
      resolvedCustId: state.activeCustomer?.custId ?? null,
      resolvedCustomerName: state.activeCustomer?.name ?? null,
      spans,
      llmCalls: [],
    };
  }
  return null;
}

export async function continuedAnswer(ctx: TurnContext): Promise<PipelineResult | null> {
  const { scope, text, spans, state, timed, mark } = ctx;
  const { tools, answers, stateStore } = ctx.deps;
  const codes = await heldCodesListed(ctx);
  if (codes) return codes;
  if (!state.pendingMore && state.pendingPage && state.activeCustomer && asksForMore(text)) {
    const page = state.pendingPage;
    const customer = state.activeCustomer;
    const tool: ToolName = 'GetWhispersByCategory';
    const bundle = await timed('tool', 'ok', () => tools.run({ tool, customer, category: page.category, scope, startAt: page.startAt }));
    mark('classify', 'ok', `read on from ${page.startAt}, ${bundle.whispers.length} of ${bundle.total ?? 0} whispers`);
    // re-voicing a continuation costs a model call and changes the wording mid-list
    const answer = answers.template(bundle);
    state.lastBundle = bundle;
    state.pendingMore = heldWithItems(answer);
    state.pendingPage = bundle.nextStartAt ? { category: page.category, startAt: bundle.nextStartAt, turn: state.turnNo } : null;
    stateStore.save(state);
    return {
      outcome: 'answered',
      answer,
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf: bundle.asOf,
      intent: state.lastIntent ?? 'customer_briefing',
      tool,
      resolvedCustId: customer.custId,
      resolvedCustomerName: customer.name,
      spans,
      llmCalls: [],
      listNotice: whispersNotice(bundle),
    };
  }

  if (state.pendingMore && asksForMore(text)) {
    const { lines, noun, items } = state.pendingMore;
    const spoken = lines.slice(0, SPOKEN_MORE).join(' ');
    const rest = lines.slice(SPOKEN_MORE);
    state.pendingMore = rest.length > 0 ? { lines: rest, noun, ...(items ? { items } : {}) } : null;
    // reading the held lines is the same list going on, so the next page stays for the "more" after them
    if (state.pendingPage) state.pendingPage = { ...state.pendingPage, turn: state.turnNo };
    stateStore.save(state);
    mark('classify', 'ok', `read the rest of the previous answer, ${rest.length} ${noun} still held`);
    const answer: GeneratedAnswer = {
      spoken: rest.length > 0 ? `${spoken} Say more for the rest.` : spoken,
      written: lines
        .slice(0, SPOKEN_MORE)
        .map((l) => `- ${l}`)
        .join('\n'),
      factualClaims: [],
      suggestedTalkingPoints: [],
      ...(items ? { spokenItems: items } : {}),
    };
    return {
      outcome: 'answered',
      answer,
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf: null,
      intent: state.lastIntent ?? 'customer_briefing',
      tool: null,
      resolvedCustId: state.activeCustomer?.custId ?? null,
      resolvedCustomerName: state.activeCustomer?.name ?? null,
      spans,
      llmCalls: [],
    };
  }

  const without = await listWithout(ctx);
  if (without) return without;

  const previous = state.turnNotes?.at(-1);
  const comparison = previous?.answeredQuestion ?? previous?.asked;
  const asksForSpecs = MORE_COMPARISON_DETAIL.test(text);
  if (
    (asksForSpecs || MORE_ON_COMPARISON.test(text)) &&
    !state.pendingClarification &&
    !state.heldCompanyAnswer &&
    previous?.custId === null &&
    (previous.answeredIntent === 'industry_knowledge' || previous.answeredIntent === 'research') &&
    previous.said &&
    comparison &&
    isBriefKindComparison(comparison) &&
    comparedProducts(comparison)?.some((side) => kindOfProductAsked(null, side))
  ) {
    mark('classify', 'ok', 'asked for the technical details of the preceding product comparison');
    const detail = asksForSpecs ? text : 'Explain the technical specifications and practical caveats.';
    const answer = await timed('answer_gen', 'ok', () =>
      answers.industry(
        `${comparison.replace(/[?.!\s]+$/, '')}. Give a detailed technical comparison in up to four short points. ${detail}`,
      ),
    );
    state.pendingSources = splitSources(answer.written).sources;
    stateStore.save(state);
    return {
      outcome: 'answered',
      answer,
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf: null,
      intent: 'industry_knowledge',
      tool: null,
      resolvedCustId: null,
      resolvedCustomerName: null,
      spans,
      llmCalls: [],
    };
  }

  const deeper = await goDeeper(ctx);
  if (deeper) return deeper;

  const shorter = await shorterAnswer(ctx);
  if (shorter) return shorter;

  const ways =
    asksForMore(text) && !state.pendingClarification && !(state.pendingPage && state.activeCustomer)
      ? waysIn(
          state.lastIntent,
          state.activeCustomer?.name ?? null,
          scope.allowedCategories.includes('Pricing'),
          Boolean(state.pendingDetail),
        )
      : null;
  if (ways) {
    stateStore.save(state);
    mark('classify', 'ok', `asked for more with nothing held back, offered ${ways.options.length} ways on from ${state.lastIntent}`);
    return {
      outcome: 'clarify',
      answer: null,
      clarificationQuestion: ways.question,
      clarificationOptions: ways.options,
      asOf: null,
      intent: state.lastIntent ?? 'customer_briefing',
      tool: null,
      resolvedCustId: state.activeCustomer?.custId ?? null,
      resolvedCustomerName: state.activeCustomer?.name ?? null,
      spans,
      llmCalls: [],
    };
  }

  const heldCompany = state.heldCompanyAnswer ?? null;
  state.heldCompanyAnswer = null;
  if (heldCompany) {
    const yes = acceptsFollowUp(text) || text.trim().toLowerCase() === heldCompany.meant.toLowerCase();
    if (yes || saysNo(text)) {
      state.outsideCompany = yes ? heldCompany.company : null;
      state.clarifyStreak = 0;
      stateStore.save(state);
      mark(
        'classify',
        'ok',
        yes ? `${heldCompany.meant} confirmed, so the plan held for it was served` : `not ${heldCompany.meant}, so which company was asked`,
      );
      return {
        outcome: yes ? 'answered' : 'clarify',
        answer: yes ? heldCompany.answer : null,
        clarificationQuestion: yes ? null : WHICH_COMPANY_THEN,
        clarificationOptions: [],
        asOf: null,
        intent: 'industry_knowledge',
        tool: null,
        resolvedCustId: null,
        resolvedCustomerName: null,
        spans,
        llmCalls: [],
      };
    }
  }
  return null;
}
