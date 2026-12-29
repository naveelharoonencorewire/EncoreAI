import type { StageSpan } from './telemetry';
import type { GeneratedAnswer } from './whisper';

export const LIVE_TRANSCRIPT_MAX_LENGTH = 4000;

export type MessageOutcome =
  | 'stopped'
  | 'answered'
  | 'clarify'
  | 'refused'
  | 'unsupported'
  | 'not_found'
  | 'partial'
  // the question was fine and the answer is unknown for now, so an outage can be spoken and never surfaces as a 500
  | 'error';

export interface MessageRequest {
  // only the newest typed question still in the thread can be replaced
  editMessageId?: string;
  sessionId: string;
  threadId?: string;
  text: string;
  // chosen by the browser so it can ask what a slow answer is doing before the answer is back
  requestId?: string;
  accountMentions?: AccountMention[];
  // the cust id of the account open in the Accounts list, the account in play for a question that names none
  accountInView?: number;
  timeZone?: string;
  // the rep said it and a voice model wrote it down, as GPT-Live hands a question on, so a name is matched as heard and not only as spelt
  spoken?: boolean;
  // pressed as a button for the one account mentioned, so it is answered as that ask with no model reading the words
  direct?: typeof VISIT_BRIEF_DIRECT;
  // the owned GPT-Live session whose trace includes this delegated question
  liveSessionId?: string;
}

export const VISIT_BRIEF_DIRECT = 'visit_brief' as const;

// positions refer to the question as typed, before trimming or any other change
export interface AccountMention {
  custId: number;
  start: number;
  end: number;
}

export interface AccountSuggestion extends AccountListing {
  custId: number;
}

export interface MessageResponse {
  userMessageId?: string;
  messageId?: string;
  threadId: string;
  outcome: MessageOutcome;
  answer: GeneratedAnswer | null;
  clarificationQuestion: string | null;
  clarificationOptions: string[];
  dataAsOf: string | null;
  spans: StageSpan[];
  correlationId: string;
}

export interface ThreadMessage {
  supersededBy?: string;
  supersededAt?: string;
  id: string;
  role: 'user' | 'assistant';
  text: string;
  answer: GeneratedAnswer | null;
  outcome: MessageOutcome | null;
  dataAsOf: string | null;
  at: string;
  via?: 'voice';
  // a voice line shown on screen and never said aloud, such as an answer the model stayed silent on
  unspoken?: true;
}

export interface Thread {
  editableMessageId?: string;
  id: string;
  // the only thing that decides who may read this back
  userId: string;
  sessionId: string;
  title: string;
  createdAt: string;
  messages: ThreadMessage[];
}

export interface ThreadSummary {
  id: string;
  title: string;
  createdAt: string;
  messageCount: number;
}

// how many conversations the rep holds at each other distributor, since the list shows one distributor at a time
export interface ThreadsElsewhere {
  entityId: number;
  conversations: number;
}

// never a figure, since every number still has to come from a tool
export interface AccountListing {
  name: string;
  accountNumber: string | null;
  customerType: string | null;
}

export interface AccountBook {
  accounts: AccountListing[];
  total: number;
  capped: boolean;
}

export const ACCOUNT_BOOK_MAX = 2000;

export const ACCOUNT_SEARCH_PAGE_SIZE = 50;
export const ACCOUNT_SEARCH_QUERY_MAX = 120;

// every listing carries Nudge figures, the search never offers an account it cannot answer about
export interface AccountSearchListing extends AccountListing {
  id: string;
}

export interface AccountSearchResponse {
  accounts: AccountSearchListing[];
  totalAccounts: number;
  nextOffset: number | null;
}

export const CLARIFY_MAX = 6;

export const CLARIFY_MAX_SPOKEN = 3;

export function clarifyQuestion(options: readonly string[], total: number): string {
  if (options.length === 0 || total > options.length) {
    return `${total} of your accounts match that. Give me more of the name and I'll narrow it down.`;
  }
  if (options.length === 1) return `Did you mean ${options[0]}?`;
  return `Which one - ${options.join(' or ')}?`;
}
