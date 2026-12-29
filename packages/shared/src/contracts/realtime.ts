import type { ToolName } from '../intents';
import type { MessageOutcome } from './api';
import type { SourceLink } from './research';
import type { SourceLocation, TableSourceRef } from './table-sources';
import type { VisitBrief } from './visit-brief';

export const RESEARCH_TOOL = 'LookUpPublished';

export const INDUSTRY_TOOL = 'AskAboutTheTrade';

export const RECOMMEND_TOOL = 'RecommendForAccount';

export const ASK_TOOL = 'AskNudge';

export const VISIT_BRIEF_TOOL = 'PrepareVisitBrief';

export const PAYBACK_TOOL = 'WorkOutPayback';

export const INCUMBENT_TOOL = 'CompareWithIncumbent';

export interface RealtimeToolParam {
  type: 'string' | 'boolean';
  description: string;
  enum?: readonly string[];
}

export interface RealtimeToolSchema {
  name:
    | ToolName
    | typeof RESEARCH_TOOL
    | typeof INDUSTRY_TOOL
    | typeof RECOMMEND_TOOL
    | typeof ASK_TOOL
    | typeof VISIT_BRIEF_TOOL
    | typeof PAYBACK_TOOL
    | typeof INCUMBENT_TOOL;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, RealtimeToolParam>;
    required: string[];
  };
}

export type RealtimeMode = 'openai' | 'fake';

export interface RealtimeSessionConfig {
  model: string;
  transcriptionModel?: string;
  voice: string;
  instructions: string;
  tools: RealtimeToolSchema[];
  turnDetection: 'server_vad';
  // without a pinned language the model infers one per turn, and it is restated in the instructions because the API has no output field
  language: string;
  // the session endpoint refuses anything above 1.5
  speed: number;
}

// the API default reads slowly enough that a rep hears it as hesitation
export const VOICE_SPEED_DEFAULT = 1.05;
export const REALTIME_VOICE_DEFAULT = 'cedar';
// the voice model has no tone setting, so how Nudge should sound is said in its instructions
export const VOICE_TONE =
  'Warm and upbeat, with real expression. Smile as you speak. A friendly, conversational tone that still sounds intelligent and professional. Natural energy and expression, without being theatrical.';
export const VOICE_SPEED_MIN = 0.25;
export const VOICE_SPEED_MAX = 1.5;

// out of range is refused by the session endpoint, so a bad setting would take the whole voice path down
export function voiceSpeed(raw: string | undefined): number {
  const n = Number.parseFloat((raw ?? '').trim());
  if (!Number.isFinite(n)) return VOICE_SPEED_DEFAULT;
  return Math.min(VOICE_SPEED_MAX, Math.max(VOICE_SPEED_MIN, n));
}

export interface RealtimeSessionRequest {
  // the typed conversation's id, which outlives each microphone connection
  conversationId?: string;
  // the conversation on screen, so speaking carries it on and starts no other
  threadId?: string;
  // Explicit model for the retained legacy Realtime session endpoint.
  model?: VoiceModelChoice;
}

// Model identifiers accepted by the voice API; the customer interface uses the default.
export const VOICE_MODEL_CHOICES = ['gpt-realtime-2.1', 'gpt-live-1'] as const;
export type VoiceModelChoice = (typeof VOICE_MODEL_CHOICES)[number];
export const VOICE_MODEL_DEFAULT: VoiceModelChoice = 'gpt-live-1';
// the models a Realtime session can run on, since GPT-Live has its own endpoint, its own events and a session of its own
export const REALTIME_SESSION_MODELS: readonly VoiceModelChoice[] = ['gpt-realtime-2.1'];

// GPT-Live is set up by the server in one request carrying the browser's WebRTC offer, which answers with the session and its SDP answer
export interface LiveSessionRequest {
  sdp: string;
  conversationId?: string;
  threadId?: string;
}

export interface LiveSessionResponse {
  sessionId: string;
  providerSessionId: string;
  sdp: string;
  model: string;
  voice: string;
}

export interface LiveUsageReport {
  sessionId: string;
  seconds: number;
  final: boolean;
}
export interface RealtimeSessionResponse {
  sessionId: string;
  mode: RealtimeMode;
  clientSecret: string | null;
  expiresAt: string | null;
  realtimeUrl: string | null;
  config: RealtimeSessionConfig;
}

// a key for a session that only reads text out in the conversation's voice, so it carries no tools and no instructions the page can see
export interface RealtimeReaderResponse {
  mode: RealtimeMode;
  clientSecret: string | null;
  realtimeUrl: string | null;
}

export interface RealtimeToolCallRequest extends RealtimeSessionRequest {
  sessionId: string;
  callId: string;
  name: string;
  turnId?: string;
  exchangeId?: string;
  arguments: {
    customerName?: string | null;
    category?: string | null;
    focus?: string | null;
    sort?: string | null;
    filter?: string | null;
    view?: string | null;
    productName?: string | null;
    startAt?: string | null;
    period?: string | null;
    byGroup?: boolean;
    itemCode?: string | null;
    invoiceNumber?: string | null;
    itemQuery?: string | null;
    latestInvoice?: boolean;
    itemTotal?: boolean;
    subject?: string | null;
    needs?: string | null;
    site?: string | null;
    specificQuestion?: boolean;
    // since the subject alone cannot say whether they already asked for the published record
    asked?: string | null;
    // up to two more accounts, separated by commas
    otherCustomers?: string | null;
    // set by the browser and never by the model, since a model's own copy of the question can be reworded
    heard?: string | null;
  };
}

type ArgName = keyof RealtimeToolCallRequest['arguments'];

// the satisfies clause will not compile if one is added to the interface above and not here
const ARG_KIND = {
  customerName: 'text',
  category: 'text',
  focus: 'text',
  sort: 'text',
  filter: 'text',
  view: 'text',
  productName: 'text',
  startAt: 'text',
  period: 'text',
  byGroup: 'flag',
  itemCode: 'text',
  invoiceNumber: 'text',
  itemQuery: 'text',
  latestInvoice: 'flag',
  itemTotal: 'flag',
  subject: 'text',
  needs: 'text',
  site: 'text',
  specificQuestion: 'flag',
  asked: 'text',
  otherCustomers: 'text',
  heard: 'text',
} as const satisfies Record<ArgName, 'text' | 'flag'>;

export const REALTIME_ARGS = Object.keys(ARG_KIND) as readonly ArgName[];

export function toolArguments(raw: Record<string, unknown>): RealtimeToolCallRequest['arguments'] {
  const text = (v: unknown): string | null => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : null);
  const flag = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
  const out: Record<string, unknown> = {};
  for (const [name, kind] of Object.entries(ARG_KIND)) out[name] = kind === 'text' ? text(raw[name]) : flag(raw[name]);
  return out as RealtimeToolCallRequest['arguments'];
}

export interface RealtimeDiagnosticsRequest {
  sessionId: string;
  lines: RealtimeDiagnosticLine[];
}

export interface RealtimeDiagnosticLine {
  at: string;
  level: 'debug' | 'info' | 'warn' | 'error';
  scope: string;
  message: string;
  // whatever the line carried, already free of audio and of anything the rep said
  data?: unknown;
}

export const DIAGNOSTICS_MAX_LINES = 100;

export interface RealtimeUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  // Cached tokens remain included in the text/audio totals and in the rate limit.
  cachedInputTokens: number;
  cachedInputTextTokens?: number;
  cachedInputAudioTokens?: number;
  inputImageTokens?: number;
  cachedInputImageTokens?: number;
  audioSeconds?: number;
  inputTextTokens: number;
  inputAudioTokens: number;
  outputTextTokens: number;
  outputAudioTokens: number;
}

export interface RealtimeRateLimit {
  name: string;
  limit: number;
  remaining: number;
  resetSeconds: number;
}

export interface RealtimeTurnReport {
  turnId: string;
  purpose?: 'heads_up' | 'transcription';
  // absent from a browser older than it
  exchangeId?: string;
  sessionId: string;
  model: string | null;
  startedAt: number;
  endedAt: number;
  status: string;
  failure: string | null;
  heard: string | null;
  phantomHeard?: number;
  said: string | null;
  toolCalls: { callId: string; name: string }[];
  usage: RealtimeUsage | null;
  firstTextMs: number | null;
  firstAudioMs: number | null;
  textDeltas: number;
  audioDeltas: number;
  rateLimits: RealtimeRateLimit[];
}

export function turnWasSilent(turn: Pick<RealtimeTurnReport, 'textDeltas' | 'toolCalls'>): boolean {
  return turn.textDeltas === 0 && turn.toolCalls.length === 0;
}

export interface RealtimeUsageManifest {
  turnIds: string[];
  transcriptionIds: string[];
  final: boolean;
}

// the conversation fields are taken only by a server that no longer knows the session, and only when the conversation is the caller's own
export interface RealtimeTranscriptRequest extends RealtimeSessionRequest {
  sessionId: string;
  role: 'user' | 'assistant';
  text: string;
  source: 'speech_recognition' | 'typed' | 'tts' | 'realtime_model' | 'on_screen';
  // kept apart from the text, which the figure check reads, and joined to it only where the line is saved to the conversation
  sources?: SourceLink[];
  basis?: string | null;
}

// the conversation the spoken lines are saved to, null until the rep has said something
export interface RealtimeTranscriptAck {
  ok: true;
  threadId: string | null;
}

export interface RealtimeToolCallResult {
  // shown by the client, never sent to the voice model
  chart?: import('./answer-chart').AnswerChart;
  availableChart?: import('./answer-chart').AnswerChart;
  sourceLocation?: SourceLocation;
  tableSources?: TableSourceRef[];
  threadId?: string;
  // the turn a thumbs up or down on the line said over this result rates, kept from the model
  correlationId?: string;
  clarificationOptions?: string[];
  // full choices stay on screen; the voice model receives only the numbered page in spoken
  spokenChoicePage?: boolean;
  callId: string;
  ok: boolean;
  outcome: MessageOutcome;
  spoken: string;
  written: string;
  // each entry "Label: value" or one whole sentence, exactly as it must be said, since handed the figures as a paragraph the model recomposes them
  figures: string[];
  asOf: string | null;
  // true when access was refused, where the model must not disclose that the data exists
  refused: boolean;
  // what this result does NOT contain, since voice has no classifier
  notCovered?: string[];
  // since a capped list reads as the whole answer and gets extended from the model's own knowledge
  partial?: string;
  // shown on screen under the spoken answer and never handed to the model
  onScreen?: string;
  // the visit brief's page, drawn on the spoken line it was said on and never handed to the model
  brief?: VisitBrief;
  // a trade answer's basis line on its own, since the spoken model says it searched the web only when it did
  basis?: string;
}

// worded as an instruction because the model reads it, and the rep never does
export function partialNotice(shown: number, total: number, what: string, startAt = 1, nextStartAt: number | null = null): string {
  const last = startAt + shown - 1;
  const held = startAt === 1 ? `the first ${shown} of ${total} ${what}` : `${what} ${startAt} to ${last} of ${total}`;
  const more =
    nextStartAt === null
      ? 'That is the last of them, so there is nothing further to fetch.'
      : `Offer to go on, and when they say yes call this tool again with startAt set to ${nextStartAt}.`;
  return `This result holds ${held}. The ${what} outside that range are NOT in it. Say which ones you have. ${more} Never name or describe one that is not listed here.`;
}

// since telling the model the rest were not in it gets read out as "I can't name the rest"
export function topNotice(shown: number, total: number, what: string): string {
  return `These are the top ${shown} of ${total} ${what}, and the top ${shown} is all this tool gives. Say them as the top ${shown} of the ${total} and stop there, since the top ${shown} is the whole answer.`;
}

// a ranked pick with nothing left to fetch, worded so the model ends on the last pick, since told "say them as the top 3 of 4" it closes by announcing the list
export function rankedNotice(shown: number): string {
  return (
    `These ${shown} were picked as the ones to raise, and they are the whole answer. ` +
    `Give these ${shown} and end the answer on the last of them. ` +
    `Never say how many there are in all, never call them the top of a list, and never add a line about what this result holds or what this tool gives.`
  );
}

// carrying no figure of its own, since a total that no tool read is the invention this exists to prevent
export function cappedNotice(what: string): string {
  // the ending is given as words to say, since told only what not to name the model ends by announcing what it can't name
  return (
    `This result holds only the leading ${what}. Others exist and are NOT in it, and how many was never counted. ` +
    `Say the ones listed as the leading ${what}, which already tells the rep there are more, and end the answer there. ` +
    `Never give a total, never name or describe one that is not listed, and never add a line about what you can't name.`
  );
}

export type RealtimeState =
  | 'idle'
  | 'requesting_permission'
  | 'connecting'
  | 'listening'
  | 'model_speaking'
  | 'tool_running'
  | 'waiting_clarify'
  | 'degraded_text'
  | 'permission_blocked'
  | 'error';

export type RealtimeEvent =
  | { type: 'START' }
  | { type: 'PERMISSION_GRANTED' }
  | { type: 'PERMISSION_DENIED' }
  | { type: 'CONNECTED' }
  | { type: 'USER_SPEECH' }
  | { type: 'MODEL_SPEAKING' }
  | { type: 'MODEL_DONE' }
  | { type: 'TOOL_CALL' }
  | { type: 'TOOL_RESULT' }
  | { type: 'CLARIFY' }
  | { type: 'FALLBACK_TEXT' }
  | { type: 'RECONNECT' }
  | { type: 'ERROR'; message: string }
  | { type: 'STOP' };

// what a recogniser emits when it is handed silence
const PHANTOM_UTTERANCES = new Set([
  'you',
  'thank you',
  'thankyou',
  'thanks',
  'thanks for watching',
  'thank you for watching',
  'thank you very much',
  'thank you so much',
]);

// yes, no, more and an account name all carry meaning, so only what can never be an answer to anything is dropped
export function isPhantomTranscript(text: string): boolean {
  const bare = text
    .toLowerCase()
    .replace(/[.,!?;:'"\u2026\s]+/g, ' ')
    .trim();
  if (bare.length === 0) return true;
  return PHANTOM_UTTERANCES.has(bare);
}

export interface ToolFailure {
  spoken: string;
  worthRetrying: boolean;
}

export function toolCallFailure(status: number | null): ToolFailure {
  if (status === 401 || status === 403) {
    return {
      spoken: 'Your session has ended, so I cannot reach your data. Sign in again and ask me one more time.',
      worthRetrying: false,
    };
  }
  if (status !== null && status >= 500) {
    return { spoken: 'I could not reach your data just then. Ask me again in a moment.', worthRetrying: true };
  }
  if (status === 429) {
    return { spoken: 'I am being asked for more than I can fetch at once. Give it a few seconds and ask again.', worthRetrying: true };
  }
  return { spoken: 'Something went wrong on my side and I could not look that up.', worthRetrying: false };
}
