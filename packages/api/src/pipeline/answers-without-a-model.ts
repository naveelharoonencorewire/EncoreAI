import {
  analysisNotWorkedOut,
  analysisNotWorkedOutLine,
  asksHowYouAre,
  asksToStart,
  asksToStop,
  asksWhatTermsMean,
  asksWhatYouCanDo,
  asksWhoYouAre,
  calculationFor,
  calculationWritten,
  CAPABILITIES_ANSWER,
  ABOUT_GREETING,
  CAPABILITIES_SPOKEN,
  GREETING,
  IDENTITY_ANSWER,
  mightBeAboutTheProduct,
  PLEASANTRY,
  pleasantryFor,
  saysNo,
  SIGN_OFF,
  spokenFrom,
  suggestionsFor,
  TERMS_ANSWER,
  withoutTheDistributor,
} from '@nudge/shared';
import type { ConversationState } from '@nudge/shared';
import type { TurnContext } from './turn-context';
import { CONVERSATION } from './pipeline-result';
import type { PipelineResult } from './pipeline-result';
import { say } from './answer-shapes';
import { bookAnalysisTurn } from './book-analysis-turn';

export async function answerWithoutTheModel(ctx: TurnContext): Promise<PipelineResult | null> {
  const offered = ctx.state.pendingFollowUp;
  const r = await answeredWithoutTheModel(ctx);
  // this turn never classifies, so an offer left by the answer before it would otherwise be stacked under this one as a yes
  if (r && ctx.state.pendingFollowUp === offered && offered) {
    ctx.state.pendingFollowUp = null;
    ctx.deps.stateStore.save(ctx.state);
  }
  return r;
}

export function greetingAnswer({ state, spans, deps }: TurnContext): PipelineResult {
  state.pendingClarification = null;
  state.pendingFollowUp = null;
  deps.stateStore.save(state);
  return {
    outcome: 'answered',
    answer: say(GREETING),
    clarificationQuestion: null,
    clarificationOptions: suggestionsFor([], [], state.activeCustomer?.name ?? null).questions,
    asOf: null,
    intent: CONVERSATION,
    tool: null,
    resolvedCustId: state.activeCustomer?.custId ?? null,
    resolvedCustomerName: state.activeCustomer?.name ?? null,
    spans,
    llmCalls: [],
  };
}

async function answeredWithoutTheModel(ctx: TurnContext): Promise<PipelineResult | null> {
  const { text, spans, state, mark } = ctx;
  const { tools, answers } = ctx.deps;
  // a hello comes before the product FAQ, which reads "hello nudge" as a question about the product for naming it
  if (asksToStart(text)) {
    mark('classify', 'ok', 'a greeting, answered with suggested starter questions');
    return greetingAnswer(ctx);
  }
  if (asksWhoYouAre(text)) {
    mark('classify', 'ok', 'an identity question, answered in the owner words with no model and no tool');
    return {
      outcome: 'answered',
      answer: { spoken: spokenFrom(IDENTITY_ANSWER), written: IDENTITY_ANSWER, factualClaims: [], suggestedTalkingPoints: [] },
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf: null,
      intent: CONVERSATION,
      tool: null,
      resolvedCustId: state.activeCustomer?.custId ?? null,
      resolvedCustomerName: state.activeCustomer?.name ?? null,
      spans,
      llmCalls: [],
    };
  }

  const fixed = asksWhatTermsMean(text) ? TERMS_ANSWER : asksWhatYouCanDo(text) ? CAPABILITIES_ANSWER : null;
  if (fixed) {
    mark('classify', 'ok', 'a question about Nudge itself, answered in the approved words with no model and no tool');
    return {
      outcome: 'answered',
      answer: {
        spoken: fixed === CAPABILITIES_ANSWER ? CAPABILITIES_SPOKEN : spokenFrom(fixed),
        written: fixed,
        factualClaims: [],
        suggestedTalkingPoints: [],
      },
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf: null,
      intent: CONVERSATION,
      tool: null,
      resolvedCustId: state.activeCustomer?.custId ?? null,
      resolvedCustomerName: state.activeCustomer?.name ?? null,
      spans,
      llmCalls: [],
    };
  }

  const analysis = analysisNotWorkedOut(text);
  if (analysis?.book) return bookAnalysisTurn(ctx, { ...analysis, book: analysis.book });
  // one the account's own answer holds goes on to be routed, with the share added where that answer is built
  if (analysis && !analysis.account) {
    mark('classify', 'ok', `asked for ${analysis.what}, which no tool works out, so said plainly with no model and no tool`);
    state.pendingClarification = null;
    state.pendingFollowUp = analysis.offer ? [{ intent: 'portfolio', portfolioView: analysis.offer.view }] : null;
    ctx.deps.stateStore.save(state);
    return {
      outcome: 'unsupported',
      answer: say(analysisNotWorkedOutLine(analysis)),
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf: null,
      intent: 'portfolio',
      tool: null,
      resolvedCustId: state.activeCustomer?.custId ?? null,
      resolvedCustomerName: state.activeCustomer?.name ?? null,
      spans,
      llmCalls: [],
    };
  }

  const calc = calculationFor(text);
  if (calc) {
    mark('classify', 'ok', `a calculation on the rep's own numbers, ${calc.title.toLowerCase()}, worked without a model`);
    return {
      outcome: 'answered',
      answer: { spoken: calc.spoken, written: calculationWritten(calc), factualClaims: calc.figures, suggestedTalkingPoints: [] },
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

  const askBack = afterNo(text, state);
  if (askBack) {
    mark('classify', 'ok', 'a bare no with no yes or no question open, asked back without a model and without a tool');
    state.pendingClarification = null;
    ctx.deps.stateStore.save(state);
    return {
      outcome: 'clarify',
      answer: null,
      clarificationQuestion: askBack,
      clarificationOptions: [],
      asOf: null,
      intent: 'clarification_required',
      tool: null,
      resolvedCustId: state.activeCustomer?.custId ?? null,
      resolvedCustomerName: state.activeCustomer?.name ?? null,
      spans,
      llmCalls: [],
    };
  }

  // "I'm good" can also be the answer to a question just asked, so while one is open only "how are you" is taken as small talk
  const polite = state.pendingClarification ? (asksHowYouAre(text) ? PLEASANTRY : null) : pleasantryFor(text);
  if (polite) {
    mark('classify', 'ok', 'a rep being polite, answered without a model and without a tool');
    return {
      outcome: 'answered',
      answer: say(polite),
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf: null,
      intent: CONVERSATION,
      tool: null,
      resolvedCustId: state.activeCustomer?.custId ?? null,
      resolvedCustomerName: state.activeCustomer?.name ?? null,
      spans,
      llmCalls: [],
    };
  }

  const about = await answers.aboutAnswer(mightBeAboutTheProduct(text) ? withoutTheDistributor(text, await tools.distributorName()) : text);
  if (about === ABOUT_GREETING) {
    mark('classify', 'ok', 'the FAQ selector recognized a standalone greeting, answered with suggested starter questions');
    return greetingAnswer(ctx);
  }
  if (about) {
    mark('classify', 'ok', 'a question about Data Whispers or Nudge, answered from the approved FAQ with no tool');
    return {
      outcome: 'answered',
      answer: { spoken: spokenFrom(about), written: about, factualClaims: [], suggestedTalkingPoints: [] },
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf: null,
      intent: CONVERSATION,
      tool: null,
      resolvedCustId: state.activeCustomer?.custId ?? null,
      resolvedCustomerName: state.activeCustomer?.name ?? null,
      spans,
      llmCalls: [],
    };
  }

  if (asksToStop(text)) {
    mark('classify', 'ok', 'a rep winding up, answered without a model and without a tool');
    return {
      outcome: 'answered',
      answer: say(SIGN_OFF),
      clarificationQuestion: null,
      clarificationOptions: [],
      asOf: null,
      intent: CONVERSATION,
      tool: null,
      resolvedCustId: state.activeCustomer?.custId ?? null,
      resolvedCustomerName: state.activeCustomer?.name ?? null,
      spans,
      llmCalls: [],
    };
  }
  return null;
}

// a bare no turns down the account just settled or the offer just made, and the router reads it as nothing to answer or a name to search
function afterNo(text: string, state: ConversationState): string | null {
  if (!saysNo(text) || state.heldCompanyAnswer) return null;
  const open = state.pendingClarification?.expecting;
  if (open === 'customer' || open === 'web_lookup') return 'Which account did you mean?';
  if (open && open !== 'intent') return null;
  const name = state.activeCustomer?.name ?? null;
  if (state.pendingFollowUp?.length)
    return name ? `Okay. What would you like to know about ${name} instead?` : 'Okay. What would you like to know instead?';
  return name ? `Which account did you mean, or what would you like to know about ${name}?` : 'What would you like to know?';
}
