import type { RealtimeRateLimit, RealtimeSessionResponse, RealtimeTurnReport, RealtimeUsage, RealtimeUsageManifest } from '@nudge/shared';
import { turnWasSilent } from '@nudge/shared';
import { log } from '../log';
import { ResponseGate } from './response-gate';
import { VoiceInputGate } from './voice-input-gate';
import type { VoicePreferences } from '../voice-preferences';

const tlog = log.scope('voice');

export interface OpenAiFunctionCall {
  callId: string;
  name: string;
  args: Record<string, unknown>;
  turnId: string;
  exchangeId: string;
}

export interface OpenAiConnectArgs {
  session: RealtimeSessionResponse;
  stream: MediaStream;
  onFunctionCall: (call: OpenAiFunctionCall) => void;
  onTranscript: (role: 'user' | 'assistant', text: string) => void;
  onAssistantDelta: (text: string) => void;
  onModelSpeaking: () => void;
  onModelDone: () => void;
  onUserSpeechStarted: () => void;
  onTurnFinished: (turn: RealtimeTurnReport) => void;
  onUsageFinished?: (usage: RealtimeUsageManifest) => void;
  onError: (message: string) => void;
  onDropped: (reason: string) => void;
  inputPreferences?: VoicePreferences;
  onUnclearSpeech?: () => void;
  onInputPending?: (pending: boolean) => void;
}

export interface OpenAiRealtimeHandle {
  close(): void;
  sendFunctionResult(callId: string, output: string): void;
  sendUserText(text: string): boolean;
  interrupt(): void;
  beginPushToTalk(): boolean;
  endPushToTalk(cancelled?: boolean): void;
  // resolves once the rep's words have arrived, or after the wait, since a tool call can land before its own transcript
  heardSettled(waitMs: number): Promise<void> | null;
  // asks the model for the answer again after it went quiet, false when the line is already closed
  askAgain(): boolean;
  // a lookup of this response still running, so its answer is not due yet
  lookupsPending(): boolean;
  // says one short line in Nudge's own voice while a lookup runs, kept out of the conversation and the transcript; false when it could not be said now
  sayAside(text: string): boolean;
  // stops a heads-up being said or about to be, and leaves any other response alone
  cancelAside(): void;
}

export async function connectOpenAiRealtime(a: OpenAiConnectArgs): Promise<OpenAiRealtimeHandle> {
  const { session, stream } = a;
  if (!session.clientSecret || !session.realtimeUrl) {
    throw new Error('missing client secret for openai realtime');
  }
  const { clientSecret, realtimeUrl } = session;

  const releaseMicrophone = (): void => {
    for (const track of stream.getTracks()) track.stop();
  };

  const pc = new RTCPeerConnection();
  const audioEl = document.createElement('audio');
  audioEl.autoplay = true;
  pc.ontrack = (e) => {
    audioEl.srcObject = e.streams[0];
    a.onModelSpeaking();
  };
  for (const track of stream.getTracks()) pc.addTrack(track, stream);
  let input: VoiceInputGate | undefined;

  try {
    return await negotiate();
  } catch (e) {
    input?.close();
    pc.close();
    releaseMicrophone();
    throw e;
  }

  async function negotiate(): Promise<OpenAiRealtimeHandle> {
    const playing: Playing = {
      itemId: null,
      startedAt: 0,
      text: '',
      turn: emptyTurn(),
      exchangeId: newTurnId(),
      heard: null,
      phantomHeard: 0,
      said: null,
      rateLimits: [],
      awaitingHeard: null,
      heardWaiters: [],
      lookups: new Set(),
      aside: 'none',
      asideCancelled: false,
      turnIds: new Set(),
      finishedTurnIds: new Set(),
      transcriptionIds: new Set(),
      finishedTranscriptionIds: new Set(),
      pendingResponses: 0,
    };

    const channel = pc.createDataChannel('oai-events');
    // a lookup that returns while a response is running waits for it, since sending it then is refused
    playing.gate = new ResponseGate(() => {
      playing.pendingResponses += 1;
      channel.send(JSON.stringify({ type: 'response.create' }));
    });
    const preferences = a.inputPreferences ?? { inputMode: 'hands-free', noiseReduction: 'near_field' };
    const setMicrophone = (enabled: boolean): void => {
      for (const track of stream.getAudioTracks?.() ?? []) track.enabled = enabled;
    };
    playing.input = new VoiceInputGate(
      preferences.inputMode,
      (event) => {
        if (channel.readyState === 'open') channel.send(JSON.stringify(event));
      },
      setMicrophone,
      (text) => {
        playing.heard = text;
        playing.exchangeId = newTurnId();
        a.onTranscript('user', text);
        heardArrived(playing);
        a.onUserSpeechStarted();
        playing.gate?.request();
      },
      (unclear) => {
        heardArrived(playing);
        if (unclear) a.onUnclearSpeech?.();
      },
      a.onInputPending,
    );
    input = playing.input;
    playing.channelCancel = () => {
      if (channel.readyState === 'open') channel.send(JSON.stringify({ type: 'response.cancel' }));
    };
    channel.onmessage = (e: MessageEvent<string>) => handleEvent(e.data, a, playing);

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    const res = await fetch(realtimeUrl, {
      method: 'POST',
      body: offer.sdp ?? '',
      headers: {
        authorization: `Bearer ${clientSecret}`,
        'content-type': 'application/sdp',
      },
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const message = `realtime connect ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`;
      a.onError(message);
      throw new Error(message);
    }
    await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
    // a line typed while the channel is still opening would be refused and lost
    await channelOpen(channel, CHANNEL_OPEN_MS);
    channel.send(
      JSON.stringify({
        type: 'session.update',
        session: {
          type: 'realtime',
          audio: {
            input: {
              noise_reduction: { type: preferences.noiseReduction },
              turn_detection:
                preferences.inputMode === 'push-to-talk'
                  ? null
                  : {
                      type: 'server_vad',
                      threshold: 0.65,
                      prefix_padding_ms: 300,
                      silence_duration_ms: 650,
                      create_response: false,
                      interrupt_response: false,
                    },
            },
          },
        },
      }),
    );

    let closing = false;
    let dropped = false;
    let flicker: ReturnType<typeof setTimeout> | null = null;
    const drop = (reason: string): void => {
      if (closing || dropped) return;
      dropped = true;
      if (flicker) clearTimeout(flicker);
      a.onDropped(reason);
    };
    channel.onclose = () => drop('event channel closed');
    channel.onclosing = () => drop('event channel closing');
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      if (state === 'failed') drop('connection failed');
      // disconnected often comes back by itself, so only one that lasts is a drop
      else if (state === 'disconnected') flicker ??= setTimeout(() => drop('connection lost'), DISCONNECTED_MS);
      else if (state === 'connected' && flicker) {
        clearTimeout(flicker);
        flicker = null;
      }
    };

    return {
      close() {
        if (closing) return;
        closing = true;
        playing.input?.close();
        playing.input = undefined;
        playing.gate = undefined;
        if (flicker) clearTimeout(flicker);
        audioEl.srcObject = null;
        // closing the peer does not stop the tracks it was fed, so without this the microphone stays open after the session ends
        releaseMicrophone();
        const finish = (): void => {
          a.onUsageFinished?.({
            turnIds: [...playing.turnIds],
            transcriptionIds: [...playing.transcriptionIds],
            final:
              !dropped &&
              playing.pendingResponses === 0 &&
              playing.turn.createdAt === 0 &&
              playing.aside === 'none' &&
              playing.turnIds.size === playing.finishedTurnIds.size &&
              playing.transcriptionIds.size === playing.finishedTranscriptionIds.size,
          });
          channel.close();
          pc.close();
        };
        if (
          (playing.pendingResponses > 0 ||
            playing.turn.createdAt > 0 ||
            playing.aside !== 'none' ||
            playing.transcriptionIds.size !== playing.finishedTranscriptionIds.size) &&
          channel.readyState === 'open'
        ) {
          // Stop audio immediately, but give cancellation's response.done a chance to deliver its bill.
          const timer = setTimeout(() => {
            tlog.warn('realtime closed before final usage arrived', { sessionId: a.session.sessionId });
            finish();
          }, 3000);
          channel.onmessage = (e: MessageEvent<string>) => {
            handleEvent(e.data, a, playing);
            if (
              playing.pendingResponses === 0 &&
              playing.turn.createdAt === 0 &&
              playing.aside === 'none' &&
              playing.transcriptionIds.size === playing.finishedTranscriptionIds.size
            ) {
              clearTimeout(timer);
              finish();
            }
          };
          playing.channelCancel?.();
        } else finish();
      },
      beginPushToTalk() {
        return playing.input?.begin() ?? false;
      },
      endPushToTalk(cancelled = false) {
        playing.input?.end(cancelled);
      },
      heardSettled(waitMs: number): Promise<void> | null {
        if (playing.awaitingHeard === null) return null;
        return new Promise<void>((done) => {
          const timer = setTimeout(done, waitMs);
          playing.heardWaiters.push(() => {
            clearTimeout(timer);
            done();
          });
        });
      },
      sendFunctionResult(callId: string, output: string) {
        channel.send(
          JSON.stringify({
            type: 'conversation.item.create',
            item: { type: 'function_call_output', call_id: callId, output },
          }),
        );
        playing.lookups.delete(callId);
        // answered after the first of two lookups, the model says half, says the rest is still running, then says it all again
        if (playing.lookups.size === 0) playing.gate?.request();
      },
      askAgain(): boolean {
        if (channel.readyState !== 'open') return false;
        playing.gate?.request();
        return true;
      },
      lookupsPending(): boolean {
        return playing.lookups.size > 0;
      },
      sayAside(text: string): boolean {
        if (channel.readyState !== 'open' || playing.aside !== 'none') return false;
        return (
          playing.gate?.tryAside(() => {
            playing.aside = 'requested';
            playing.asideCancelled = false;
            playing.asideTurn = { ...emptyTurn(), exchangeId: playing.exchangeId };
            playing.pendingResponses += 1;
            channel.send(JSON.stringify(headsUpRequest(text)));
          }) ?? false
        );
      },
      cancelAside(): void {
        if (playing.aside === 'requested') playing.asideCancelled = true;
        else if (playing.aside === 'playing' && channel.readyState === 'open') {
          channel.send(JSON.stringify({ type: 'response.cancel' }));
        }
      },
      sendUserText(text: string): boolean {
        if (channel.readyState !== 'open') return false;
        channel.send(
          JSON.stringify({
            type: 'conversation.item.create',
            item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
          }),
        );
        playing.gate?.request();
        return true;
      },
      interrupt() {
        if (channel.readyState !== 'open') return;
        // with WebRTC the audio is a live stream, so there is no local buffer to drain
        channel.send(JSON.stringify({ type: 'response.cancel' }));
        if (playing.itemId) {
          channel.send(
            JSON.stringify({
              type: 'conversation.item.truncate',
              item_id: playing.itemId,
              content_index: 0,
              audio_end_ms: Math.max(0, Date.now() - playing.startedAt),
            }),
          );
          playing.itemId = null;
        }
      },
    };
  }
}

interface RealtimeEventShape {
  type?: string;
  code?: string;
  message?: string;
  error?: { message?: string; type?: string };
  response?: {
    id?: string;
    status?: string;
    metadata?: Record<string, string> | null;
    status_details?: { error?: { message?: string; code?: string; type?: string } };
    usage?: RawUsage;
  };
  name?: string;
  arguments?: string;
  call_id?: string;
  transcript?: string;
  delta?: string;
  item_id?: string;
  usage?: RawUsage;
  audio_start_ms?: number;
  audio_end_ms?: number;
  logprobs?: { logprob: number }[];
  item?: { id?: string };
  rate_limits?: { name?: string; limit?: number; remaining?: number; reset_seconds?: number }[];
}

// the detail objects are absent on a response that failed before it produced anything
interface RawUsage {
  type?: string;
  seconds?: number;
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  input_token_details?: {
    cached_tokens?: number;
    text_tokens?: number;
    audio_tokens?: number;
    image_tokens?: number;
    cached_tokens_details?: { text_tokens?: number; audio_tokens?: number; image_tokens?: number };
  };
  output_token_details?: { text_tokens?: number; audio_tokens?: number };
}

export function readUsage(raw: RawUsage | undefined, transcription = false): RealtimeUsage | null {
  if (!raw) return null;
  const inputs = raw.input_token_details ?? {};
  const outputs = raw.output_token_details ?? {};
  return {
    inputTokens: raw.input_tokens ?? 0,
    outputTokens: raw.output_tokens ?? 0,
    totalTokens: raw.total_tokens ?? 0,
    cachedInputTokens: inputs.cached_tokens ?? 0,
    cachedInputTextTokens: inputs.cached_tokens_details?.text_tokens,
    cachedInputAudioTokens: inputs.cached_tokens_details?.audio_tokens,
    cachedInputImageTokens: inputs.cached_tokens_details?.image_tokens,
    inputImageTokens: inputs.image_tokens,
    ...(raw.type === 'duration' ? { audioSeconds: raw.seconds } : {}),
    inputTextTokens: inputs.text_tokens ?? 0,
    inputAudioTokens: inputs.audio_tokens ?? 0,
    outputTextTokens: outputs.text_tokens ?? (transcription ? (raw.output_tokens ?? 0) : 0),
    outputAudioTokens: outputs.audio_tokens ?? 0,
  };
}

interface Playing {
  itemId: string | null;
  startedAt: number;
  text: string;
  turn: TurnTally;
  exchangeId: string;
  // the transcription can land either side of the response starting, so it is held outside the turn and attached when the turn ends
  heard: string | null;
  phantomHeard?: number;
  said: string | null;
  rateLimits: RealtimeRateLimit[];
  awaitingHeard: string | null;
  heardWaiters: (() => void)[];
  gate?: ResponseGate;
  input?: VoiceInputGate;
  lookups: Set<string>;
  // A heads-up is billed, but does not reach the transcript or conversation state.
  aside: 'none' | 'requested' | 'playing';
  asideCancelled: boolean;
  asideTurn?: TurnTally;
  channelCancel?: () => void;
  turnIds: Set<string>;
  finishedTurnIds: Set<string>;
  transcriptionIds: Set<string>;
  finishedTranscriptionIds: Set<string>;
  pendingResponses: number;
}

interface TurnTally {
  turnId: string;
  exchangeId: string;
  createdAt: number;
  audioDeltas: number;
  textDeltas: number;
  firstAudioMs: number | null;
  firstTextMs: number | null;
  toolCalls: { callId: string; name: string }[];
  usage: RealtimeUsage | null;
}

export function emptyTurn(): TurnTally {
  return {
    turnId: newTurnId(),
    exchangeId: '',
    createdAt: 0,
    audioDeltas: 0,
    textDeltas: 0,
    firstAudioMs: null,
    firstTextMs: null,
    toolCalls: [],
    usage: null,
  };
}

// older browsers may not have randomUUID on an insecure origin, and a turn without an id is worse than an ugly one
function newTurnId(): string {
  return typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID()
    : `t-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

function buildReport(
  p: Playing,
  session: RealtimeSessionResponse,
  status: string | undefined,
  failure: string | undefined,
): RealtimeTurnReport {
  const t = p.turn;
  const endedAt = Date.now();
  return {
    turnId: t.turnId,
    ...(t.exchangeId ? { exchangeId: t.exchangeId } : {}),
    sessionId: session.sessionId,
    model: session.config?.model ?? null,
    startedAt: t.createdAt > 0 ? t.createdAt : endedAt,
    endedAt,
    status: status ?? 'unknown',
    failure: failure ?? null,
    heard: p.heard,
    phantomHeard: p.phantomHeard ?? 0,
    said: p.said ?? (p.text.trim() || null),
    toolCalls: t.toolCalls,
    usage: t.usage,
    firstTextMs: t.firstTextMs,
    firstAudioMs: t.firstAudioMs,
    textDeltas: t.textDeltas,
    audioDeltas: t.audioDeltas,
    rateLimits: p.rateLimits,
  };
}

function reportTurn(r: RealtimeTurnReport): void {
  const line = {
    status: r.status,
    failure: r.failure,
    audioDeltas: r.audioDeltas,
    textDeltas: r.textDeltas,
    firstAudioMs: r.firstAudioMs,
    firstTextMs: r.firstTextMs,
    toolCalls: r.toolCalls.length,
    tookMs: r.endedAt - r.startedAt,
    totalTokens: r.usage?.totalTokens ?? null,
    cachedInputTokens: r.usage?.cachedInputTokens ?? null,
    tpmRemaining: r.rateLimits.find((l) => l.name.includes('token'))?.remaining ?? null,
  };
  // a response whose only output is a function call is silent by design, and audio rides the media track, apart from the data channel
  if (turnWasSilent(r)) tlog.error('the model finished a turn without speaking a word', line);
  else if (r.failure) tlog.error('a turn that spoke still came back failed', line);
  else tlog.info('turn finished', line);
}

// the output event names changed between beta and GA and nothing errors when they do not match, they never fire
function handleEvent(raw: string, a: OpenAiConnectArgs, playing: Playing): void {
  let evt: RealtimeEventShape;
  try {
    evt = JSON.parse(raw);
  } catch {
    return;
  }
  if (evt.type === 'response.created') playing.pendingResponses = Math.max(0, playing.pendingResponses - 1);
  if (evt.type === 'response.done' && evt.response?.id && playing.finishedTurnIds.has(evt.response.id)) return;
  if (evt.type === 'input_audio_buffer.committed' && evt.item_id) playing.transcriptionIds.add(`transcription:${evt.item_id}`);
  if (
    evt.type === 'conversation.item.input_audio_transcription.completed' ||
    evt.type === 'conversation.item.input_audio_transcription.failed'
  ) {
    const id = `transcription:${evt.item_id ?? newTurnId()}`;
    playing.transcriptionIds.add(id);
    playing.finishedTranscriptionIds.add(id);
    a.onTurnFinished({
      ...buildReport(
        {
          ...playing,
          turn: { ...emptyTurn(), turnId: id, createdAt: Date.now(), usage: readUsage(evt.usage, true) },
          heard: null,
          said: null,
          text: '',
        },
        a.session,
        evt.type.endsWith('completed') ? 'completed' : 'failed',
        evt.error?.message,
      ),
      model: a.session.config.transcriptionModel ?? 'gpt-transcribe',
      purpose: 'transcription',
    });
  }
  if (playing.input?.event(evt)) return;
  if (asideEvent(evt, playing, a)) return;
  switch (evt.type) {
    case 'response.created':
      playing.gate?.started();
      playing.turn = emptyTurn();
      playing.turn.turnId = evt.response?.id ?? playing.turn.turnId;
      playing.turnIds.add(playing.turn.turnId);
      playing.turn.createdAt = Date.now();
      // taken when the response starts, since the rep can speak again before it finishes
      playing.turn.exchangeId = playing.exchangeId;
      playing.said = null;
      return;
    case 'error': {
      const message = evt.error?.message ?? evt.message ?? 'realtime error';
      tlog.error('realtime error event', { code: evt.code, message, kind: evt.error?.type });
      if (!BENIGN.test(message)) a.onError(message);
      return;
    }
    case 'response.function_call_arguments.done':
      playing.turn.toolCalls.push({ callId: evt.call_id ?? '', name: evt.name ?? '' });
      playing.lookups.add(evt.call_id ?? '');
      playing.gate?.withdraw();
      a.onFunctionCall({
        callId: evt.call_id ?? '',
        name: evt.name ?? '',
        args: safeParse(evt.arguments),
        turnId: playing.turn.turnId,
        exchangeId: playing.turn.exchangeId,
      });
      return;
    case 'response.output_item.added':
      playing.itemId = evt.item?.id ?? null;
      playing.startedAt = Date.now();
      playing.text = '';
      return;
    case 'response.output_audio.delta':
      if (playing.startedAt === 0) playing.startedAt = Date.now();
      playing.turn.audioDeltas += 1;
      if (playing.turn.firstAudioMs === null && playing.turn.createdAt > 0) {
        playing.turn.firstAudioMs = Date.now() - playing.turn.createdAt;
      }
      return;
    case 'response.output_audio_transcript.delta':
      if (evt.delta) {
        playing.text += evt.delta;
        playing.turn.textDeltas += 1;
        if (playing.turn.firstTextMs === null && playing.turn.createdAt > 0) {
          playing.turn.firstTextMs = Date.now() - playing.turn.createdAt;
        }
        a.onAssistantDelta(playing.text);
      }
      return;
    case 'response.output_audio_transcript.done':
      playing.text = '';
      a.onAssistantDelta('');
      if (evt.transcript) {
        playing.said = evt.transcript;
        a.onTranscript('assistant', evt.transcript);
      }
      return;
    case 'rate_limits.updated':
      playing.rateLimits = (evt.rate_limits ?? []).map((l) => ({
        name: l.name ?? 'unknown',
        limit: l.limit ?? 0,
        remaining: l.remaining ?? 0,
        resetSeconds: l.reset_seconds ?? 0,
      }));
      return;
    case 'response.done': {
      playing.turn.usage = readUsage(evt.response?.usage);
      const report = buildReport(
        playing,
        a.session,
        evt.response?.status,
        [evt.response?.status_details?.error?.type, evt.response?.status_details?.error?.code, evt.response?.status_details?.error?.message]
          .filter(Boolean)
          .join(' / ') || undefined,
      );
      reportTurn(report);
      playing.finishedTurnIds.add(report.turnId);
      a.onTurnFinished(report);
      // a turn cut off partway never emits its transcript, and those are the turns worth checking most, so what was said is kept
      if (playing.text.trim().length > 0) a.onTranscript('assistant', cutOff(playing.text));
      playing.itemId = null;
      playing.startedAt = 0;
      playing.text = '';
      playing.heard = null;
      playing.said = null;
      playing.turn = emptyTurn();
      a.onAssistantDelta('');
      a.onModelDone();
      playing.gate?.finished();
      return;
    }
    default:
      if (evt.type && !IGNORED.has(evt.type)) {
        tlog.debug('unhandled realtime event', { type: evt.type });
      }
      return;
  }
}

export const HEADS_UP_METADATA = 'heads_up';

// out of band and with no input, so the model hears nothing of the conversation, says only the line, and keeps no memory of it
export function headsUpRequest(text: string): Record<string, unknown> {
  return {
    type: 'response.create',
    response: {
      conversation: 'none',
      metadata: { nudge: HEADS_UP_METADATA },
      output_modalities: ['audio'],
      // the session's tool definitions are ~8,400 tokens billed uncached on every heads-up, and a sentence read aloud needs none of them
      tools: [],
      tool_choice: 'none',
      input: [],
      instructions: `Say exactly this sentence, word for word, in your usual voice and pace, and say nothing else: "${text}"`,
    },
  };
}

// handles every event of a heads-up response, so the rest of the handler only ever sees real turns
function asideEvent(evt: RealtimeEventShape, playing: Playing, a: OpenAiConnectArgs): boolean {
  if (playing.aside === 'none') return false;
  switch (evt.type) {
    case 'response.created':
      // only a heads-up can be created while one is requested, since every response goes through the gate
      if (playing.aside !== 'requested' && evt.response?.metadata?.nudge !== HEADS_UP_METADATA) return false;
      playing.aside = 'playing';
      playing.asideTurn!.createdAt = Date.now();
      playing.asideTurn!.turnId = evt.response?.id ?? playing.asideTurn!.turnId;
      playing.turnIds.add(playing.asideTurn!.turnId);
      if (playing.asideCancelled) playing.channelCancel?.();
      return true;
    case 'response.output_item.added':
      return playing.aside === 'playing';
    case 'response.output_audio.delta':
      if (playing.aside !== 'playing') return false;
      playing.asideTurn!.audioDeltas += 1;
      playing.asideTurn!.firstAudioMs ??= Date.now() - playing.asideTurn!.createdAt;
      return true;
    case 'response.output_audio_transcript.delta':
      if (playing.aside !== 'playing') return false;
      playing.asideTurn!.textDeltas += 1;
      playing.asideTurn!.firstTextMs ??= Date.now() - playing.asideTurn!.createdAt;
      return true;
    case 'response.output_audio_transcript.done':
    case 'response.content_part.added':
    case 'response.content_part.done':
    case 'response.output_item.done':
    case 'response.output_audio.done':
      return playing.aside === 'playing';
    case 'response.done':
      if (playing.aside !== 'playing') return false;
      playing.asideTurn!.usage = readUsage(evt.response?.usage);
      playing.finishedTurnIds.add(playing.asideTurn!.turnId);
      a.onTurnFinished({
        ...buildReport(
          { ...playing, turn: playing.asideTurn!, heard: null, said: null, text: '' },
          a.session,
          evt.response?.status,
          evt.response?.status_details?.error?.message,
        ),
        purpose: 'heads_up',
      });
      tlog.info('heads-up said', { status: evt.response?.status ?? 'unknown' });
      playing.aside = 'none';
      playing.asideCancelled = false;
      playing.gate?.finished();
      return true;
    case 'error':
      // refused before it began, so no done will come to free the gate for the answer
      if (playing.aside !== 'requested') return false;
      tlog.warn('heads-up refused', { message: evt.error?.message ?? evt.message ?? 'unknown' });
      playing.aside = 'none';
      playing.asideCancelled = false;
      playing.gate?.finished();
      return true;
    default:
      return false;
  }
}

// a reply the rep talked over stops mid-sentence, and on screen it reads as broken unless it is shown as cut off
export function cutOff(text: string): string {
  const said = text.trimEnd();
  return /[.?!]$/.test(said) ? said : `${said}...`;
}

// interrupt() checks the state first, but the model can finish between that check and the cancel arriving, and the race is unavoidable
const BENIGN = /Cancellation failed: no active response found/i;

const IGNORED = new Set([
  'session.created',
  'session.updated',
  'conversation.item.added',
  'conversation.item.done',
  'response.output_item.done',
  'response.content_part.added',
  'response.content_part.done',
  'response.function_call_arguments.delta',
  'response.output_audio.done',
  'output_audio_buffer.started',
  'output_audio_buffer.stopped',
  'input_audio_buffer.speech_stopped',
]);

// far longer than the second or so it takes, and short enough that a channel that never opens fails
const CHANNEL_OPEN_MS = 10000;
// long enough for a phone handing over between networks to come back by itself
const DISCONNECTED_MS = 5000;

function channelOpen(channel: RTCDataChannel, waitMs: number): Promise<void> {
  if (channel.readyState === 'open') return Promise.resolve();
  return new Promise<void>((done, fail) => {
    const settle = (error: Error | null): void => {
      clearTimeout(timer);
      channel.onopen = null;
      channel.onclose = null;
      if (error) fail(error);
      else done();
    };
    const timer = setTimeout(() => settle(new Error(`realtime event channel did not open in ${waitMs / 1000}s`)), waitMs);
    channel.onopen = () => settle(null);
    channel.onclose = () => settle(new Error('realtime event channel closed before it opened'));
  });
}

function heardArrived(playing: Playing): void {
  playing.awaitingHeard = null;
  const waiting = playing.heardWaiters.splice(0);
  for (const go of waiting) go();
}

function safeParse(s: string | undefined): Record<string, unknown> {
  if (!s) return {};
  try {
    return JSON.parse(s) as Record<string, unknown>;
  } catch {
    return {};
  }
}
