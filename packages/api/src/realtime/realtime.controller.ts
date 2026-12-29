import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Inject,
  Logger,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type {
  PermissionScope,
  RealtimeSessionRequest,
  RealtimeSessionResponse,
  RealtimeToolCallRequest,
  RealtimeToolCallResult,
  RealtimeTranscriptAck,
  RealtimeTranscriptRequest,
  RealtimeDiagnosticsRequest,
  RealtimeReaderResponse,
  RealtimeTurnReport,
  RealtimeUsageManifest,
  VoiceModelChoice,
  LiveSessionRequest,
  LiveSessionResponse,
  LiveUsageReport,
} from '@nudge/shared';
import { bannedPhrasesIn, DIAGNOSTICS_MAX_LINES, keptWithSources, REALTIME_SESSION_MODELS, VOICE_MODEL_CHOICES } from '@nudge/shared';
import { AuthGuard } from '../auth/auth.guard';
import { VoiceAccessGuard } from '../common/voice-access';
import { CorrelationId, CurrentScope, ReceivedAt } from '../common/request.decorators';
import { TelemetryService } from '../common/telemetry.service';
import { TranscriptLog } from '../common/transcript.log';
import { DiagnosticsLog, turnLine } from '../common/diagnostics.log';
import { GroundingMonitor } from '../common/grounding.monitor';
import { REALTIME_BROKER } from './realtime.broker';
import type { RealtimeBroker } from './realtime.broker';
import { RealtimeService, spokenCall } from './realtime.service';
import type { ToolCallOutcome } from './realtime.service';
import type { TraceEvent } from '../common/telemetry.service';
import { saidForTheLedger, SpokenLedger } from './spoken-ledger';
import { VoiceSessionTracker } from './voice-session.tracker';
import { VoiceThreads } from './voice-threads';
import { diagnosticsBody, liveUsageBody, toolCallBody, transcriptBody, turnBody, usageManifestBody } from './voice-bodies';
import { sourceRefs } from '../conversation/source-tables';

@Controller('api/realtime')
@UseGuards(VoiceAccessGuard)
export class RealtimeController {
  constructor(
    @Inject(REALTIME_BROKER) private readonly broker: RealtimeBroker,
    private readonly realtime: RealtimeService,
    private readonly telemetry: TelemetryService,
    private readonly transcript: TranscriptLog,
    private readonly ledger: SpokenLedger,
    private readonly voiceSessions: VoiceSessionTracker,
    private readonly grounding: GroundingMonitor,
    private readonly diagnostics: DiagnosticsLog,
    // last and optional, so the tests that build this by hand need no change
    private readonly voiceThreads?: VoiceThreads,
  ) {}

  private readonly logger = new Logger('realtime');
  private readonly reattaching = new Map<string, Promise<void>>();

  // a restart forgets open sessions mid-call, so the conversation a call names is taken back if it's the caller's own; null means there's nothing to wait for
  private reattach(scope: PermissionScope, sessionId: string, claimed: RealtimeSessionRequest): Promise<void> | null {
    const pending = this.reattaching.get(sessionId);
    if (pending) return pending;
    const threadId = claimedId(claimed.threadId);
    if (!this.voiceThreads || !threadId || this.voiceSessions.knows(sessionId)) return null;
    const conversationId = claimedId(claimed.conversationId);
    const conversation: RealtimeSessionRequest = conversationId ? { conversationId, threadId } : { threadId };
    const work = this.takeBack(scope, sessionId, conversation, threadId, this.voiceThreads).finally(() =>
      this.reattaching.delete(sessionId),
    );
    this.reattaching.set(sessionId, work);
    return work;
  }

  private async takeBack(
    scope: PermissionScope,
    sessionId: string,
    conversation: RealtimeSessionRequest,
    threadId: string,
    threads: VoiceThreads,
  ): Promise<void> {
    const owner = { tenantId: scope.tenantId, userId: scope.userId };
    let owned = false;
    try {
      owned = await threads.owns(threadId, owner);
    } catch (err) {
      this.logger.warn(`could not check the conversation of spoken session ${sessionId}, going on without it: ${(err as Error).message}`);
    }
    if (!owned || this.voiceSessions.knows(sessionId)) return;
    this.voiceSessions.start(sessionId, { tenantId: scope.tenantId, userId: scope.userId, voice: null, language: null, conversation });
    threads.resume(sessionId, owner, threadId);
    await this.realtime.conversationContext(scope, conversation);
  }

  @Post('session')
  @UseGuards(AuthGuard)
  async session(@CurrentScope() scope: PermissionScope, @Body() body?: RealtimeSessionRequest): Promise<RealtimeSessionResponse> {
    const conversation = sessionRequest(body);
    const context = conversation.conversationId ? await this.realtime.conversationContext(scope, conversation) : undefined;
    const created = await this.broker.createSession(scope, context, conversation.model);
    this.telemetry.startRealtimeSession(
      created,
      { userId: scope.userId, entityId: scope.tenantId, accounts: scope.custIds.length },
      conversation,
    );
    this.voiceSessions.start(created.sessionId, {
      tenantId: scope.tenantId,
      userId: scope.userId,
      voice: created.config.voice,
      language: created.config.language,
      conversation,
    });
    this.voiceThreads?.begin(created.sessionId, { tenantId: scope.tenantId, userId: scope.userId }, conversation.threadId);
    return created;
  }

  // GPT-Live answers the browser's WebRTC offer in the one request, and the session is tracked like any other so ending it writes its row
  @Post('live-session')
  @UseGuards(AuthGuard)
  async liveSession(@CurrentScope() scope: PermissionScope, @Body() body?: LiveSessionRequest): Promise<LiveSessionResponse> {
    const sdp: unknown = body?.sdp;
    if (typeof sdp !== 'string' || !sdp.trim() || sdp.length > SDP_CHARS) throw new BadRequestException('Invalid sdp');
    if (!this.broker.createLiveSession) throw new ServiceUnavailableException('GPT-Live needs an OpenAI key on the server');
    const conversation = sessionRequest({ conversationId: body?.conversationId, threadId: body?.threadId });
    const context = conversation.conversationId ? await this.realtime.conversationContext(scope, conversation) : undefined;
    const created = await this.broker.createLiveSession(scope, sdp, context);
    this.voiceSessions.start(created.sessionId, {
      tenantId: scope.tenantId,
      userId: scope.userId,
      voice: created.voice,
      language: null,
      conversation,
    });
    this.telemetry.startLiveSession(
      created,
      { userId: scope.userId, entityId: scope.tenantId, accounts: scope.custIds.length },
      conversation,
    );
    return created;
  }

  @Post('live-usage')
  @UseGuards(AuthGuard)
  async liveUsage(@CurrentScope() scope: PermissionScope, @Body() sent: LiveUsageReport): Promise<{ ok: true; traced: boolean }> {
    const report = liveUsageBody(sent);
    if (!this.voiceSessions.belongsTo(report.sessionId, scope)) return { ok: true, traced: false };
    const traceId = this.telemetry.recordLiveUsage(report, {
      userId: scope.userId,
      entityId: scope.tenantId,
      accounts: scope.custIds.length,
    });
    if (traceId) {
      try {
        await this.telemetry.waitForLiveUsage(report.sessionId, {
          userId: scope.userId,
          entityId: scope.tenantId,
          accounts: scope.custIds.length,
        });
      } catch {
        throw new ServiceUnavailableException('Live usage could not be saved; retry this report');
      }
    }
    const at = new Date().toISOString();
    this.diagnostics.append([
      {
        at,
        receivedAt: at,
        level: 'info',
        scope: 'live-usage',
        message: 'live usage reported',
        sessionId: report.sessionId,
        user: scope.userId,
        data: { seconds: report.seconds, final: report.final },
      },
    ]);
    return { ok: true, traced: traceId !== null };
  }

  // read aloud speaks an answer in the conversation's voice through a session of its own, and the page falls back to the browser voice without it
  @Post('reader')
  @UseGuards(AuthGuard)
  async reader(@CurrentScope() scope: PermissionScope): Promise<RealtimeReaderResponse> {
    return this.broker.createReader(scope);
  }

  @Post('end')
  @UseGuards(AuthGuard)
  async end(
    @CurrentScope() scope: PermissionScope,
    @Body() body: { sessionId: string; reason?: string; usage?: RealtimeUsageManifest },
  ): Promise<{ ok: true }> {
    const manifest = body.usage === undefined ? undefined : usageManifestBody(body.usage);
    const usageWrite = this.telemetry.endRealtimeSession(
      body.sessionId,
      { userId: scope.userId, entityId: scope.tenantId, accounts: scope.custIds.length },
      manifest,
    );
    if (this.voiceSessions.belongsTo(body.sessionId, scope)) {
      const reason = body.reason ?? 'user_stopped';
      this.telemetry.endLiveSession(
        body.sessionId,
        { userId: scope.userId, entityId: scope.tenantId, accounts: scope.custIds.length },
        reason,
      );
      const closing = this.voiceThreads?.close(body.sessionId);
      if (closing) void closing.then((threadId) => this.voiceSessions.end(body.sessionId, reason, threadId));
      else this.voiceSessions.end(body.sessionId, reason);
      // the figures a session was allowed to say die with it, or an abandoned session holds them for the life of the process
      this.ledger.end(body.sessionId);
      this.realtime.forgetSession(scope, body.sessionId);
    }
    try {
      await usageWrite;
    } catch {
      throw new ServiceUnavailableException('Realtime usage could not be saved; retry this report');
    }
    return { ok: true };
  }

  @Post('tool-call')
  @UseGuards(AuthGuard)
  async toolCall(
    @CurrentScope() scope: PermissionScope,
    @CorrelationId() correlationId: string,
    @Body() sent: RealtimeToolCallRequest,
    @ReceivedAt() receivedAt: number = Date.now(),
  ): Promise<RealtimeToolCallResult> {
    const body = toolCallBody(sent);
    const reattaching = this.reattach(scope, body.sessionId, body);
    if (reattaching) await reattaching;
    // refused before the pipeline runs or the transcript is written, so another rep's session can't be answered in or written to
    if (this.voiceSessions.heldByAnother(body.sessionId, scope)) return notYourSession(body.callId);
    // the conversation is the one the session was opened in, never one the browser or the model names in the call
    const { conversationId, threadId } = this.voiceSessions.conversation(body.sessionId, scope);
    const outcome = await this.realtime.executeToolCall(scope, { ...body, conversationId, threadId }, correlationId);
    const { result } = outcome;
    const mine = this.voiceSessions.belongsTo(body.sessionId, scope);
    // what this turn may say, the tool's own words included, or a refusal naming a date range has the model repeating dates nothing served
    if (mine) {
      this.ledger.serve(body.sessionId, result.figures, saidForTheLedger(body.name, body.arguments, result.spoken));
      this.voiceSessions.toolCall(body.sessionId);
    }
    const kept = mine && this.voiceThreads ? this.realtime.stateToKeep(scope, { sessionId: body.sessionId, conversationId }) : null;
    const location =
      mine && this.voiceThreads ? await this.voiceThreads.answered(body.sessionId, scope, outcome.answer ?? null, kept) : null;
    const event: TraceEvent = {
      ...voiceToolEvent(scope, body, correlationId, outcome, location?.threadId ?? null),
      messageId: location?.messageId ?? null,
      receivedAt,
      billingPending: Boolean(outcome.backgroundLlmCalls),
    };
    this.telemetry.record(event);
    if (outcome.backgroundLlmCalls) {
      void outcome.backgroundLlmCalls
        .then((calls) => {
          this.telemetry.recordBackgroundUsage(event, calls);
        })
        .catch((e: unknown) => new Logger('realtime').warn(`background billing update failed: ${(e as Error).message}`));
    }
    this.transcript.append({
      at: new Date().toISOString(),
      correlationId,
      sessionId: body.sessionId,
      user: scope.userId,
      channel: 'voice',
      kind: 'turn',
      outcome: result.outcome,
      asked: spokenCall(body),
      spoken: result.spoken,
      written: result.written,
    });
    // references only, each naming the spoken line the rows are saved on, and only the ones this rep may open
    const tableSources = location ? sourceRefs(outcome.answer ?? null, scope).map((source) => ({ ...source, location })) : [];
    const rated = { ...result, correlationId };
    return location && tableSources.length > 0 ? { ...rated, tableSources, sourceLocation: location } : rated;
  }

  // the realtime model answers the browser directly and this process never sees the bill
  @Post('turn')
  @UseGuards(AuthGuard)
  recordTurn(
    @CurrentScope() scope: PermissionScope,
    @Body() sent: RealtimeTurnReport,
    @CorrelationId() correlationId?: string,
  ): { ok: true; traced: boolean } {
    const body = turnBody(sent);
    if (this.voiceSessions.heldByAnother(body.sessionId, scope)) throw new ForbiddenException('not your voice session');
    const owner = { tenantId: scope.tenantId, userId: scope.userId };
    const threadId = this.voiceSessions.belongsTo(body.sessionId, scope)
      ? (this.voiceThreads?.threadOf(body.sessionId, owner) ?? null)
      : null;
    // the browser reports what it saw of the model, and never who it was
    const traceId = this.telemetry.recordVoiceTurn(
      body,
      { userId: scope.userId, entityId: scope.tenantId, accounts: scope.custIds.length },
      spokenTurnEvent(scope, body, correlationId ?? body.turnId, threadId),
    );
    this.diagnostics.append([turnLine(body, scope.userId, new Date().toISOString())]);
    return { ok: true, traced: traceId !== null };
  }

  @Post('diagnostics')
  @UseGuards(AuthGuard)
  logDiagnostics(@CurrentScope() scope: PermissionScope, @Body() sent: RealtimeDiagnosticsRequest): { ok: true; taken: number } {
    const receivedAt = new Date().toISOString();
    const body = diagnosticsBody(sent);
    // capped, since a loop in the page would otherwise write until the disk filled
    const lines = body.lines.slice(0, DIAGNOSTICS_MAX_LINES);
    this.diagnostics.append(lines.map((l) => ({ ...l, sessionId: body.sessionId, user: scope.userId, receivedAt })));
    return { ok: true, taken: lines.length };
  }

  @Post('transcript')
  @UseGuards(AuthGuard)
  async logTranscript(
    @CurrentScope() scope: PermissionScope,
    @CorrelationId() correlationId: string,
    @Body() sent: RealtimeTranscriptRequest,
  ): Promise<RealtimeTranscriptAck> {
    const body = transcriptBody(sent);
    const reattaching = this.reattach(scope, body.sessionId, body);
    if (reattaching) await reattaching;
    const mine = this.voiceSessions.belongsTo(body.sessionId, scope);
    const verdict =
      mine && body.role === 'assistant' && body.source === 'realtime_model' ? this.ledger.check(body.sessionId, body.text) : null;
    const banned = body.role === 'assistant' ? bannedPhrasesIn(body.text).map((r) => r.rule) : [];
    if (verdict) this.voiceSessions.spoke(body.sessionId, verdict.checked, verdict.ok);
    // and counted process-wide, which the session row cannot do, since it is only written once the session ends
    if (verdict?.checked) this.grounding.record(verdict.ok);
    const stateChanged =
      mine &&
      (body.source === 'realtime_model' || body.source === 'typed') &&
      this.realtime.noteUtterance(
        scope,
        body.sessionId,
        body.role,
        body.text,
        this.voiceSessions.conversation(body.sessionId, scope).conversationId,
      );

    this.transcript.append({
      at: new Date().toISOString(),
      correlationId,
      sessionId: body.sessionId,
      user: scope.userId,
      channel: 'voice',
      kind: 'utterance',
      role: body.role,
      text: body.text,
      source: body.source,
      ...(banned.length > 0 ? { bannedPhrases: banned } : {}),
      ...(verdict?.checked
        ? {
            figureCheck: {
              ok: verdict.ok,
              ...(verdict.unsupported.length > 0 ? { unsupported: verdict.unsupported } : {}),
              ...(verdict.carried.length > 0 ? { carried: verdict.carried } : {}),
            },
          }
        : {}),
    });
    // saved as the rep saw it on screen, so the conversation can be opened again from the list
    const kept = body.role === 'assistant' ? keptWithSources(body.text, body.sources, body.basis) : body.text;
    const state =
      stateChanged && body.role === 'user'
        ? this.realtime.stateToKeep(scope, { sessionId: body.sessionId, ...this.voiceSessions.conversation(body.sessionId, scope) })
        : null;
    const threadId =
      mine && this.voiceThreads
        ? await this.voiceThreads.line(body.sessionId, scope, body.role, kept, body.source === 'on_screen', undefined, state)
        : null;
    return { ok: true, threadId };
  }
}

const ID_CHARS = 200;
// a browser's WebRTC offer runs to a few kilobytes, and this bounds what one request can send on to OpenAI
const SDP_CHARS = 30_000;

// each id is checked before it keys a state or a thread, and a thread alone, as an older page sends, still carries the conversation on
export function sessionRequest(body: RealtimeSessionRequest | undefined): RealtimeSessionRequest {
  const out: RealtimeSessionRequest = {};
  for (const key of ['conversationId', 'threadId'] as const) {
    const value: unknown = body?.[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string' || !value.trim() || value.length > ID_CHARS) throw new BadRequestException(`Invalid ${key}`);
    out[key] = value;
  }
  const model: unknown = body?.model;
  if (model !== undefined && model !== null) {
    if (typeof model !== 'string' || !(VOICE_MODEL_CHOICES as readonly string[]).includes(model))
      throw new BadRequestException('Invalid model');
    if (!REALTIME_SESSION_MODELS.includes(model as VoiceModelChoice))
      throw new BadRequestException(`${model} does not run on a Realtime session`);
    out.model = model as VoiceModelChoice;
  }
  return out;
}

// a later call carries on without a conversation it can't use, where a session refuses to open on one
function claimedId(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() && value.length <= ID_CHARS ? value : undefined;
}

export const SESSION_NOT_YOURS = 'This voice session has ended. Start a new one to carry on.';

function notYourSession(callId: string): RealtimeToolCallResult {
  return {
    callId,
    ok: false,
    outcome: 'refused',
    spoken: SESSION_NOT_YOURS,
    written: SESSION_NOT_YOURS,
    figures: [],
    asOf: null,
    refused: true,
  };
}

// a turn with a lookup is logged by the lookup, and one where nothing was heard asked nothing
export function spokenTurnEvent(
  scope: PermissionScope,
  turn: RealtimeTurnReport,
  correlationId: string,
  threadId: string | null,
): TraceEvent | null {
  const heard = turn.heard?.trim();
  if (!heard || turn.toolCalls.length > 0 || turn.purpose === 'heads_up' || turn.purpose === 'transcription') return null;
  const failed = turn.failure !== null || turn.status === 'failed';
  return {
    correlationId,
    threadId,
    outcome: failed ? 'error' : 'no_tool',
    spans: failed
      ? [
          {
            correlationId,
            stage: 'answer_gen',
            status: 'error',
            durationMs: turn.endedAt - turn.startedAt,
            detail: turn.failure ?? turn.status,
          },
        ]
      : [],
    channel: 'voice',
    question: heard,
    userId: scope.userId,
    sessionId: turn.sessionId,
    tool: null,
    spoken: turn.said,
    entityId: scope.tenantId,
    accounts: scope.custIds.length,
    turnId: turn.turnId,
    exchangeId: turn.exchangeId ?? null,
    receivedAt: turn.startedAt,
    endedAt: turn.endedAt,
  };
}

export function voiceToolEvent(
  scope: PermissionScope,
  body: RealtimeToolCallRequest,
  correlationId: string,
  outcome: ToolCallOutcome,
  threadId: string | null = null,
): TraceEvent {
  const { result } = outcome;
  return {
    correlationId,
    threadId,
    outcome: result.outcome,
    spans: outcome.spans,
    channel: 'voice',
    question: (body.arguments.heard ?? body.arguments.asked ?? '').trim() || spokenCall(body),
    userId: scope.userId,
    sessionId: body.sessionId,
    intent: outcome.intent ?? undefined,
    tool: outcome.served ?? body.name,
    spokenCall: spokenCall(body),
    customerName: outcome.customerName ?? body.arguments.customerName ?? null,
    spoken: result.spoken,
    written: result.written,
    asOf: result.asOf,
    llmCalls: outcome.llmCalls ?? [],
    custId: outcome.custId,
    entityId: scope.tenantId,
    accounts: scope.custIds.length,
    assigned: scope.assignedCount ?? null,
    figures: result.figures.length,
    turnId: body.turnId ?? null,
    exchangeId: body.exchangeId ?? null,
    callId: body.callId,
  };
}
