import { asksForShorter, leadSentences, memoryLines } from '@nudge/shared';
import type { GeneratedAnswer } from '@nudge/shared';
import type { TurnContext } from './turn-context';
import type { PipelineResult } from './pipeline-result';

// the briefing's whispers come ranked, so its first few are the short version and every figure in it is still one the tool served
const KEPT = 3;

// "a more condensed version" is the last answer in fewer words, never a new question
export async function shorterAnswer(ctx: TurnContext): Promise<PipelineResult | null> {
  const { text, state, voice } = ctx;
  if (voice || state.pendingClarification || !asksForShorter(text)) return null;
  const customer = state.activeCustomer;
  const bundle = state.lastBundle;
  if (customer && bundle && state.lastIntent === 'customer_briefing' && bundle.customer.custId === customer.custId) {
    return shorterBriefing(ctx);
  }
  return shorterSaid(ctx);
}

// a briefing is written again from the bundle already fetched, which keeps its tables and its figures checked against the rows
async function shorterBriefing(ctx: TurnContext): Promise<PipelineResult> {
  const { text, state, spans, mark, timed } = ctx;
  const customer = state.activeCustomer!;
  const bundle = state.lastBundle!;
  const { answers, validator } = ctx.deps;
  const shown = { ...bundle, whispers: bundle.whispers.slice(0, KEPT), nextStartAt: null };
  mark(
    'classify',
    'ok',
    `asked for a shorter version of the ${customer.name} briefing, so its first ${shown.whispers.length} whispers were written again`,
  );
  let answer: GeneratedAnswer;
  try {
    answer = await timed('answer_gen', 'ok', () => answers.generate(shown, true, memoryLines(state, true), text));
  } catch {
    mark('answer_gen', 'fallback', 'the shorter briefing could not be written, so its first whispers were served as written');
    answer = answers.template(shown);
  }
  if (!validator.validate(answer, shown).ok) {
    mark('validate', 'fallback', 'the shorter briefing carried a figure it was not served, so its first whispers were served as written');
    answer = answers.template(shown);
  } else {
    mark('validate', 'ok');
  }
  return {
    outcome: 'answered',
    answer,
    clarificationQuestion: null,
    clarificationOptions: [],
    asOf: bundle.asOf,
    intent: 'customer_briefing',
    tool: 'GetCustomerBriefing',
    resolvedCustId: customer.custId,
    resolvedCustomerName: customer.name,
    spans,
    llmCalls: [],
  };
}

// any other answer is shortened from what was said, the one copy of it the conversation keeps, and may carry only the figures it said
async function shorterSaid(ctx: TurnContext): Promise<PipelineResult | null> {
  const { state, spans, mark, timed } = ctx;
  const { answers, validator } = ctx.deps;
  const last = state.turnNotes?.at(-1);
  const said = last?.said ?? '';
  const lead = leadSentences(said);
  if (!last || !lead) return null;
  mark('classify', 'ok', `asked for a shorter version of the last answer, so what it said was written again in fewer words`);
  let line = lead;
  const condense = answers.llm.condense?.bind(answers.llm);
  if (condense) {
    try {
      const shorter = await timed('answer_gen', 'ok', () => condense(said));
      const checked = shorter ? validator.validateAgainstSaid(shorter, said, last.account) : null;
      if (checked?.ok) {
        line = shorter;
        mark('validate', 'ok');
      } else {
        mark(
          'validate',
          'fallback',
          'the shorter version carried a figure the last answer did not say, so its first sentences were served',
        );
      }
    } catch {
      mark('answer_gen', 'fallback', 'the shorter version could not be written, so the first sentences of the last answer were served');
    }
  }
  return {
    outcome: 'answered',
    answer: { spoken: line, written: line, factualClaims: [], suggestedTalkingPoints: [] },
    clarificationQuestion: null,
    clarificationOptions: [],
    asOf: null,
    intent: state.lastIntent ?? 'customer_briefing',
    tool: null,
    resolvedCustId: last.custId,
    resolvedCustomerName: last.account,
    spans,
    llmCalls: [],
  };
}
