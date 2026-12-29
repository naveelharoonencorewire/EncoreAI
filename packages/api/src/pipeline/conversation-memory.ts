import {
  accountsNoted,
  describeFollowUp,
  incentiveLookupOption,
  jobFromReading,
  jobKey,
  jobFor,
  noteDue,
  noteTurns,
  savingSourceOption,
  topicFor,
  unplacedInWords,
  withJobFacts,
  withoutFigureSentences,
  withTurnNote,
} from '@nudge/shared';
import type { ConversationState, IncentiveLookup, IntentName, JobFacts, SavingSource } from '@nudge/shared';
import type { LlmProvider } from '../llm/llm.provider';
import { CONVERSATION } from './pipeline-result';
import type { PipelineResult } from './pipeline-result';

// in the router's words, where the topic a follow-up offer uses would read as Nudge talking about itself
const KIND_OF_ANSWER: Partial<Record<IntentName, string>> = {
  research: 'what is published about them',
  industry_knowledge: 'general trade knowledge',
  portfolio: 'a view across all their accounts',
};

function kindOf(result: PipelineResult, state: ConversationState): string {
  const account = result.resolvedCustomerName ? ` for ${result.resolvedCustomerName}` : '';
  if (result.outcome === 'error') return 'could not reach the data';
  if (result.outcome === 'clarify') return `asked "${result.clarificationQuestion ?? 'what they meant'}"`;
  if (result.outcome === 'refused') return 'declined, since that account is not theirs to see';
  if (result.outcome === 'unsupported') return 'said it cannot help with that';
  if (result.intent === CONVERSATION) return 'a reply in passing, with nothing from their data';
  const turn = state.turnNo ?? 0;
  const views =
    result.resolvedCustId !== null ? (state.served?.[result.resolvedCustId] ?? []).filter((s) => s.turn === turn && !s.empty) : [];
  const topics = [...new Set(views.map((s) => describeFollowUp(s.view)).filter((t): t is string => Boolean(t)))];
  const topic =
    topics.length > 0
      ? topics.join(' and ')
      : (KIND_OF_ANSWER[result.intent] ?? topicFor(result.intent) ?? result.intent.replace(/_/g, ' '));
  return result.outcome === 'not_found' ? `found nothing on ${topic}${account}` : `${topic}${account}`;
}

export function rememberTurn(state: ConversationState, asked: string, result: PipelineResult): void {
  const said = result.answer?.spoken || result.answer?.written || result.clarificationQuestion || '';
  withTurnNote(state, {
    turn: state.turnNo ?? 0,
    asked,
    ...(result.answeredQuestion && result.answeredQuestion !== asked ? { answeredQuestion: result.answeredQuestion } : {}),
    ...(result.outcome === 'answered' && result.intent !== CONVERSATION ? { answeredIntent: result.intent } : {}),
    got: kindOf(result, state),
    custId: result.resolvedCustId,
    account: result.resolvedCustomerName,
    said,
  });
}

type Asked = 'saving_source' | 'incentive_lookup' | null;

// a choice counts only as the reply to the question that asks it, since the reading can take a web-researched answer earlier on for a choice of the web
function choicesAsked(facts: JobFacts, asked: Asked): JobFacts {
  const { savingSource, incentiveLookup, ...rest } = facts;
  return {
    ...rest,
    ...(savingSource && asked === 'saving_source' ? { savingSource } : {}),
    ...(incentiveLookup && asked === 'incentive_lookup' ? { incentiveLookup } : {}),
  };
}

// read again with this turn's words in, since a fact said since the last note is not held until the next one is written
export async function jobNow(
  llm: LlmProvider,
  state: ConversationState,
  custId: number,
  words: string,
  asked: Asked = null,
): Promise<JobFacts | null> {
  const held = jobFor(state, custId);
  if (!llm.memoryNote) return held;
  const turns = [...noteTurns(state), { rep: words, nudge: '' }];
  const readOnce = async (): Promise<JobFacts | null> => {
    const reading = await llm.memoryNote!({ previous: state.memoryNote?.text ?? null, turns, job: held });
    if (typeof reading === 'string') return null;
    const read = jobFromReading(
      reading.job,
      turns.map((t) => t.rep),
      state.turnNo ?? 0,
    );
    return read ? choicesAsked(read, asked) : null;
  };
  let facts = await readOnce();
  // the reading now and then leaves out an amount the rep has just said, which the rep would then be asked for again, so it is taken once more
  const left = (f: JobFacts | null) => unplacedInWords(words, withJobFacts(held, f ?? { turn: state.turnNo ?? 0 }));
  if (left(facts) > 0) {
    const again = await readOnce().catch(() => null);
    if (again && left(again) < left(facts)) facts = again;
  }
  if (!facts) return held;
  const key = jobKey(custId);
  const all = state.jobFacts ?? {};
  state.jobFacts = { ...all, [key]: withJobFacts(all[key], facts) };
  return jobFor(state, custId);
}

// the reply to where the saving should come from: the button's label needs no reading, and other words are read with the job (D-274)
export async function savingSourceChosen(
  llm: LlmProvider,
  state: ConversationState,
  custId: number,
  said: string,
): Promise<SavingSource | null> {
  const picked = savingSourceOption(said);
  if (picked) {
    const key = jobKey(custId);
    const all = state.jobFacts ?? {};
    state.jobFacts = { ...all, [key]: { ...(all[key] ?? { turn: state.turnNo ?? 0 }), savingSource: picked } };
    return picked;
  }
  const before = jobFor(state, custId)?.savingSource;
  const job = await jobNow(llm, state, custId, said, 'saving_source').catch(() => null);
  return job?.savingSource && job.savingSource !== before ? job.savingSource : null;
}

// the reply to the offer to look up incentives, read the same way: Yes or No needs no reading, and other words are read with the job
export async function incentiveLookupChosen(
  llm: LlmProvider,
  state: ConversationState,
  custId: number,
  said: string,
): Promise<IncentiveLookup | null> {
  const picked = incentiveLookupOption(said);
  if (picked) {
    const key = jobKey(custId);
    const all = state.jobFacts ?? {};
    state.jobFacts = { ...all, [key]: { ...(all[key] ?? { turn: state.turnNo ?? 0 }), incentiveLookup: picked } };
    return picked;
  }
  const before = jobFor(state, custId)?.incentiveLookup;
  const job = await jobNow(llm, state, custId, said, 'incentive_lookup').catch(() => null);
  return job?.incentiveLookup && job.incentiveLookup !== before ? job.incentiveLookup : null;
}

// a list or briefing held from an earlier turn is not what a bare "more" means once another answer has come between them
export function dropHeldPages(state: ConversationState, spoken = false): void {
  // the spoken model reads a ranking on by asking for its next rows, and the page held keeps the type and groups that cut it
  if (!spoken && state.pendingBook && state.pendingBook.turn !== state.turnNo) state.pendingBook = null;
  if (state.pendingPage && state.pendingPage.turn !== state.turnNo) state.pendingPage = null;
}

// runs after the answer has gone, and a note that fails or comes back empty leaves the last one standing
export async function refreshNote(llm: LlmProvider, state: ConversationState): Promise<boolean> {
  if (!llm.memoryNote || !noteDue(state)) return false;
  const notes = state.turnNotes ?? [];
  const latest = notes[notes.length - 1];
  const turns = noteTurns(state);
  const reading = await llm.memoryNote({ previous: state.memoryNote?.text ?? null, turns, job: jobFor(state, latest.custId) });
  const { note: raw, job } = typeof reading === 'string' ? { note: reading, job: null } : reading;
  // kept under the account the latest turn was about, so a job described before any account is named waits under NO_ACCOUNT_KEY
  const read = jobFromReading(
    job,
    turns.map((t) => t.rep),
    latest.turn,
  );
  const facts = read ? choicesAsked(read, null) : null;
  if (facts) {
    const key = jobKey(latest.custId);
    const held = state.jobFacts ?? {};
    state.jobFacts = { ...held, [key]: withJobFacts(held[key], facts) };
  }
  const text = withoutFigureSentences(raw, accountsNoted(state));
  if (!text) return false;
  state.memoryNote = { text, turn: latest.turn, custId: latest.custId };
  return true;
}
