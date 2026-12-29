import { NEEDS_AN_ACCOUNT } from '@nudge/shared';
import type {
  Classification,
  CustomerRef,
  FollowUp,
  GeneratedAnswer,
  IntentName,
  MessageOutcome,
  PermissionScope,
  StageSpan,
  ToolName,
} from '@nudge/shared';
import type { LlmCall } from '../common/llm-call-log';

// a reply made with no model and no tool to the rep's words alone, so it is logged as itself and never as the turn before
export const CONVERSATION = 'conversation' as const;

export type AnsweredIntent = IntentName | typeof CONVERSATION;

export interface PipelineResult {
  answeredQuestion?: string;
  outcome: MessageOutcome;
  answer: GeneratedAnswer | null;
  clarificationQuestion: string | null;
  clarificationOptions: string[];
  asOf: string | null;
  intent: AnsweredIntent;
  tool: ToolName | null;
  resolvedCustId: number | null;
  resolvedCustomerName: string | null;
  spans: StageSpan[];
  llmCalls: LlmCall[];
  backgroundLlmCalls?: Promise<LlmCall[]>;
  listNotice?: string | null;
  onScreen?: string | null;
  // views the rep did not name, run because they asked for more, so one more goes under it and the rest are offered as views not yet asked for
  deeper?: boolean;
  // every view going deeper had not given at the start of the turn, in its order, so one that holds nothing can give way to the next
  unread?: FollowUp[];
  // the stopped-buying view's own sentence when going deeper read it empty, since nothing gone quiet is good news and the answer in its place says so
  nothingStopped?: string;
}

// an answer about one account names it, so the screen can offer the visit brief for that account without guessing from the words
export function withAccount(r: PipelineResult, customer?: CustomerRef | null): PipelineResult {
  if (r.outcome !== 'answered' || !r.answer || r.answer.brief || !r.resolvedCustomerName || r.resolvedCustId === null) return r;
  if (r.intent === CONVERSATION || !NEEDS_AN_ACCOUNT.has(r.intent)) return r;
  const accountNumber = customer?.custId === r.resolvedCustId ? customer.accountNumber : null;
  const account = { custId: r.resolvedCustId, name: r.resolvedCustomerName, ...(accountNumber ? { accountNumber } : {}) };
  return { ...r, answer: { ...r.answer, account } };
}

// a button pressed for one account, taken as its ask with no model reading the words
export interface DirectAsk {
  ask: FollowUp;
  account: string;
}

export interface VoiceTurn {
  live?: boolean;
  // the offer GPT Live ended its last answer on, read from what it said, when the rep's reply is a bare yes
  liveOffer?: string;
  // absent for the catch-all spoken tool, whose question the classifier reads the way it reads a typed one
  hint?: Classification;
  compared?: string[];
  startAt?: number | null;
  asked?: string;
  called?: string;
  // the browser's transcript of the rep, absent when only the model's own copy of the question came
  heard?: string;
  // what the rep said or the model's copy of it, for the record of the conversation, without the subject a published lookup puts beside it
  said?: string;
}

// the words a rule may overrule the spoken model on: the typed text, the transcript out loud, and nothing when only the model's copy came
export function repWords(text: string, voice?: VoiceTurn): string {
  if (!voice) return text;
  if (!voice.heard) return '';
  return text.startsWith(voice.heard) ? voice.heard : text;
}

export type Execute = (
  sessionId: string,
  scope: PermissionScope,
  text: string,
  correlationId: string,
  spans: StageSpan[],
  threadId?: string,
  voice?: VoiceTurn,
  stacking?: boolean,
) => Promise<PipelineResult>;
