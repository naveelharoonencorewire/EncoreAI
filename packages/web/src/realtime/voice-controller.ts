import {
  initialRealtimeState,
  isSessionLive,
  HEADS_UP_RETRIES,
  HEADS_UP_RETRY_MS,
  HEADS_UP_SCHEDULE,
  headsUpKind,
  headsUpLine,
  isStopCommand,
  lookingUpWith,
  looksLikeEcho,
  OUTSIDE_SCOPE,
  ASK_TOOL,
  realtimeReducer,
  SLOW_SEARCH_MS,
  SLOW_SEARCH_NOTE,
  splitBasis,
  splitSources,
  spokenAccountNameKey,
  normaliseSpokenAccountNumbers,
  normaliseSpokenSalesQuestion,
  toolArguments,
  toolCallFailure,
  withoutLongDashes,
  isAnswerChart,
  LIVE_TRANSCRIPT_MAX_LENGTH,
  requestsChart,
  asksToSchedule,
  asksToStart,
  asksWhatYouCanDo,
  VISUAL_OFFER,
} from '@nudge/shared';
import type {
  GeneratedAnswer,
  RealtimeEvent,
  RealtimeMode,
  RealtimeSessionResponse,
  RealtimeSessionRequest,
  RealtimeState,
  RealtimeToolCallRequest,
  RealtimeToolCallResult,
  RealtimeTranscriptRequest,
  SourceLink,
  SourceLocation,
  TableSourceRef,
  VisitBrief,
  AnswerChart,
  CalendarDraft,
  VoiceModelChoice,
} from '@nudge/shared';
import { callTool, createSession, endSession, logDiagnostics, logTranscript, reportTurn, ToolCallFailed } from './realtime-api';
import { connectOpenAiRealtime } from './openai-transport';
import type { OpenAiRealtimeHandle } from './openai-transport';
import { connectLive, fitForLive } from './live-connection';
import type { LiveConnection } from './live-connection';
import { LiveHeadsUp } from './live-heads-up';
import { getMessageProgress, saveLiveTranscript, sendMessage, voiceHeaders } from '../api';
import { newRequestId } from '../progress';
import { cancelSpeech, speak } from './speech';
import { voicePreferences } from '../voice-preferences';
import type { VoicePreferences } from '../voice-preferences';
import { validateSpeech } from './speech-validation';
import { log } from '../log';
import { monitorMicrophone, requestMicrophone } from '../microphone';
import { VoiceChime } from './voice-chime';

const vlog = log.scope('voice');

// GPT-Live sends words with no end-of-turn marker, so the rep's words close when Live starts to answer or a question is handed off,
// and only a long silence closes them otherwise, since a short pause mid-sentence would cut a name in half
const LIVE_HEARD_GAP_MS = 4000;
const LIVE_SAID_GAP_MS = 1500;
const LIVE_BACKCHANNEL = /^(?:m+m+|mm[\s-]?hmm|uh[\s-]?huh|okay|ok|sure|right|yeah|go on|go ahead|i['’]?m listening)[\s,.!?]*$/i;
// Live sometimes hands off words that already went to the pipeline, and an answer this fresh is reused rather than asked again
const LIVE_REUSE_MS = 20_000;
// a handoff can come before the words it was asked in, so it waits this long for them before taking the last question as its own
const LIVE_HANDOFF_WORDS_WAIT_MS = 2500;
// while a handoff waits, the words close after this short a pause, since Live has already decided the rep finished
const LIVE_WAITING_GAP_MS = 600;
// GPT-Live bills every connected second, silence included, so a session nobody is using is closed rather than left running in an open tab
export const LIVE_IDLE_STOP_MS = 60_000;
export const LIVE_IDLE_NOTICE = 'Voice stopped after a minute without conversation. Tap the mic to start again.';

interface LiveFlight {
  question: string;
  // the hand-off this answer closes, and any others that asked the same thing while it ran
  id: string | null;
  also: string[];
}

// an answer on screen that Live is saying now, and the words it has said for it so far
interface LiveReport {
  key: string;
  threadId?: string;
  messageId?: string;
  said: string;
  // how much of it the server already holds, so a pause saves only when there is more
  saved?: number;
  // runs until Live's first words, so an answer Live never says falls back to the written one
  waiting?: ReturnType<typeof setTimeout>;
}

// Live usually starts within a second or two; past this the answer is shown written instead
const LIVE_WORDS_WAIT_MS = 8_000;

const AFFIRMATIVE = /\b(yes|yeah|yep|yup|correct|right|exactly|sure|that one|that's it)\b/i;

// a spoken reply to "Did you mean …?" becomes the option itself, as a tap on its button would send, so the pipeline can take it
export function replyToClarification(reply: string, options: readonly string[]): string {
  const numberName = spokenAccountNameKey(reply);
  if (numberName && options.filter((o) => spokenAccountNameKey(o.replace(/\s*\([^)]*\)\s*$/, '')) === numberName).length > 1) return reply;
  const said = reply.toLowerCase();
  const named = options.find((o) => said.includes(o.replace(/\s*\([^)]*\)\s*$/, '').toLowerCase()));
  if (named) return named;
  if (options.length === 1 && AFFIRMATIVE.test(reply)) return options[0];
  return reply;
}

const LIVE_START_FAILED = 'Voice could not start. Try again, or type your question instead.';

export interface VoiceLine {
  chart?: AnswerChart;
  availableChart?: AnswerChart;
  schedule?: CalendarDraft;
  tableSources?: TableSourceRef[];
  sourceLocation?: SourceLocation;
  options?: string[];
  role: 'user' | 'assistant';
  text: string;
  asOf?: string | null;
  sources?: SourceLink[];
  basis?: string | null;
  unspoken?: true;
  correlationId?: string;
  brief?: VisitBrief;
  account?: GeneratedAnswer['account'];
  // set on an answer Live is handed to say, so the words it says can be shown in that answer's bubble
  liveKey?: string;
  messageId?: string;
}

export interface VoiceStatus {
  inputPending?: boolean;
  inputMode?: VoicePreferences['inputMode'];
  holding?: boolean;
  state: RealtimeState;
  hint: string;
  mode: RealtimeMode | null;
  muted?: boolean;
  lookingUp?: string | null;
  lookingSlow?: boolean;
  // The connected model is retained for diagnostics.
  model?: string | null;
}

const MUTED_HINT = "Muted - Nudge can't hear you. Tap Unmute to talk to him";
export const VOICE_DID_NOT_COME_THROUGH = "That answer didn't come through out loud, so it's on screen.";
export const VOICE_NOT_AVAILABLE = "Voice isn't available right now. You can type your question instead.";

export interface VoiceCallbacks {
  onLine: (line: VoiceLine) => void;
  onStatus: (status: VoiceStatus) => void;
  // fired repeatedly with the growing text, then once with '' when the turn ends
  onPartial: (text: string) => void;
  onAssistantPartial: (text: string) => void;
  // the words Live has said so far for an answer already on screen, keyed to that answer's line
  onSaid?: (liveKey: string, transcript: string) => void;
  // Live never said the answer, so its line shows the written answer
  onUnsaid?: (liveKey: string) => void;
  // the conversation the spoken lines are saved to, which the next session carries on through the conversation it is handed
  onThread?: (threadId: string) => void;
}

// Chrome's own end-of-speech detection would cut you off at the first comma
const END_OF_TURN_MS = 1400;

// recognition lags the audio, so without a grace window Nudge's own tail is answered as a new question
const ECHO_GRACE_MS = 1500;
const HEARD_WAIT_MS = 1500;
// a second drop sooner than this after reconnecting means the network will not hold a session
const RECONNECT_GAP_MS = 30000;

const HINTS: Record<RealtimeState, string> = {
  idle: 'Voice off',
  requesting_permission: 'Asking for the microphone...',
  connecting: 'Connecting the voice session...',
  listening: 'Listening - speak, or type and press Say',
  model_speaking: 'Speaking - say "stop", talk over him, or tap to interrupt',
  tool_running: 'Looking that up...',
  waiting_clarify: 'Waiting on your answer',
  degraded_text: 'Voice unavailable - using text',
  permission_blocked: 'Microphone blocked - using text',
  error: 'Voice error - you can retry or use text',
};

export class VoiceController {
  private readonly chime = new VoiceChime();
  private state: RealtimeState = initialRealtimeState;
  private mode: RealtimeMode | null = null;
  private session: RealtimeSessionResponse | null = null;
  private openai: OpenAiRealtimeHandle | null = null;
  private recognition: SpeechLike | null = null;
  private recRunning = false;
  private connected = false;
  private speakingText: string | null = null;
  private echoGuardText: string | null = null;
  private echoGuardUntil = 0;
  private finalText = '';
  // held because the transcription can land either side of a tool call
  private lastHeard = '';
  private silenceTimer: number | null = null;
  private callSeq = 0;
  private recSeq = 0;
  private pendingSources: SourceLink[] | undefined;
  private pendingTableSources: TableSourceRef[] = [];
  private pendingSourceLocation: SourceLocation | undefined;
  private pendingChart: AnswerChart | undefined;
  private pendingAvailableChart: AnswerChart | undefined;
  // the lookup the next line answers, for its thumbs, and none after a question back as on a typed reply
  private pendingCorrelationId: string | undefined;
  // a visit brief goes on the line that says its short version, as it is saved
  private pendingBrief: VisitBrief | undefined;

  private pendingBasis: string | null = null;
  private pendingOnScreen: string[] = [];
  private lookingUp: string | null = null;
  private lookingSlow = false;
  private lookingTimer: number | null = null;
  // the lookups running now, by tool, and the heads-ups said over them; one pair of heads-ups covers them all
  private runningLookups: string[] = [];
  private headsUpTimers: ReturnType<typeof setTimeout>[] = [];
  private headsUpsSaid = 0;
  private headsUpHushed = false;
  // counts the waits that got heads-ups, so the wording rotates from one search to the next
  private headsUpRound = 0;
  private unspokenTimer: ReturnType<typeof setTimeout> | null = null;
  // every answer of the response the model has yet to say, since two lookups in one response each bring one
  private unspoken: string[] = [];
  private muted = false;
  private inputPreferences = voicePreferences();
  private holding = false;
  private inputPending = false;
  private awaitingFakeFinal = false;
  private stream: MediaStream | null = null;
  private clarificationOptions: string[] = [];
  private stopMicrophoneMonitor: (() => void) | null = null;
  // GPT-Live: the connection, the session it was opened as, and the words since the last question went to the pipeline
  private live: LiveConnection | null = null;
  private liveSessionId: string | null = null;
  private liveModel: string | null = null;
  private liveHeard = '';
  private liveAsked: string[] = [];
  private lastLiveAsked = '';
  // the last question went to the pipeline without a handoff, so Live handing it off too brings no words of its own
  private liveUnclaimed = false;
  // handoffs that came before the words they were asked in, waiting for those words
  private liveWordsWait: { ids: string[]; timer: ReturnType<typeof setTimeout> } | null = null;
  private liveSaid = '';
  private liveSaidAt = 0;
  private liveHeardTimer: ReturnType<typeof setTimeout> | null = null;
  private liveSaidTimer: ReturnType<typeof setTimeout> | null = null;
  private liveIdleTimer: ReturnType<typeof setTimeout> | null = null;
  // an answer is already on screen in full, so nothing Live says is written again until the rep speaks
  private liveQuiet = false;
  private liveAnswering = 0;
  // the options of a question Nudge asked the rep, until their reply has gone to the pipeline
  private liveClarify: string[] | null = null;
  private liveVisualOffered = false;
  private liveInFlight: LiveFlight | null = null;
  private readonly liveHeadsUp = new LiveHeadsUp();
  private liveHeadsUpTimer: ReturnType<typeof setTimeout> | undefined;
  private liveHeadsUpCheck: AbortController | undefined;
  private liveLast: { question: string; said: string; at: number } | null = null;
  // the answer Live is saying, which keeps its words until the rep really cuts in, the next answer starts or voice stops
  private liveReport: LiveReport | null = null;
  // the save of Live's words for the last answer, which the next question waits for, since a yes to an offer Live made is read from them
  private liveSaving: Promise<void> | null = null;
  private liveReportSeq = 0;

  constructor(
    private readonly token: string,
    private readonly cb: VoiceCallbacks,
    private readonly conversation: () => RealtimeSessionRequest = () => ({}),
    private readonly model?: VoiceModelChoice,
  ) {}

  // Only the offline simulator uses this legacy session path in the interface.
  private sessionRequest(): RealtimeSessionRequest {
    const { model } = this.inputPreferences;
    return { ...this.conversation(), ...(model ? { model } : {}) };
  }

  getState(): RealtimeState {
    return this.state;
  }

  isMuted(): boolean {
    return this.muted;
  }

  private status(): VoiceStatus {
    const live = isSessionLive(this.state);
    return {
      state: this.state,
      hint:
        this.inputPreferences.inputMode === 'push-to-talk' && live && ['listening', 'waiting_clarify'].includes(this.state)
          ? this.holding
            ? 'Listening: release to send, or slide outside to cancel'
            : this.inputPending
              ? 'Checking what you said…'
              : 'Hold the microphone to talk'
          : this.muted && live
            ? MUTED_HINT
            : this.hintFor(this.state),
      inputMode: this.inputPreferences.inputMode,
      holding: this.holding,
      inputPending: this.inputPending,
      mode: this.mode,
      muted: this.muted && live,
      lookingUp: this.state === 'tool_running' ? this.lookingUp : null,
      lookingSlow: this.state === 'tool_running' && this.lookingSlow,
      model: live ? (this.session?.config?.model ?? this.liveModel ?? null) : null,
    };
  }

  private dispatch(event: RealtimeEvent): void {
    this.state = realtimeReducer(this.state, event);
    switch (event.type) {
      case 'CONNECTED':
        if (this.state === 'listening' && (this.stream || this.recRunning)) this.chime.ready();
        break;
      case 'STOP':
      case 'FALLBACK_TEXT':
      case 'ERROR':
      case 'PERMISSION_DENIED':
        this.chime.finish();
        break;
    }
    this.cb.onStatus(this.status());
  }

  // a disabled track sends silence, so nothing in the room reaches the turn detection
  setMuted(on: boolean): void {
    if (this.inputPreferences.inputMode === 'push-to-talk') return;
    if (on === this.muted || (on && !isSessionLive(this.state))) return;
    this.muted = on;
    for (const track of this.stream?.getAudioTracks() ?? []) track.enabled = !on;
    if (on) this.endTurn();
    vlog.info(on ? 'muted' : 'unmuted', { state: this.state });
    this.cb.onStatus(this.status());
  }

  beginPushToTalk(): void {
    if (this.inputPreferences.inputMode !== 'push-to-talk' || !isSessionLive(this.state) || this.holding || this.inputPending) return;
    if (this.mode === 'openai' && !this.openai?.beginPushToTalk()) return;
    this.holding = true;
    this.interrupt();
    if (this.mode === 'fake') {
      this.endTurn();
      this.armRecognition();
    }
    this.cb.onStatus(this.status());
  }

  endPushToTalk(cancelled = false): void {
    if (this.inputPreferences.inputMode !== 'push-to-talk') return;
    this.openai?.endPushToTalk(cancelled);
    if (!this.holding) return;
    this.holding = false;
    if (this.mode === 'fake') {
      this.awaitingFakeFinal = !cancelled;
      if (cancelled) {
        this.recognition?.abort();
        this.endTurn();
      } else this.recognition?.stop();
    }
    this.cb.onStatus(this.status());
  }

  private log(
    role: 'user' | 'assistant',
    text: string,
    source: RealtimeTranscriptRequest['source'],
    sources?: SourceLink[],
    basis?: string | null,
  ): void {
    const kept = { ...(sources && sources.length > 0 ? { sources } : {}), ...(basis ? { basis } : {}) };
    const sessionId = this.session?.sessionId ?? 'sim';
    void logTranscript(this.token, { ...this.conversation(), sessionId, role, text, source, ...kept }).then((threadId) => {
      if (threadId) this.cb.onThread?.(threadId);
    });
  }

  private hintFor(state: RealtimeState): string {
    if (state === 'listening' && this.mode === 'fake' && !getSpeechRecognition()) {
      return 'Type your question and press Say';
    }
    if (state === 'connecting' && this.reconnecting) return 'Connection lost - reconnecting...';
    if (state === 'tool_running' && this.lookingUp) return `${this.lookingUp}...${this.lookingSlow ? ` ${SLOW_SEARCH_NOTE}` : ''}`;
    return HINTS[state];
  }

  async start(): Promise<void> {
    // isSessionLive alone is not enough, a second trigger opens a second recogniser on the same mic and neither delivers
    if (this.state === 'requesting_permission' || this.state === 'connecting' || isSessionLive(this.state)) {
      vlog.debug('start ignored, session already starting or live', { state: this.state });
      return;
    }
    vlog.info('start requested');
    // an errored session is not live, so starting again would build a SECOND connection on the same microphone while the first stays open
    if (this.openai) vlog.warn('closing a connection that was still open, which would have transcribed every word twice');
    this.tearDown();
    this.inputPreferences = voicePreferences();
    if (this.model) this.inputPreferences.model = this.model;
    this.heldLine = null;
    const audioContext = this.chime.prepare();
    this.dispatch({ type: 'START' });
    // a stop while the server mints has nothing to close yet, so the session that arrives afterwards is ended here instead of opening the microphone
    const started = this.generation;
    if (this.inputPreferences.model === 'gpt-live-1') {
      this.liveHeadsUp.prepare(audioContext);
      await this.startLive(started);
      return;
    }
    let session: RealtimeSessionResponse;
    try {
      session = await createSession(this.token, this.sessionRequest());
    } catch (e) {
      if (started !== this.generation) return;
      vlog.error('session mint failed', { message: (e as Error).message });
      if (started === this.generation) this.dispatch({ type: 'ERROR', message: (e as Error).message });
      return;
    }
    if (started !== this.generation) {
      vlog.info('session minted after the session was stopped, ended');
      endSession(this.token, session.sessionId, 'user_stopped');
      return;
    }
    this.session = session;
    this.mode = session.mode;
    const sessionId = this.session.sessionId;
    log.shipTo((lines) => logDiagnostics(this.token, { sessionId, lines }));
    vlog.info('session minted', {
      mode: this.mode,
      hasClientSecret: Boolean(this.session.clientSecret),
      sessionId: this.session.sessionId,
      model: this.session.config.model,
      tools: this.session.config.tools.map((t) => t.name),
    });
    if (this.mode === 'openai' && this.session.clientSecret) {
      await this.startOpenAi();
    } else {
      // the simulator speaks in the browser's own voice, so it runs only where the server is offline on purpose and a live session without a secret stops instead
      if (this.mode !== 'fake') {
        vlog.warn('openai mode but no client secret, voice not started');
        window.dispatchEvent(new CustomEvent('nudge:notice', { detail: VOICE_NOT_AVAILABLE }));
        this.fallbackToText();
        return;
      }
      this.startFake();
    }
  }

  // counts up on every teardown, so work that was waiting on the server when the session ended can tell it is answering a dead one
  private generation = 0;

  // everything that has to go before a session can start or stop, since leaving one open doubles every turn
  private tearDown(liveReason = 'user_stopped'): void {
    this.clearSilenceWatch();
    this.clearHeadsUps();
    this.cancelLiveHeadsUp();
    this.liveHeadsUp.reset();
    this.runningLookups = [];
    this.inputPending = false;
    this.holding = false;
    this.awaitingFakeFinal = false;
    this.pendingTableSources = [];
    this.pendingSourceLocation = undefined;
    this.pendingChart = undefined;
    this.pendingAvailableChart = undefined;
    this.pendingCorrelationId = undefined;
    this.pendingBrief = undefined;
    this.generation += 1;
    this.pendingOnScreen = [];
    this.reconnecting = false;
    this.mutedAcrossReconnect = false;
    this.muted = false;
    this.stopMicrophoneMonitor?.();
    this.stopMicrophoneMonitor = null;
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = null;
    this.openai?.close();
    this.openai = null;
    if (this.live) {
      void this.live.close(liveReason);
    }
    this.live = null;
    this.liveModel = null;
    if (this.liveHeardTimer) clearTimeout(this.liveHeardTimer);
    if (this.liveSaidTimer) clearTimeout(this.liveSaidTimer);
    if (this.liveIdleTimer) clearTimeout(this.liveIdleTimer);
    this.liveHeardTimer = null;
    this.liveSaidTimer = null;
    this.liveIdleTimer = null;
    this.liveHeard = '';
    this.liveAsked = [];
    if (this.liveWordsWait) clearTimeout(this.liveWordsWait.timer);
    this.liveWordsWait = null;
    this.liveUnclaimed = false;
    this.liveSaid = '';
    this.liveQuiet = false;
    this.liveAnswering = 0;
    this.liveClarify = null;
    this.liveVisualOffered = false;
    this.liveInFlight = null;
    this.liveLast = null;
    // stopping mid-answer keeps what was said up to there
    this.finishLiveReport();
    this.stopRecognition();
    cancelSpeech();
  }

  stop(reason = 'user_stopped'): void {
    this.tearDown(reason);
    this.clarificationOptions = [];
    this.heldLine = null;
    // told before the session is dropped, since the server writes the conversation's one row on this call
    if (this.session) endSession(this.token, this.session.sessionId, reason);
    this.session = null;
    this.liveSessionId = null;
    this.cb.onAssistantPartial('');
    this.dispatch({ type: 'STOP' });
    // stood down last, so everything this stop wrote goes with it
    log.shipTo(null);
  }

  interrupt(): void {
    // Live stops when told to, since it has no event of its own for cutting speech short
    if (this.live) {
      this.cancelLiveHeadsUp();
      if (this.state === 'model_speaking') this.tellLive('The rep interrupted you. Stop speaking now and listen.');
      return;
    }
    // the rep talking over a heads-up stops it and the one after, and the lookup itself keeps running
    if (this.state === 'tool_running') {
      this.hushHeadsUps();
      return;
    }
    if (this.state !== 'model_speaking') return;
    this.clearSilenceWatch();
    this.speakingText = null;
    this.echoGuardUntil = 0;
    cancelSpeech();
    this.openai?.interrupt();
    this.dispatch({ type: 'USER_SPEECH' });
    this.armRecognition();
  }

  fallbackToText(): void {
    if (this.heldLine) vlog.warn('typed line lost, voice fell back to text before it could be sent');
    this.heldLine = null;
    this.tearDown('fell_back_to_text');
    if (this.session) endSession(this.token, this.session.sessionId, 'fell_back_to_text');
    this.session = null;
    this.liveSessionId = null;
    this.cb.onAssistantPartial('');
    this.dispatch({ type: 'FALLBACK_TEXT' });
    log.shipTo(null);
  }

  private lastReconnectAt = 0;
  private reconnecting = false;
  private heldLine: string | null = null;
  private mutedAcrossReconnect = false;

  // a new session is minted since the first one's secret has expired, so the model starts again without the conversation so far
  private connectionDropped(reason: string): void {
    const again = Date.now() - this.lastReconnectAt < RECONNECT_GAP_MS;
    vlog.warn('realtime connection dropped', { reason, state: this.state, reconnecting: !again });
    if (again) {
      this.fallbackToText();
      return;
    }
    const muted = this.muted;
    this.tearDown();
    if (this.session) endSession(this.token, this.session.sessionId, 'connection_dropped');
    this.session = null;
    this.cb.onAssistantPartial('');
    this.lastReconnectAt = Date.now();
    this.reconnecting = true;
    this.mutedAcrossReconnect = muted;
    this.dispatch({ type: 'RECONNECT' });
    void this.reconnect();
  }

  private async reconnect(): Promise<void> {
    const started = this.generation;
    let session: RealtimeSessionResponse;
    try {
      session = await createSession(this.token, this.sessionRequest());
    } catch (e) {
      vlog.error('reconnect could not mint a session', { message: (e as Error).message });
      if (started === this.generation) this.fallbackToText();
      return;
    }
    if (started !== this.generation) {
      endSession(this.token, session.sessionId, 'user_stopped');
      return;
    }
    this.session = session;
    this.mode = session.mode;
    log.shipTo((lines) => logDiagnostics(this.token, { sessionId: session.sessionId, lines }));
    if (this.mode !== 'openai' || !session.clientSecret) {
      this.fallbackToText();
      return;
    }
    await this.startOpenAi();
  }

  private async startOpenAi(): Promise<void> {
    if (!this.session) return;
    // a stop during the permission prompt or the handshake must release what arrives afterwards, since teardown had nothing to close yet
    const started = this.generation;
    let stream: MediaStream;
    try {
      // echo cancellation is what lets you interrupt on loudspeaker
      stream = await requestMicrophone();
    } catch (e) {
      if (started !== this.generation) return;
      vlog.warn('getUserMedia denied', { message: (e as Error).message });
      if (this.reconnecting) this.fallbackToText();
      else this.dispatch({ type: 'PERMISSION_DENIED' });
      return;
    }
    if (started !== this.generation) {
      vlog.info('microphone granted after the session was stopped, released');
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    vlog.info('microphone granted, connecting realtime');
    this.stream = stream;
    // muted before the track joins WebRTC, so it stays closed through negotiation and every reconnect
    for (const track of stream.getAudioTracks?.() ?? [])
      track.enabled = this.inputPreferences.inputMode !== 'push-to-talk' && !this.mutedAcrossReconnect;
    this.stopMicrophoneMonitor = monitorMicrophone(stream, () => {
      this.stop('microphone_disconnected');
      window.dispatchEvent(
        new CustomEvent('nudge:notice', { detail: 'Microphone disconnected. Choose an available microphone and restart voice.' }),
      );
    });
    this.dispatch({ type: 'PERMISSION_GRANTED' });
    try {
      const reportHeaders = voiceHeaders(this.token);
      const reportSessionId = this.session.sessionId;
      const usageUploads: Promise<void>[] = [];
      const handle = await connectOpenAiRealtime({
        session: this.session,
        stream,
        inputPreferences: this.inputPreferences,
        onInputPending: (pending) => {
          if (started !== this.generation) return;
          this.inputPending = pending;
          this.cb.onStatus(this.status());
        },
        onUnclearSpeech: () => {
          if (started !== this.generation) return;
          this.cb.onPartial('');
          window.dispatchEvent(
            new CustomEvent('nudge:notice', { detail: 'I didn’t catch that clearly. Please repeat it, or type your answer.' }),
          );
        },
        onFunctionCall: (call) => {
          if (started === this.generation) void this.runToolCall(call.callId, call.name, call.args, call.turnId, call.exchangeId);
        },
        onTranscript: (role, text) => {
          if (started !== this.generation) return;
          if (role === 'user' && text.trim()) this.lastHeard = text.trim();
          if (role === 'assistant') this.clearSilenceWatch();
          const sources = role === 'assistant' ? this.pendingSources : undefined;
          const basis = role === 'assistant' ? this.pendingBasis : null;
          const tableSources = role === 'assistant' ? this.pendingTableSources : undefined;
          const sourceLocation = role === 'assistant' ? this.pendingSourceLocation : undefined;
          const chart = role === 'assistant' ? this.pendingChart : undefined;
          const availableChart = role === 'assistant' ? this.pendingAvailableChart : undefined;
          const correlationId = role === 'assistant' ? this.pendingCorrelationId : undefined;
          const brief = role === 'assistant' ? this.pendingBrief : undefined;
          if (role === 'assistant') {
            this.pendingSources = undefined;
            this.pendingBasis = null;
            this.pendingTableSources = [];
            this.pendingSourceLocation = undefined;
            this.pendingChart = undefined;
            this.pendingAvailableChart = undefined;
            this.pendingCorrelationId = undefined;
            this.pendingBrief = undefined;
          }
          // the audio is already spoken and cannot be corrected, but the transcript on screen can be
          const shown = normaliseSpokenAccountNumbers(role === 'assistant' ? withoutLongDashes(text) : text);
          this.cb.onLine({
            role,
            text: shown,
            sources,
            basis,
            tableSources,
            sourceLocation,
            chart,
            availableChart,
            ...(correlationId ? { correlationId } : {}),
            ...(brief ? { brief } : {}),
          });
          if (role === 'assistant') this.showOtherParts();
          this.log(role, shown, 'realtime_model', sources, basis);
        },
        onAssistantDelta: (text) => {
          if (started !== this.generation) return;
          // the first word is what proves the model found its voice, and waiting for its last one fires the fallback mid-sentence
          if (text.length > 0) this.modelFoundItsVoice();
          this.cb.onAssistantPartial(text);
        },
        onModelSpeaking: () => {
          if (started === this.generation) this.dispatch({ type: 'MODEL_SPEAKING' });
        },
        onModelDone: () => {
          if (started === this.generation) this.dispatch({ type: 'MODEL_DONE' });
        },
        onUserSpeechStarted: () => {
          if (started === this.generation) this.interrupt();
        },
        onTurnFinished: (turn) => {
          // Usage from an old connection still belongs to its original signed scope after teardown.
          usageUploads.push(reportTurn(this.token, turn, reportHeaders));
        },
        onUsageFinished: (usage) => {
          // The final manifest follows the usage uploads, so the server can flush the complete session.
          void Promise.allSettled(usageUploads).then(() => endSession(this.token, reportSessionId, 'usage_final', reportHeaders, usage));
        },
        onDropped: (reason) => {
          if (started === this.generation) this.connectionDropped(reason);
        },
        onError: (message) => {
          if (started !== this.generation) return;
          vlog.error('realtime transport error', { message });
          this.cb.onAssistantPartial('');
          // the error state takes no more events, so the connection and the microphone close with it
          this.tearDown();
          if (this.session) endSession(this.token, this.session.sessionId, 'transport_error');
          this.session = null;
          this.dispatch({ type: 'ERROR', message });
        },
      });
      if (started !== this.generation) {
        vlog.info('realtime connected after the session was stopped, closed');
        handle.close();
        return;
      }
      this.openai = handle;
      vlog.info(this.reconnecting ? 'realtime reconnected' : 'realtime connected');
      this.reconnecting = false;
      this.dispatch({ type: 'CONNECTED' });
      if (this.mutedAcrossReconnect) this.setMuted(true);
      this.mutedAcrossReconnect = false;
      const held = this.heldLine;
      this.heldLine = null;
      if (held && handle.sendUserText(held)) {
        this.lastHeard = held;
        this.dispatch({ type: 'USER_SPEECH' });
      }
    } catch (e) {
      if (started !== this.generation) return;
      vlog.error('realtime connect failed', { message: (e as Error).message, reconnecting: this.reconnecting });
      if (this.reconnecting) this.fallbackToText();
      else this.dispatch({ type: 'ERROR', message: (e as Error).message });
    }
  }

  private async runToolCall(
    callId: string,
    name: string,
    args: Record<string, unknown>,
    turnId?: string,
    exchangeId?: string,
  ): Promise<void> {
    this.showLookingUp(lookingUpWith(name, str(args.subject)));
    this.dispatch({ type: 'TOOL_CALL' });
    vlog.info('tool call', { name, args });
    const started = this.generation;
    this.lookupStarted(name);
    const sessionId = this.session?.sessionId ?? 'sim';
    let result;
    try {
      // the call can arrive before the words it was asked in, and every check the server makes on those words would then read the turn before
      const waiting = this.openai?.heardSettled(HEARD_WAIT_MS) ?? null;
      if (waiting) await waiting;
      // a stop or a dropped connection during that wait would otherwise send it into the session that replaced this one
      if (started !== this.generation) {
        vlog.info('tool call outlived its session while waiting for the words, not sent', { name });
        return;
      }
      const chosen = toolArguments(args);
      const heard = this.lastHeard || this.finalText.trim();
      const asked = chosen.asked?.trim() ? chosen : { ...chosen, asked: heard || null };
      result = await this.execute(
        sessionId,
        callId,
        { name, customerName: str(args.customerName), category: str(args.category) },
        { ...asked, heard: heard || null },
        turnId,
        exchangeId,
      );
    } finally {
      this.showLookingUp(null);
      if (started === this.generation) this.lookupFinished(name);
    }
    if (started !== this.generation) {
      vlog.info('tool result arrived after the session ended, dropped', { name });
      return;
    }
    // the written form never reaches the screen on this path, so the links are lifted out of it
    const { sources } = splitSources(result.written);
    if (sources.length > 0) this.pendingSources = sources;
    this.pendingBasis = splitBasis(result.written).basis;
    // two lookups in one response each bring their own parts, and the first said its parts are on screen
    if (result.onScreen && !this.pendingOnScreen.includes(result.onScreen)) this.pendingOnScreen.push(result.onScreen);
    this.pendingTableSources = [...this.pendingTableSources, ...(result.tableSources ?? [])];
    this.pendingSourceLocation = result.sourceLocation;
    this.pendingChart = isAnswerChart(result.chart) ? result.chart : undefined;
    this.pendingAvailableChart = isAnswerChart(result.availableChart) ? result.availableChart : undefined;
    this.pendingCorrelationId = rated(result);
    if (result.brief) this.pendingBrief = result.brief;
    const forModel: RealtimeToolCallResult = { ...result };
    delete forModel.onScreen;
    delete forModel.brief;
    delete forModel.threadId;
    delete forModel.tableSources;
    delete forModel.sourceLocation;
    delete forModel.correlationId;
    delete forModel.chart;
    delete forModel.availableChart;
    if (result.spokenChoicePage) {
      delete forModel.clarificationOptions;
      forModel.written = result.spoken;
    }
    delete forModel.spokenChoicePage;
    vlog.info('tool result', {
      name,
      outcome: result.outcome,
      ok: result.ok,
      figures: result.figures.length,
      sources: sources.length,
    });
    this.clarificationOptions = result.clarificationOptions ?? [];
    if (result.clarificationOptions?.length) {
      this.cb.onLine({ role: 'assistant', text: result.written, options: result.clarificationOptions });
    }
    this.openai?.sendFunctionResult(callId, JSON.stringify(forModel));
    this.dispatch({ type: 'TOOL_RESULT' });
    this.watchForSilence(result.spoken);
  }

  private lookupStarted(name: string): void {
    this.runningLookups.push(name);
    if (this.headsUpTimers.length > 0 || this.headsUpHushed) return;
    const round = this.headsUpRound;
    // only the first tries again when the line is busy; a later one that cannot be said is simply skipped
    this.headsUpTimers = HEADS_UP_SCHEDULE[headsUpKind(this.runningLookups)].map((ms, which) =>
      setTimeout(() => this.sayHeadsUp(which, round, which === 0 ? HEADS_UP_RETRIES : 0), ms),
    );
  }

  private lookupFinished(name: string): void {
    const at = this.runningLookups.indexOf(name);
    if (at >= 0) this.runningLookups.splice(at, 1);
    if (this.runningLookups.length > 0) return;
    // stopped before the answer is asked for, so a heads-up never starts in front of it
    this.clearHeadsUps();
    this.headsUpHushed = false;
  }

  private sayHeadsUp(which: number, round: number, retries: number): void {
    if (this.state !== 'tool_running' || this.runningLookups.length === 0 || this.headsUpHushed) return;
    const line = headsUpLine(headsUpKind(this.runningLookups), which, round);
    // refused while anything else is being said: the first tries again shortly, since the turn that asked for the lookup is often still ending
    if (!this.openai?.sayAside(line)) {
      if (retries > 0) {
        this.headsUpTimers.push(setTimeout(() => this.sayHeadsUp(which, round, retries - 1), HEADS_UP_RETRY_MS));
        return;
      }
      vlog.info('heads-up skipped, something else was being said', { which });
      return;
    }
    if (this.headsUpsSaid === 0) this.headsUpRound += 1;
    this.headsUpsSaid += 1;
    vlog.info('heads-up', { which, line, tools: this.runningLookups });
  }

  private hushHeadsUps(): void {
    // the rep's own words can land after the lookup began, so only a heads-up already said or being said is anything to stop
    if (this.headsUpsSaid === 0) return;
    this.headsUpHushed = true;
    for (const t of this.headsUpTimers) clearTimeout(t);
    this.headsUpTimers = [];
    this.openai?.cancelAside();
  }

  private clearHeadsUps(): void {
    for (const t of this.headsUpTimers) clearTimeout(t);
    this.headsUpTimers = [];
    this.headsUpsSaid = 0;
  }

  private showLookingUp(said: string | null): void {
    if (this.lookingTimer !== null) window.clearTimeout(this.lookingTimer);
    this.lookingTimer = null;
    this.lookingUp = said;
    this.lookingSlow = false;
    if (!said) return;
    this.lookingTimer = window.setTimeout(() => {
      this.lookingSlow = true;
      this.cb.onStatus(this.status());
    }, SLOW_SEARCH_MS);
  }

  // how long to wait for the model to say its FIRST word, not its last, so a long answer is never talked over
  private static readonly SILENCE_MS = 6000;

  private modelFoundItsVoice(): void {
    this.clearSilenceWatch();
  }

  // timed from the last lookup of the response, since asking again while one still runs gets half the answer said
  private watchForSilence(spoken: string): void {
    if (spoken.trim().length > 0) this.unspoken.push(spoken.trim());
    if (this.openai?.lookupsPending()) return;
    this.armSilenceWatch(false);
  }

  // never the browser's own voice on a live session, since a customer hearing it reads as broken: the model is asked once more, then the answer is shown
  private armSilenceWatch(askedAgain: boolean): void {
    this.stopSilenceTimer();
    if (this.unspoken.length === 0) return;
    this.unspokenTimer = setTimeout(() => {
      this.unspokenTimer = null;
      if (!askedAgain && this.openai?.askAgain()) {
        vlog.warn('model stayed silent after a tool result, asking it for the answer again');
        this.armSilenceWatch(true);
        return;
      }
      const spoken = this.unspoken.join('\n\n');
      this.unspoken = [];
      vlog.warn('model stayed silent after a tool result twice, showing the answer on screen rather than reading it in another voice');
      const sources = this.pendingSources;
      const basis = this.pendingBasis;
      this.cb.onLine({
        role: 'assistant',
        text: spoken,
        sources,
        basis,
        tableSources: this.pendingTableSources,
        sourceLocation: this.pendingSourceLocation,
        chart: this.pendingChart,
        availableChart: this.pendingAvailableChart,
        unspoken: true,
        ...(this.pendingCorrelationId ? { correlationId: this.pendingCorrelationId } : {}),
        ...(this.pendingBrief ? { brief: this.pendingBrief } : {}),
      });
      this.pendingBrief = undefined;
      this.pendingTableSources = [];
      this.pendingSourceLocation = undefined;
      this.pendingChart = undefined;
      this.pendingAvailableChart = undefined;
      this.pendingCorrelationId = undefined;
      this.pendingSources = undefined;
      this.pendingBasis = null;
      this.showOtherParts();
      this.log('assistant', spoken, 'on_screen', sources, basis);
      window.dispatchEvent(new CustomEvent('nudge:notice', { detail: VOICE_DID_NOT_COME_THROUGH }));
    }, VoiceController.SILENCE_MS);
  }

  private clearSilenceWatch(): void {
    this.unspoken = [];
    this.stopSilenceTimer();
  }

  private stopSilenceTimer(): void {
    if (this.unspokenTimer === null) return;
    clearTimeout(this.unspokenTimer);
    this.unspokenTimer = null;
  }

  private startFake(): void {
    const SR = getSpeechRecognition();
    if (!SR) {
      // no speech recognition, Firefox for one, so the session stays live and the rep types instead
      vlog.warn('no SpeechRecognition in this browser, falling back to type-only');
      this.dispatch({ type: 'PERMISSION_GRANTED' });
      this.dispatch({ type: 'CONNECTED' });
      return;
    }
    if (this.recognition) {
      vlog.debug('tearing down previous recogniser before starting a new one');
      this.stopRecognition();
    }
    const recId = ++this.recSeq;
    vlog.info('starting offline speech recognition', { recId });
    const rec = new SR();
    rec.lang = 'en-US';
    // interim results are the only way to hear "stop" over Nudge, and continuous mode leaves the turn end to END_OF_TURN_MS
    rec.interimResults = true;
    rec.continuous = true;

    rec.onstart = () => {
      this.recRunning = true;
      vlog.info('recognition started, microphone open', { recId });
      this.markConnected();
    };
    // no onaudiostart means no audio is reaching the recogniser, no onspeechstart means the level is too low
    rec.onaudiostart = () => vlog.debug('audio detected (mic is capturing)', { recId });
    rec.onspeechstart = () => vlog.debug('speech detected', { recId });
    rec.onnomatch = () => vlog.debug('heard audio but matched no words', { recId });
    rec.onerror = (ev) => {
      this.recRunning = false;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        // permission is per host and port so a dev-server port change resets it
        vlog.warn('recognition blocked, no microphone permission', { error: ev.error });
        this.dispatch({ type: 'PERMISSION_DENIED' });
        return;
      }
      // only normal silence/cancellation can be retried; a failed service must not look like an open microphone
      const routine = ev.error === 'no-speech' || ev.error === 'aborted';
      vlog[routine ? 'debug' : 'warn']('recognition error', { recId, error: ev.error, connected: this.connected });
      if (!routine) {
        this.fallbackToText();
        window.dispatchEvent(new CustomEvent('nudge:notice', { detail: VOICE_NOT_AVAILABLE }));
        return;
      }
      if (!this.connected) this.markConnected();
    };
    rec.onresult = (ev) => this.onRecognition(ev);
    rec.onend = () => {
      this.recRunning = false;
      if (this.awaitingFakeFinal) {
        this.awaitingFakeFinal = false;
        this.finishTurn();
      }
      vlog.debug('recognition ended, re-arming', { recId });
      // without this the mic goes deaf after the first thing the rep says
      window.setTimeout(() => this.armRecognition(), 300);
    };

    this.recognition = rec;
    if (this.inputPreferences.inputMode === 'push-to-talk') {
      this.markConnected();
      return;
    }

    // started directly, skipping armRecognition, since opening the mic is what makes the session live and so cannot be gated on it
    try {
      rec.start();
    } catch (e) {
      vlog.warn('recognition.start() threw', { message: (e as Error).message });
      this.markConnected();
    }

    window.setTimeout(() => {
      if (this.state === 'requesting_permission') {
        vlog.warn('no recognition callback after 4s, opening for typing');
        this.markConnected();
      }
    }, 4000);
  }

  private markConnected(): void {
    if (this.connected) return;
    this.connected = true;
    this.dispatch({ type: 'PERMISSION_GRANTED' });
    this.dispatch({ type: 'CONNECTED' });
  }

  private onRecognition(ev: SpeechResultEvent): void {
    // the simulator's recogniser has no track to silence, so what it hears while muted is dropped instead
    if (this.muted || (this.inputPreferences.inputMode === 'push-to-talk' && !this.holding && !this.awaitingFakeFinal)) return;
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
      const result = ev.results[i];
      const said = result?.[0]?.transcript ?? '';
      if (!said) continue;
      if (result.isFinal) this.finalText = `${this.finalText} ${said}`.trim();
      else interim = `${interim} ${said}`.trim();
    }
    const heard = `${this.finalText} ${interim}`.trim();
    if (!heard) return;
    vlog.debug('heard', { heard, hasFinal: this.finalText.length > 0, state: this.state });

    const speakingNow = this.state === 'model_speaking';
    const inGrace = Date.now() < this.echoGuardUntil;
    if (speakingNow || inGrace) {
      if (looksLikeEcho(heard, this.speakingText ?? this.echoGuardText)) {
        vlog.debug('dropped echo of Nudge', { heard, phase: speakingNow ? 'speaking' : 'grace' });
        this.finalText = '';
        return;
      }
      // a genuine utterance inside the grace window, so stop guarding before the rest of it is mistaken for an echo
      if (inGrace) this.echoGuardUntil = 0;
    }

    if (speakingNow) {
      if (isStopCommand(heard)) {
        this.endTurn();
        this.cb.onLine({ role: 'user', text: capitalise(heard) });
        this.log('user', capitalise(heard), 'speech_recognition');
        this.interrupt();
        return;
      }
      this.interrupt();
    }

    this.cb.onPartial(capitalise(heard));

    if (this.inputPreferences.inputMode !== 'push-to-talk') this.restartEndOfTurn();
  }

  private restartEndOfTurn(): void {
    if (this.silenceTimer !== null) window.clearTimeout(this.silenceTimer);
    this.silenceTimer = window.setTimeout(() => this.finishTurn(), END_OF_TURN_MS);
  }

  private endTurn(): void {
    if (this.silenceTimer !== null) window.clearTimeout(this.silenceTimer);
    this.silenceTimer = null;
    this.finalText = '';
    this.cb.onPartial('');
  }

  private finishTurn(): void {
    const text = this.finalText.trim();
    this.endTurn();
    if (!text) {
      // if this fires a lot Chrome is hearing you without committing a result
      vlog.debug('turn ended with no final text');
      return;
    }
    if (validateSpeech({ transcript: text }) !== 'accept') return;
    if (isStopCommand(text)) {
      this.interrupt();
      return;
    }
    vlog.debug('turn finished, asking', { text });
    void this.say(text, 'speech_recognition');
  }

  // the mic deliberately stays open while Nudge speaks, otherwise the rep cannot interrupt him
  private armRecognition(): void {
    if (this.inputPreferences.inputMode === 'push-to-talk' && !this.holding) return;
    if (this.mode !== 'fake' || !this.recognition || this.recRunning) return;
    if (!isSessionLive(this.state)) return;
    try {
      vlog.debug('re-arming recognition');
      this.recognition.start();
    } catch {
      // already starting
    }
  }

  listenOnce(): void {
    if (this.live) {
      this.setMuted(false);
      return;
    }
    this.setMuted(false);
    if (this.state === 'model_speaking') this.interrupt();
    this.armRecognition();
  }

  async say(text: string, source: 'speech_recognition' | 'typed' = 'typed'): Promise<void> {
    const raw = text.trim();
    if (!raw) return;
    // a line typed while Live is on goes straight to the pipeline, and Live says the answer
    if (this.live) {
      if (source !== 'typed') return;
      this.cb.onLine({ role: 'user', text: raw });
      this.askLive(null, raw);
      return;
    }
    if (source === 'typed' && this.holding) this.endPushToTalk(true);
    // speech already reaches it as audio, so only typing is sent
    if (this.mode === 'openai') {
      if (source !== 'typed') return;
      if (this.reconnecting) {
        this.hold(raw);
        return;
      }
      if (!this.openai) return;
      if (this.state === 'model_speaking') this.interrupt();
      if (!this.openai.sendUserText(raw)) {
        // refused means the connection is going, so the line waits for the reconnect
        vlog.warn('typed line held, the event channel is not open');
        this.hold(raw);
        this.connectionDropped('typed line refused');
        return;
      }
      this.lastHeard = raw;
      this.cb.onLine({ role: 'user', text: raw });
      this.log('user', raw, 'typed');
      this.dispatch({ type: 'USER_SPEECH' });
      return;
    }
    if (this.mode !== 'fake') return;
    const utterance = source === 'speech_recognition' ? capitalise(raw) : raw;
    if (this.state === 'model_speaking') this.interrupt();
    this.cb.onLine({ role: 'user', text: utterance });
    this.log('user', utterance, source);
    this.dispatch({ type: 'USER_SPEECH' });

    if (this.conversation().conversationId || this.clarificationOptions.length) {
      this.dispatch({ type: 'TOOL_CALL' });
      const started = this.generation;
      const result = await this.execute(
        this.session?.sessionId ?? 'sim',
        `sim-${++this.callSeq}`,
        { name: ASK_TOOL, customerName: null },
        { asked: utterance, heard: utterance },
      );
      if (started !== this.generation) return;
      this.clarificationOptions = result.clarificationOptions ?? [];
      this.dispatch({ type: 'TOOL_RESULT' });
      this.cb.onLine({
        role: 'assistant',
        text: result.written,
        options: result.clarificationOptions,
        asOf: result.asOf,
        tableSources: result.tableSources,
        sourceLocation: result.sourceLocation,
        chart: result.chart,
        availableChart: result.availableChart,
        correlationId: rated(result),
        ...(result.brief ? { brief: result.brief } : {}),
      });
      this.speak(result.spoken);
      return;
    }
    const pick = pickTool(utterance);
    if (pick.offTopic) {
      const msg = OUTSIDE_SCOPE;
      this.cb.onLine({ role: 'assistant', text: msg });
      this.speak(msg);
      return;
    }
    if (!pick.customerName) {
      const q = 'Which customer would you like?';
      this.dispatch({ type: 'CLARIFY' });
      this.cb.onLine({ role: 'assistant', text: q });
      this.speak(q);
      return;
    }

    this.dispatch({ type: 'TOOL_CALL' });
    const callId = `sim-${++this.callSeq}`;
    const started = this.generation;
    const result = await this.execute(this.session?.sessionId ?? 'sim', callId, pick);
    if (started !== this.generation) return;
    this.dispatch({ type: 'TOOL_RESULT' });
    this.clarificationOptions = result.clarificationOptions ?? [];
    this.cb.onLine({
      role: 'assistant',
      text: result.written,
      asOf: result.asOf,
      options: result.clarificationOptions,
      tableSources: result.tableSources,
      sourceLocation: result.sourceLocation,
      chart: result.chart,
      availableChart: result.availableChart,
      correlationId: rated(result),
      ...(result.brief ? { brief: result.brief } : {}),
    });
    this.pendingOnScreen = result.onScreen ? [result.onScreen] : [];
    this.showOtherParts();
    this.speak(result.spoken);
  }

  // GPT-Live holds the conversation and every question goes through the typed pipeline, so voice keeps the context typed chat keeps
  private async startLive(started: number): Promise<void> {
    // Live listens the whole time, so push to talk has nothing to hold
    this.inputPreferences = { ...this.inputPreferences, inputMode: 'hands-free' };
    let stream: MediaStream;
    try {
      stream = await requestMicrophone();
    } catch (e) {
      if (started !== this.generation) return;
      vlog.warn('getUserMedia denied', { message: (e as Error).message });
      this.dispatch({ type: 'PERMISSION_DENIED' });
      return;
    }
    if (started !== this.generation) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    this.stream = stream;
    this.stopMicrophoneMonitor = monitorMicrophone(stream, () => {
      this.stop('microphone_disconnected');
      window.dispatchEvent(
        new CustomEvent('nudge:notice', { detail: 'Microphone disconnected. Choose an available microphone and restart voice.' }),
      );
    });
    this.dispatch({ type: 'PERMISSION_GRANTED' });
    let conn: LiveConnection;
    this.liveHeadsUp.watchMicrophone(stream);
    try {
      conn = await connectLive(this.token, stream, this.conversation(), {
        onStarted: () => {
          if (started === this.generation && this.state === 'connecting') this.dispatch({ type: 'CONNECTED' });
        },
        onRemoteAudio: (remote) => {
          if (started === this.generation) this.liveHeadsUp.watchRemote(remote);
        },
        onHeard: (delta) => {
          if (started === this.generation) this.liveHeardDelta(delta);
        },
        onSaid: (delta) => {
          if (started === this.generation) this.liveSaidDelta(delta);
        },
        onDelegation: (id) => {
          if (started !== this.generation) return;
          if (this.liveWordsWait) {
            this.liveWordsWait.ids.push(id);
            this.settleHeard(true);
            return;
          }
          this.settleHeard(true);
          const asked = this.liveQuestion();
          this.liveAsked = [];
          const unclaimed = this.liveUnclaimed;
          this.liveUnclaimed = false;
          if (!asked && !unclaimed) {
            this.awaitHandoffWords(id);
            return;
          }
          this.askLive(id, asked);
        },
        onClosed: (reason) => {
          if (started !== this.generation) return;
          vlog.warn('live session closed', { reason });
          this.stop(`live_${reason}`);
        },
        onError: (message) => vlog.error('live reported an error', { message }),
      });
    } catch (e) {
      if (started !== this.generation) return;
      vlog.error('live session failed', { message: (e as Error).message });
      window.dispatchEvent(new CustomEvent('nudge:notice', { detail: LIVE_START_FAILED }));
      this.fallbackToText();
      return;
    }
    if (started !== this.generation) {
      await conn.close();
      return;
    }
    this.live = conn;
    this.liveSessionId = conn.session.sessionId;
    this.liveModel = conn.session.model;
    this.mode = 'openai';
    const sessionId = conn.session.sessionId;
    log.shipTo((lines) => logDiagnostics(this.token, { sessionId, lines }));
    vlog.info('live session started', { sessionId, model: conn.session.model, voice: conn.session.voice });
    this.cb.onStatus(this.status());
    this.touchLive();
  }

  // the rep's words, Nudge speaking and a lookup finishing each restart the clock; a lookup or speech still under way when it runs out holds it open
  private touchLive(): void {
    if (this.liveIdleTimer) clearTimeout(this.liveIdleTimer);
    const started = this.generation;
    this.liveIdleTimer = setTimeout(() => {
      this.liveIdleTimer = null;
      if (started !== this.generation || !this.live) return;
      if (this.liveAnswering > 0 || this.liveHeard.trim() || this.liveSaid.trim()) {
        this.touchLive();
        return;
      }
      vlog.info('live session stopped after a quiet spell', { idleMs: LIVE_IDLE_STOP_MS });
      this.stop('live_idle');
      window.dispatchEvent(new CustomEvent('nudge:notice', { detail: LIVE_IDLE_NOTICE }));
    }, LIVE_IDLE_STOP_MS);
  }

  private liveHeardDelta(delta: string): void {
    this.liveHeard += delta;
    // a cough or a stock phrase Live writes for noise is not shown as the rep talking, nor taken as them cutting in
    const noise = validateSpeech({ transcript: this.liveHeard }) === 'noise';
    if (!noise) this.cancelLiveHeadsUp();
    this.cb.onPartial(noise ? '' : this.liveHeard.trim());
    if (this.state === 'model_speaking' && !noise) this.dispatch({ type: 'USER_SPEECH' });
    if (this.liveHeardTimer) clearTimeout(this.liveHeardTimer);
    this.liveHeardTimer = setTimeout(() => this.settleHeard(), this.liveWordsWait ? LIVE_WAITING_GAP_MS : LIVE_HEARD_GAP_MS);
  }

  private awaitHandoffWords(id: string): void {
    vlog.info('live handed a question off before its words arrived, waiting for them');
    // a handoff starts a new question, so what Live says while the words are awaited is not the last answer's
    this.finishLiveReport();
    const timer = setTimeout(() => this.handOffWaitingWords(), LIVE_HANDOFF_WORDS_WAIT_MS);
    this.liveWordsWait = { ids: [id], timer };
  }

  // with no words by then the handoff takes the last question, as one handed off twice does
  private handOffWaitingWords(): void {
    const wait = this.liveWordsWait;
    if (!wait) return;
    clearTimeout(wait.timer);
    this.liveWordsWait = null;
    const asked = this.liveQuestion();
    this.liveAsked = [];
    if (!asked) vlog.info('no words came for a handoff, so the last question stands');
    const [first, ...rest] = wait.ids;
    this.askLive(first, asked);
    for (const other of rest) this.askLive(other, '');
  }

  private liveQuestion(): string {
    return normaliseSpokenSalesQuestion(this.liveAsked.join(' '));
  }

  // what the rep said since the last pause becomes their line, and waits to be the question if Live hands one off;
  // a reply to Nudge's own question goes to the pipeline at once, since Live answering it alone is how figures get made up
  private settleHeard(delegating = false, liveWentOn = false): void {
    if (this.liveHeardTimer) clearTimeout(this.liveHeardTimer);
    this.liveHeardTimer = null;
    const text = this.liveHeard.trim();
    this.liveHeard = '';
    this.cb.onPartial('');
    // noise is not the rep talking, so it neither keeps the session billing nor splits the answer being said
    if (!text || validateSpeech({ transcript: text }) === 'noise') return;
    // the rep really spoke, so the answer being said ends where they cut in, unless Live talked straight on through their words
    if (!liveWentOn) this.finishLiveReport();
    this.touchLive();
    const question = normaliseSpokenSalesQuestion(text);
    this.cb.onLine({ role: 'user', text: capitalise(question) });
    // the raw fragments are kept until handoff, so a pause can fall inside an account number or item code
    this.liveAsked.push(text);
    this.liveQuiet = false;
    if (this.liveWordsWait) {
      this.handOffWaitingWords();
      return;
    }
    const asked = this.liveQuestion();
    // a reply to Nudge's own question goes to the pipeline at once, since Live answering it alone is how figures get made up
    if (!delegating && (this.liveClarify || this.liveVisualOffered || requestsChart(asked) || asksToSchedule(asked))) {
      this.liveAsked = [];
      this.tellLive('Nudge is checking the rep’s request now. Do not answer it yourself. Wait for the result.');
      this.askLive(null, asked);
    }
  }

  private liveSaidDelta(delta: string): void {
    this.liveHeadsUp.stop();
    // Live stops for a rep who cuts in, so words arriving within a sentence gap of its last are the same answer going on
    const quietFor = Date.now() - this.liveSaidAt;
    this.liveSaidAt = Date.now();
    // Live answering means the rep has finished, so their words are written before Nudge's
    if (this.liveHeard.trim()) this.settleHeard(false, quietFor < LIVE_SAID_GAP_MS);
    if (this.state !== 'model_speaking') this.dispatch({ type: 'MODEL_SPEAKING' });
    this.touchLive();
    this.liveSaid += delta;
    const report = this.liveReport;
    if (report) {
      // an answer on screen takes Live's words as they are said, so its bubble shows what Nudge actually says
      if (report.waiting) clearTimeout(report.waiting);
      report.waiting = undefined;
      report.said += delta;
      this.cb.onSaid?.(report.key, report.said.replace(/\s+/g, ' ').trim());
    }
    // an acknowledgement while Nudge looks something up is not written out as it is spoken
    else if (!this.liveQuiet && this.liveAnswering === 0) this.cb.onAssistantPartial(this.liveSaid.trim());
    if (this.liveSaidTimer) clearTimeout(this.liveSaidTimer);
    this.liveSaidTimer = setTimeout(() => this.settleSaid(), LIVE_SAID_GAP_MS);
  }

  // small talk Live answers itself is written down, while an acknowledgement or a spoken answer already on screen is not
  private settleSaid(): void {
    this.liveSaidTimer = null;
    const text = this.liveSaid.trim();
    this.liveSaid = '';
    this.cb.onAssistantPartial('');
    // Live pauses between sentences while the audio plays and sends no end-of-answer event, so a pause only saves what was said so far
    if (this.liveReport) this.saveLiveReport(this.liveReport);
    else if (text && !this.liveQuiet && this.liveAnswering === 0) {
      const asked = this.liveQuestion();
      // Live answers greetings and help itself, and lookup fragments are kept across pauses and backchannels
      if (!LIVE_BACKCHANNEL.test(text) && (asksToStart(asked) || asksWhatYouCanDo(asked))) {
        this.liveAsked = [];
        this.lastLiveAsked = '';
      }
      this.cb.onLine({ role: 'assistant', text: normaliseSpokenAccountNumbers(text) });
    }
    this.dispatch({ type: this.liveAnswering > 0 ? 'TOOL_CALL' : 'MODEL_DONE' });
  }

  // the question goes through the same pipeline as a typed one, in the same conversation, and Live is handed the spoken version to say;
  // the same words handed off twice, once by the reply rule and once by Live, are asked once and answered once
  private askLive(id: string | null, asked: string): void {
    let question = asked || this.lastLiveAsked;
    if (!question) {
      this.sayLive(id, "Sorry, I didn't catch that. Could you say it again?");
      return;
    }
    // the same words handed off twice, once by the reply rule and once by Live, are asked once and answered once
    if (!asked) {
      const flight = this.liveInFlight;
      if (flight && flight.question === question) {
        if (flight.id === null) flight.id = id;
        else if (id !== null) flight.also.push(id);
        return;
      }
      const last = this.liveLast;
      if (last && last.question === question && Date.now() - last.at < LIVE_REUSE_MS) {
        // already said aloud, so Live is told quietly rather than made to say it twice
        if (id !== null)
          this.live?.send({
            type: 'session.thinking.append',
            event_id: `known_${++this.callSeq}`,
            delegation_id: id,
            content: fitForLive(last.said),
          });
        return;
      }
    }
    if (this.liveClarify) {
      if (!asksToSchedule(question)) question = replyToClarification(question, this.liveClarify);
      this.liveClarify = null;
    }
    this.liveVisualOffered = false;
    this.lastLiveAsked = question;
    this.liveUnclaimed = id === null;
    const started = this.generation;
    const flight: LiveFlight = { question, id, also: [] };
    this.cancelLiveHeadsUp();
    this.liveInFlight = flight;
    // A Cedar clip belongs only to the Cedar voice session that asked for this lookup.
    const requestId = this.live?.session.voice === 'cedar' ? newRequestId() : undefined;
    if (requestId) this.scheduleLiveHeadsUp(flight, requestId);
    void this.runLive(question, started, requestId).then(({ said, report }) => {
      if (started !== this.generation) return;
      if (this.liveInFlight === flight) this.liveInFlight = null;
      this.liveLast = { question, said, at: Date.now() };
      this.sayLive(flight.id, said, report);
      for (const other of flight.also)
        this.live?.send({
          type: 'session.thinking.append',
          event_id: `known_${++this.callSeq}`,
          delegation_id: other,
          content: fitForLive(said),
        });
    });
  }

  private scheduleLiveHeadsUp(flight: LiveFlight, requestId: string): void {
    this.liveHeadsUpTimer = setTimeout(() => {
      this.liveHeadsUpTimer = undefined;
      const eligible = () =>
        this.liveInFlight === flight && this.liveAnswering === 1 && this.state === 'tool_running' && !this.liveHeard && !this.liveReport;
      if (!eligible()) return;
      const check = new AbortController();
      this.liveHeadsUpCheck = check;
      void getMessageProgress(this.token, requestId, AbortSignal.any([check.signal, AbortSignal.timeout(1500)]))
        .then((progress) => {
          if (this.liveHeadsUpCheck === check && eligible() && progress?.searchingWeb && this.liveHeadsUp.play()) {
            vlog.info('live search heads-up');
          }
        })
        .catch(() => {})
        .finally(() => {
          if (this.liveHeadsUpCheck === check) this.liveHeadsUpCheck = undefined;
        });
    }, HEADS_UP_SCHEDULE.research[1]);
  }

  private cancelLiveHeadsUp(): void {
    clearTimeout(this.liveHeadsUpTimer);
    this.liveHeadsUpTimer = undefined;
    this.liveHeadsUpCheck?.abort();
    this.liveHeadsUpCheck = undefined;
    this.liveHeadsUp.stop();
  }

  private async runLive(question: string, started: number, requestId?: string): Promise<{ said: string; report?: LiveReport }> {
    this.liveAnswering += 1;
    this.lookingUp = 'Looking that up';
    if (this.state !== 'tool_running') this.dispatch({ type: 'TOOL_CALL' });
    const conversation = this.conversation();
    vlog.info('live question to the pipeline', { chars: question.length });
    try {
      // a save that fails was already logged, and the question goes either way
      if (this.liveSaving) await this.liveSaving;
      const r = await sendMessage(
        this.token,
        conversation.conversationId ?? this.liveSessionId ?? 'live',
        conversation.threadId,
        question,
        requestId,
        undefined,
        undefined,
        undefined,
        true,
        this.liveSessionId ?? undefined,
      );
      if (started !== this.generation) return { said: '' };
      if (r.threadId) this.cb.onThread?.(r.threadId);
      if (r.clarificationQuestion) {
        this.cb.onLine({
          role: 'assistant',
          text: r.clarificationQuestion,
          options: r.clarificationOptions,
          correlationId: r.correlationId,
        });
        // the rep's next words answer this, so they go to the pipeline whatever Live makes of them
        this.liveClarify = r.clarificationOptions;
        const choices = r.clarificationOptions.length > 1 ? ` The choices are: ${r.clarificationOptions.join('; ')}.` : '';
        return { said: `${r.clarificationQuestion}${choices}` };
      }
      if (r.answer) {
        const report: LiveReport = { key: `live-${++this.liveReportSeq}`, threadId: r.threadId, messageId: r.messageId, said: '' };
        const chart = isAnswerChart(r.answer.chart) ? r.answer.chart : undefined;
        const availableChart = isAnswerChart(r.answer.availableChart) ? r.answer.availableChart : undefined;
        this.liveVisualOffered = Boolean(availableChart && r.answer.spoken?.endsWith(VISUAL_OFFER));
        this.cb.onLine({
          role: 'assistant',
          text: r.answer.written,
          asOf: r.dataAsOf,
          tableSources: r.answer.tableSources,
          chart,
          availableChart,
          schedule: r.answer.schedule,
          account: r.answer.account,
          correlationId: r.correlationId,
          ...(r.answer.brief ? { brief: r.answer.brief } : {}),
          liveKey: report.key,
          ...(r.messageId ? { messageId: r.messageId } : {}),
        });
        return { said: r.answer.spoken || r.answer.written, report };
      }
      return { said: "I couldn't find an answer to that one." };
    } catch (e) {
      if (started !== this.generation) return { said: '' };
      vlog.error('live question failed', { message: (e as Error).message });
      return { said: "I couldn't reach your data just now. Ask me again in a moment." };
    } finally {
      if (started === this.generation) {
        this.cancelLiveHeadsUp();
        this.liveAnswering = Math.max(0, this.liveAnswering - 1);
        if (this.liveAnswering === 0) this.lookingUp = null;
        this.cb.onStatus(this.status());
        if (this.live) this.touchLive();
      }
    }
  }

  private sayLive(id: string | null, text: string, report?: LiveReport): void {
    this.cancelLiveHeadsUp();
    this.liveQuiet = true;
    if (report) {
      this.finishLiveReport();
      this.liveReport = report;
      report.waiting = setTimeout(() => {
        report.waiting = undefined;
        if (this.liveReport === report && !report.said.trim()) this.finishLiveReport();
      }, LIVE_WORDS_WAIT_MS);
    }
    const sent = this.live?.send({
      type: 'session.commentary.append',
      event_id: `say_${++this.callSeq}`,
      delegation_id: id,
      content: fitForLive(text),
    });
    if (!sent) vlog.warn('live answer not sent, the event channel is not open');
    if (this.state === 'tool_running') this.dispatch({ type: 'TOOL_RESULT' });
  }

  // the words Live said for an answer stay with it, cut where Live stopped, so reopening the chat shows the same turn
  private finishLiveReport(): void {
    const report = this.liveReport;
    this.liveReport = null;
    if (!report) return;
    if (report.waiting) clearTimeout(report.waiting);
    report.waiting = undefined;
    if (report.said.trim()) this.saveLiveReport(report);
    else this.cb.onUnsaid?.(report.key);
  }

  private saveLiveReport(report: LiveReport): void {
    const said = report.said.replace(/\s+/g, ' ').trim().slice(0, LIVE_TRANSCRIPT_MAX_LENGTH).trim();
    if (!said || said.length <= (report.saved ?? 0)) return;
    report.saved = said.length;
    this.cb.onSaid?.(report.key, said);
    if (report.threadId && report.messageId) {
      const saving: Promise<void> = saveLiveTranscript(this.token, report.threadId, report.messageId, said)
        .catch((e: unknown) => vlog.warn('live transcript not saved', { message: (e as Error).message }))
        .finally(() => {
          if (this.liveSaving === saving) this.liveSaving = null;
        });
      this.liveSaving = saving;
    }
  }

  private tellLive(text: string): void {
    this.live?.send({ type: 'session.instructions.append', event_id: `tell_${++this.callSeq}`, delegation_id: null, content: text });
  }

  private hold(line: string): void {
    this.heldLine = line;
    this.cb.onLine({ role: 'user', text: line });
    this.log('user', line, 'typed');
  }

  private showOtherParts(): void {
    if (this.pendingOnScreen.length === 0) return;
    const text = this.pendingOnScreen.join('\n\n');
    this.cb.onLine({ role: 'assistant', text, unspoken: true });
    this.log('assistant', text, 'on_screen');
    this.pendingOnScreen = [];
  }

  private async execute(
    sessionId: string,
    callId: string,
    pick: { name: string; customerName: string | null; category?: string | null },
    rest: RealtimeToolCallRequest['arguments'] = {},
    turnId?: string,
    exchangeId?: string,
  ): Promise<RealtimeToolCallResult> {
    try {
      const generation = this.generation;
      const result = await callTool(this.token, {
        // a server that restarted mid-session takes the conversation back from these, and only for the rep it belongs to
        ...this.conversation(),
        sessionId,
        callId,
        name: pick.name,
        turnId,
        exchangeId,
        arguments: { ...rest, customerName: pick.customerName, category: pick.category ?? null },
      });
      if (generation === this.generation && result.threadId) this.cb.onThread?.(result.threadId);
      return result;
    } catch (e) {
      const fail = toolCallFailure(e instanceof ToolCallFailed ? e.status : null);
      const msg = fail.worthRetrying ? fail.spoken : `${fail.spoken} Do not offer to try again.`;
      return { callId, ok: false, outcome: 'refused', spoken: msg, written: fail.spoken, figures: [], asOf: null, refused: false };
    }
  }

  private speak(text: string): void {
    this.log('assistant', text, 'tts');
    this.speakingText = text;
    this.dispatch({ type: 'MODEL_SPEAKING' });
    const done = (): void => {
      this.echoGuardText = text;
      this.echoGuardUntil = Date.now() + ECHO_GRACE_MS;
      this.speakingText = null;
      if (this.state === 'model_speaking') this.dispatch({ type: 'MODEL_DONE' });
      this.armRecognition();
    };
    if (!speak(text, done)) done();
  }

  private stopRecognition(): void {
    const rec = this.recognition;
    this.recognition = null;
    this.recRunning = false;
    this.connected = false;
    this.endTurn();
    if (!rec) return;
    vlog.debug('stopping recognition');
    // drop the handlers first so the teardown does not re-arm the mic
    rec.onend = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onstart = null;
    rec.onaudiostart = null;
    rec.onspeechstart = null;
    rec.onnomatch = null;
    try {
      rec.abort();
    } catch {
      // not running
    }
  }
}

// a question back gets no thumbs, on this path as on a typed reply
function rated(result: RealtimeToolCallResult): string | undefined {
  return result.outcome === 'clarify' ? undefined : result.correlationId;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function capitalise(s: string): string {
  return s.replace(/(^\s*|[.!?]\s+)([a-z])/g, (_m, pre: string, c: string) => pre + c.toUpperCase());
}

// mirrors the backend's category taxonomy and off-topic gate
function pickTool(text: string): {
  name: string;
  customerName: string | null;
  category: string | null;
  offTopic: boolean;
} {
  const t = text.toLowerCase();
  if (/\b(recipe|cake|bake|cook|tyre|tire|weather|football|joke|poem|holiday|film|movie)\b/.test(t)) {
    return { name: '', customerName: null, category: null, offTopic: true };
  }
  const category = pickCategory(t);
  return {
    name: category ? 'GetWhispersByCategory' : 'GetCustomerBriefing',
    customerName: extractCustomer(text),
    category,
    offTopic: false,
  };
}

function pickCategory(t: string): string | null {
  if (/\b(pricing|price|margin|discount|override|profit)\b/.test(t)) return 'Pricing';
  if (/\b(trend|trending|declin|dropping|falling|year over year)\b/.test(t)) return 'Trending';
  if (/\b(order|orders|returns?|invoice|delivery|operations)\b/.test(t)) return 'Operations';
  if (/\b(stock|inventory|reorder|lead time)\b/.test(t)) return 'Inventory';
  if (/\b(this month|last month|monthly)\b/.test(t)) return 'Monthly';
  if (/\b(revenue|sales|buying|wallet|opportunit|spend|purchas)\b/.test(t)) return 'Revenue';
  return null;
}

const STOP = new Set(['what', 'when', 'how', 'who', 'is', 'the', 'my', 'me', 'give', 'brief', 'about', 'product']);

function extractCustomer(text: string): string | null {
  const after = text.match(/\b(?:on|with|for|about|of)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/);
  if (after) return after[1].replace(/'s$/, '').trim();
  const possessive = text.match(/\b([A-Z][a-zA-Z]+)'s\b/);
  if (possessive) return possessive[1];
  const caps = text.match(/\b[A-Z][a-zA-Z]{2,}\b/g);
  const pick = caps?.find((w) => !STOP.has(w.toLowerCase()));
  return pick ?? null;
}

// ---- minimal SpeechRecognition typing (not in the standard DOM lib) ----

interface SpeechResult {
  readonly isFinal: boolean;
  readonly [index: number]: { readonly transcript: string } | undefined;
}

export interface SpeechResultEvent {
  readonly resultIndex: number;
  readonly results: { readonly length: number; readonly [index: number]: SpeechResult };
}

interface SpeechLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onstart: (() => void) | null;
  onaudiostart: (() => void) | null;
  onspeechstart: (() => void) | null;
  onnomatch: (() => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onresult: ((ev: SpeechResultEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechCtor = new () => SpeechLike;

function getSpeechRecognition(): SpeechCtor | null {
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}
