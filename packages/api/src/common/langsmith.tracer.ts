import { Injectable, Logger } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client, RunTree } from 'langsmith';
import type {
  LiveSessionResponse,
  LiveUsageReport,
  RealtimeSessionRequest,
  RealtimeSessionResponse,
  RealtimeTurnReport,
  RealtimeUsageManifest,
} from '@nudge/shared';
import { buildTrace, buildVoiceExchangeTrace, buildVoiceTurnTrace, resolveLevel } from './trace-payload';
import { addCalls, emptyTally, liveCostSummary } from './live-cost';
import type { BackendTally } from './live-cost';
import { EXCHANGE_IDLE_MS, VoiceExchangeBuffer } from './voice-exchanges';
import { costFor, liveRateFrom, priceLlmCall, REALTIME_PRICE_VERSION } from './realtime-pricing';
import type { LlmCall } from './llm-call-log';
import type { TraceLevel, TraceRun, VoiceTurnContext } from './trace-payload';
import type { TraceEvent } from './telemetry.service';
import { setting } from './setting';

interface LiveTrace {
  root: RunTree;
  voice: RunTree;
  ctx: VoiceTurnContext;
  seconds: number | null;
  final: boolean;
  ended: boolean;
  pending: Promise<void>;
  writeError: unknown;
  backend: BackendTally;
  activeWork: Set<string>;
  backgroundWork: Set<string>;
  summaries: Map<string, RunTree>;
  finalTimer?: ReturnType<typeof setTimeout>;
  voiceReports: Map<number, RunTree>;
  backendTraces: Map<string, ExchangeTrace>;
  pendingExports: Map<string, () => Promise<void>>;
}

interface ExchangeTrace {
  root: RunTree;
  children: Map<string, RunTree>;
  pending: Promise<void>;
}

interface RealtimeTrace {
  root: RunTree;
  ctx: VoiceTurnContext;
  model: string;
  transcriptionModel: string;
  turns: Map<string, RealtimeTurnReport>;
  exchanges: Map<string, boolean>;
  backendCalls: Map<string, LlmCall[]>;
  manifest?: RealtimeUsageManifest;
  ended: boolean;
  endedAt?: number;
  rootPosted: boolean;
  pendingExports: Map<string, () => Promise<void>>;
  writeError: unknown;
  pending: Promise<void>;
  summaries: Map<string, RunTree>;
  finalTimer?: ReturnType<typeof setTimeout>;
}

// the package posts a RunTree whatever LANGSMITH_TRACING says, so the switch is read here, and unset stays on as compose defaults it to true
export function tracingSwitch(env: NodeJS.ProcessEnv = process.env): 'on' | 'no key' | 'switched off' {
  if (!setting('LANGSMITH_API_KEY', '', env)) return 'no key';
  return /^(false|0|off|no)$/i.test(setting('LANGSMITH_TRACING', '', env)) ? 'switched off' : 'on';
}

// off without a key or with LANGSMITH_TRACING=false, and metadata-only by default
@Injectable()
export class LangSmithTracer implements OnModuleDestroy {
  private readonly logger = new Logger('langsmith');
  private readonly switch = tracingSwitch();
  private readonly enabled = this.switch === 'on';
  private readonly realtimeClient = this.enabled
    ? new Client({ autoBatchTracing: false, timeout_ms: 5_000, callerOptions: { maxRetries: 2 } })
    : undefined;
  private readonly level: TraceLevel = resolveLevel();
  private readonly project = setting('LANGSMITH_PROJECT', 'nudge');
  private readonly liveRate = liveRateFrom();
  // a spoken question arrives in pieces, the responses from the browser and the lookups from here, and goes out as one run
  private readonly exchanges = new VoiceExchangeBuffer((x, id) => this.postExchange(buildVoiceExchangeTrace(x, this.level), id));
  private readonly exchangeTraces = new Map<string, ExchangeTrace>();
  private readonly exchangeWrites = new Set<Promise<void>>();
  private readonly liveSessions = new Map<string, LiveTrace>();
  // Final billing writes must be acknowledged, rather than queued in the SDK's background batch.
  private readonly liveClient = this.enabled
    ? new Client({ autoBatchTracing: false, timeout_ms: 5_000, callerOptions: { maxRetries: 2 } })
    : null;
  private readonly realtimeSessions = new Map<string, RealtimeTrace>();

  constructor() {
    if (!this.enabled) {
      this.logger.log(this.switch === 'no key' ? 'no LANGSMITH_API_KEY, tracing disabled' : 'LANGSMITH_TRACING is off, tracing disabled');
      return;
    }
    this.logger.log(`tracing -> project "${this.project}" at level "${this.level}"`);
    this.logger.log(`realtime pricing: ${REALTIME_PRICE_VERSION}; legacy NUDGE_REALTIME_PRICE_* settings are superseded by model rates`);
  }

  record(event: TraceEvent): string | null {
    if (
      !this.enabled ||
      (event.spans.length === 0 && !event.llmCalls?.length && !event.backgroundUsage && !(event.channel === 'voice' && event.exchangeId))
    )
      return null;
    const live = event.liveSessionId
      ? this.ownedLive(event.liveSessionId, { userId: event.userId, entityId: event.entityId ?? null })
      : undefined;
    if (live) {
      if (event.backgroundUsage && !event.llmCalls?.length) {
        live.backgroundWork.delete(event.correlationId);
        this.updateLive(live);
        return live.root.id;
      }
      // a lookup with model calls but no timed stages is kept, since its calls are still part of what the session cost
      const trace = buildTrace({ ...event, channel: 'voice' }, this.level);
      for (const child of trace.children) {
        trace.startedAt = Math.min(trace.startedAt, child.startedAt);
        trace.endedAt = Math.max(trace.endedAt, child.endedAt);
      }
      if (event.billingPending) live.backgroundWork.add(event.correlationId);
      else live.backgroundWork.delete(event.correlationId);
      trace.tags = trace.tags?.filter((tag) => tag !== 'model-untraced');
      trace.metadata.modelUntraced = false;
      const key = JSON.stringify([event.correlationId, Boolean(event.backgroundUsage)]);
      if (!live.backendTraces.has(key)) {
        addCalls(live.backend, event.llmCalls ?? []);
        const state: ExchangeTrace = {
          root: live.root.createChild({ name: trace.name, run_type: trace.runType, start_time: trace.startedAt }),
          children: new Map(),
          pending: Promise.resolve(),
        };
        live.backendTraces.set(key, state);
        live.pendingExports.set(key, () => writeExchange(state, state.root, trace, ''));
      }
      if (event.threadId) live.root.extra.metadata.thread_id = event.threadId;
      if (live.ended) live.root.end_time = Math.max(live.root.end_time ?? 0, trace.endedAt);
      this.updateLive(live);
      return live.root.id;
    }
    if (event.channel === 'voice' && event.exchangeId) {
      const session = this.ownedRealtime(event.sessionId, { userId: event.userId, entityId: event.entityId ?? null });
      session?.backendCalls.set(event.correlationId, event.llmCalls ?? []);
      const id = this.exchanges.addLookup(event);
      return this.ownedRealtime(event.sessionId, { userId: event.userId, entityId: event.entityId ?? null })?.root.id ?? id;
    }
    return this.post(buildTrace(event, this.level));
  }

  // a spoken turn, whose model this process never calls, so it arrives already finished
  recordVoiceTurn(turn: RealtimeTurnReport, ctx: VoiceTurnContext): string | null {
    if (!this.enabled) return null;
    const session = this.ownedRealtime(turn.sessionId, ctx);
    if (session) {
      if (session.turns.has(turn.turnId)) return session.root.id;
      turn = { ...turn, model: turn.purpose === 'transcription' ? session.transcriptionModel : session.model };
      session.turns.set(turn.turnId, turn);
    }
    if (turn.exchangeId) {
      const id = this.exchanges.addTurn(turn, ctx);
      return session?.root.id ?? id;
    }
    if (session) {
      const trace = buildVoiceTurnTrace(turn, this.level, ctx);
      const state: ExchangeTrace = {
        root: session.root.createChild({ name: trace.name, run_type: trace.runType, start_time: trace.startedAt }),
        children: new Map(),
        pending: Promise.resolve(),
      };
      this.enqueueRealtimeExport(session, turn.turnId, () => writeExchange(state, state.root, trace, ''));
      this.updateRealtime(session);
      return session.root.id;
    }
    return this.post(buildVoiceTurnTrace(turn, this.level, ctx));
  }

  startRealtimeSession(session: RealtimeSessionResponse, ctx: VoiceTurnContext, conversation: RealtimeSessionRequest): void {
    if (!this.enabled || session.mode !== 'openai') return;
    const root = new RunTree({
      id: session.sessionId,
      client: this.realtimeClient,
      name: 'nudge.voice.session',
      run_type: 'chain',
      project_name: this.project,
      inputs: {},
      tags: ['channel:voice', `model:${session.config.model}`, `user:${ctx.userId}`, ...(ctx.entityId ? [`entity:${ctx.entityId}`] : [])],
      metadata: {
        channel: 'voice',
        sessionId: session.sessionId,
        thread_id: session.sessionId,
        conversationId: conversation.conversationId ?? null,
        user: ctx.userId,
        entity: ctx.entityId,
        model: session.config.model,
        pricingVersion: REALTIME_PRICE_VERSION,
        usageComplete: false,
      },
    });
    const trace: RealtimeTrace = {
      root,
      ctx,
      model: session.config.model,
      transcriptionModel: session.config.transcriptionModel ?? 'gpt-transcribe',
      turns: new Map(),
      exchanges: new Map(),
      backendCalls: new Map(),
      ended: false,
      rootPosted: false,
      pendingExports: new Map(),
      writeError: null,
      pending: Promise.resolve(),
      summaries: new Map(),
    };
    // shortcut: keep 200 sessions for late receipts; persist this state if usage must survive server restarts.
    if (this.realtimeSessions.size >= 200) {
      const oldest = [...this.realtimeSessions].find(([, s]) => s.ended)?.[0] ?? this.realtimeSessions.keys().next().value!;
      this.realtimeSessions.delete(oldest);
    }
    this.realtimeSessions.set(session.sessionId, trace);
    trace.pending = this.ensureRealtimeRoot(trace).catch((e: unknown) => {
      trace.writeError = e;
      this.logger.warn(`realtime session trace failed: ${(e as Error).message}`);
    });
  }

  endRealtimeSession(sessionId: string, ctx: VoiceTurnContext, manifest?: RealtimeUsageManifest): void {
    const session = this.ownedRealtime(sessionId, ctx);
    if (!session) return;
    if (session.ended && !manifest && !session.writeError && session.pendingExports.size === 0) return;
    session.ended = true;
    session.endedAt ??= Date.now();
    session.finalTimer ??= setTimeout(() => this.updateRealtime(session, true), EXCHANGE_IDLE_MS);
    session.finalTimer.unref?.();
    if (manifest) session.manifest = manifest;
    this.exchanges.flushSession(sessionId, ctx);
    this.updateRealtime(session);
  }

  private ownedRealtime(id: string, ctx: Pick<VoiceTurnContext, 'userId' | 'entityId'>): RealtimeTrace | undefined {
    const session = this.realtimeSessions.get(id);
    return session?.ctx.userId === ctx.userId && session.ctx.entityId === ctx.entityId ? session : undefined;
  }

  private async ensureRealtimeRoot(session: RealtimeTrace): Promise<void> {
    if (session.rootPosted) return;
    await createRun(session.root);
    session.rootPosted = true;
  }

  private enqueueRealtimeExport(session: RealtimeTrace, id: string, work: () => Promise<void>): Promise<void> {
    session.pendingExports.set(id, work);
    session.pending = session.pending.then(() => this.exportRealtime(session, id, work));
    return session.pending;
  }

  private async exportRealtime(session: RealtimeTrace, id: string, work: () => Promise<void>): Promise<void> {
    if (session.pendingExports.get(id) !== work) return;
    try {
      await this.ensureRealtimeRoot(session);
      await work();
      if (session.pendingExports.get(id) === work) session.pendingExports.delete(id);
    } catch (e) {
      session.writeError = e;
      this.logger.warn(`realtime trace failed: ${(e as Error).message}`);
    }
  }

  async waitForRealtimeUsage(sessionId: string, ctx: Pick<VoiceTurnContext, 'userId' | 'entityId'>): Promise<void> {
    const session = this.ownedRealtime(sessionId, ctx);
    if (!session) return;
    if (session.writeError || session.pendingExports.size > 0) this.updateRealtime(session);
    let writing: Promise<void>;
    do {
      writing = session.pending;
      await writing;
    } while (writing !== session.pending);
    if (session.writeError || session.pendingExports.size > 0) throw session.writeError ?? new Error('Realtime usage export is incomplete');
    if (session.manifest?.final && !finalizedRuns.has(session.root)) throw new Error('Realtime session billing is still pending');
  }

  private updateRealtime(session: RealtimeTrace, force = false): void {
    session.pending = session.pending
      .then(async () => {
        await this.ensureRealtimeRoot(session);
        for (const [id, work] of [...session.pendingExports]) await this.exportRealtime(session, id, work);
        const turns = [...session.turns.values()];
        const costs = turns.map((turn) => costFor(turn.model, turn.usage));
        const backendCalls = [...session.backendCalls.values()].flat();
        const backendCosts = backendCalls.map(priceLlmCall);
        const missingTurns = (session.manifest?.turnIds ?? []).filter((id) => !session.turns.has(id));
        const missingTranscriptions = (session.manifest?.transcriptionIds ?? []).filter((id) => !session.turns.has(id));
        const pricingComplete = costs.every((cost) => cost !== null) && backendCosts.every((cost) => cost !== null);
        const usageComplete = Boolean(
          session.ended &&
          session.manifest?.final &&
          missingTurns.length === 0 &&
          missingTranscriptions.length === 0 &&
          pricingComplete &&
          session.pendingExports.size === 0 &&
          [...session.exchanges.values()].every(Boolean),
        );
        const usage = {
          usageComplete,
          pricingComplete,
          exportComplete: session.pendingExports.size === 0,
          reportedResponses: turns.filter((t) => t.purpose !== 'transcription').length,
          reportedTranscriptions: turns.filter((t) => t.purpose === 'transcription').length,
          missingTurnIds: missingTurns,
          missingTranscriptionIds: missingTranscriptions,
          unpricedTurnIds: turns.filter((_, index) => costs[index] === null).map((turn) => turn.turnId),
          unpricedBackendModels: [...new Set(backendCalls.filter((_, index) => backendCosts[index] === null).map((call) => call.model))],
          incompleteExchangeIds: [...session.exchanges].filter(([, complete]) => !complete).map(([id]) => id),
          backendCostUsd: pricingComplete ? backendCosts.reduce((sum, cost) => sum + cost!.totalCost, 0) : null,
          sessionCostUsd: usageComplete ? [...costs, ...backendCosts].reduce((sum, cost) => sum + cost!.totalCost, 0) : null,
          realtimeCostUsd: pricingComplete
            ? costs.reduce((sum, cost, index) => sum + (turns[index].purpose === 'transcription' ? 0 : cost!.totalCost), 0)
            : null,
          transcriptionCostUsd: pricingComplete
            ? costs.reduce((sum, cost, index) => sum + (turns[index].purpose === 'transcription' ? cost!.totalCost : 0), 0)
            : null,
        };
        session.root.extra.metadata = { ...session.root.extra.metadata, ...usage };
        session.root.outputs = usage;
        session.root.tags = [
          ...(session.root.tags ?? []).filter((tag) => !tag.startsWith('voice-usage:')),
          `voice-usage:${usageComplete ? 'complete' : 'partial'}`,
        ];
        if (session.ended) session.root.end_time = session.endedAt;
        // Stop may precede the final browser receipts or background billing. Do not spend the one permitted PATCH early.
        if (session.ended && (usageComplete || force)) {
          if (session.finalTimer) clearTimeout(session.finalTimer);
          await writeSummary(session.root, session.summaries);
        }
        if (session.pendingExports.size === 0) session.writeError = null;
      })
      .catch((e: unknown) => {
        session.writeError = e;
        this.logger.warn(`realtime session update failed: ${(e as Error).message}`);
      });
  }

  startLiveSession(session: LiveSessionResponse, ctx: VoiceTurnContext, conversation: RealtimeSessionRequest): void {
    if (!this.enabled) return;
    if (this.liveRate === null) this.logger.warn('GPT-Live duration is traced without a price; set NUDGE_LIVE_PRICE_PER_MINUTE');
    const root = new RunTree({
      id: session.sessionId,
      client: this.liveClient!,
      name: 'nudge.voice.session',
      run_type: 'chain',
      project_name: this.project,
      tags: ['channel:voice', `model:${session.model}`, `user:${ctx.userId}`, ...(ctx.entityId ? [`entity:${ctx.entityId}`] : [])],
      inputs: {},
      metadata: {
        channel: 'voice',
        model: session.model,
        user: ctx.userId,
        entity: ctx.entityId,
        sessionId: session.sessionId,
        providerSessionId: session.providerSessionId,
        conversationId: conversation.conversationId ?? null,
        thread_id: conversation.threadId ?? conversation.conversationId ?? session.sessionId,
        voicePricePerMinute: this.liveRate,
        usageSource: 'client_reported_provider_usage',
        finalUsageConfirmed: false,
      },
    });
    const voice = root.createChild({
      name: `openai.${session.model}`,
      run_type: 'llm',
      inputs: {},
      metadata: { ls_provider: 'openai', ls_model_name: session.model, billingUnit: 'seconds' },
    });
    const live: LiveTrace = {
      root,
      voice,
      ctx,
      seconds: null,
      final: false,
      ended: false,
      pending: Promise.resolve(),
      writeError: null,
      backend: emptyTally(),
      activeWork: new Set(),
      backgroundWork: new Set(),
      summaries: new Map(),
      voiceReports: new Map(),
      backendTraces: new Map(),
      pendingExports: new Map(),
    };
    // shortcut: retain up to 200 sessions for late backend replies, preferring active calls; persist links if replies outlive this window
    if (this.liveSessions.size >= 200) {
      const oldest = [...this.liveSessions].find(([, previous]) => previous.ended)?.[0] ?? this.liveSessions.keys().next().value!;
      const previous = this.liveSessions.get(oldest)!;
      if (!previous.ended) this.endLiveSession(oldest, previous.ctx, 'trace_capacity');
      this.liveSessions.delete(oldest);
    }
    this.liveSessions.set(session.sessionId, live);
    this.enqueueLive(live, () => createRun(root));
  }

  recordLiveUsage(report: LiveUsageReport, ctx: VoiceTurnContext): string | null {
    const live = this.ownedLive(report.sessionId, ctx);
    if (!live) return null;
    // A lost acknowledgement must be retryable even after the final snapshot was accepted in memory.
    if (live.final) {
      if (report.final && report.seconds === live.seconds) this.updateLive(live);
      return live.root.id;
    }
    if (live.seconds !== null && report.seconds <= live.seconds && !report.final) {
      if (report.seconds === live.seconds && live.writeError) this.updateLive(live);
      return live.root.id;
    }
    const previous = live.seconds ?? 0;
    live.seconds = Math.max(previous, report.seconds);
    live.final = report.final && report.seconds >= previous;
    if (report.final) live.ended = true;
    if (live.ended) {
      live.finalTimer ??= setTimeout(() => this.updateLive(live, true), EXCHANGE_IDLE_MS);
      live.finalTimer.unref?.();
    }
    this.updateLive(live);
    return live.root.id;
  }

  endLiveSession(sessionId: string, ctx: Pick<VoiceTurnContext, 'userId' | 'entityId'>, reason: string): void {
    const live = this.ownedLive(sessionId, ctx);
    if (!live || live.ended) return;
    live.ended = true;
    live.root.extra.metadata.endReason = reason;
    live.finalTimer ??= setTimeout(() => this.updateLive(live, true), EXCHANGE_IDLE_MS);
    live.finalTimer.unref?.();
    this.updateLive(live);
  }

  beginLiveWork(sessionId: string, ctx: VoiceTurnContext, requestId: string): void {
    this.ownedLive(sessionId, ctx)?.activeWork.add(requestId);
  }

  endLiveWork(sessionId: string, ctx: VoiceTurnContext, requestId: string): void {
    const live = this.ownedLive(sessionId, ctx);
    if (!live) return;
    live.activeWork.delete(requestId);
    this.updateLive(live);
  }

  private ownedLive(sessionId: string, ctx: Pick<VoiceTurnContext, 'userId' | 'entityId'>): LiveTrace | undefined {
    const live = this.liveSessions.get(sessionId);
    return live?.ctx.userId === ctx.userId && live.ctx.entityId === ctx.entityId ? live : undefined;
  }

  private enqueueLive(live: LiveTrace, work: () => Promise<void>): void {
    live.pending = live.pending.then(async () => {
      try {
        await work();
        if (live.pendingExports.size === 0) live.writeError = null;
      } catch (e) {
        live.writeError = e;
        this.logger.warn(`live trace failed: ${(e as Error).message}`);
      }
    });
  }

  async waitForLiveUsage(sessionId: string, ctx: Pick<VoiceTurnContext, 'userId' | 'entityId'>): Promise<void> {
    const live = this.ownedLive(sessionId, ctx);
    if (!live) return;
    let writing: Promise<void>;
    do {
      writing = live.pending;
      await writing;
    } while (writing !== live.pending);
    if (live.writeError || live.pendingExports.size > 0) throw live.writeError ?? new Error('Live usage export is incomplete');
    if (live.final && !finalizedRuns.has(live.root)) throw new Error('Live session billing is still pending');
  }

  private updateLive(live: LiveTrace, force = false): void {
    this.enqueueLive(live, async () => {
      await createRun(live.root);
      for (const [id, work] of live.pendingExports) {
        try {
          await work();
          live.pendingExports.delete(id);
        } catch (e) {
          live.writeError = e;
        }
      }
      const cost = this.summariseLive(live);
      if (
        !live.ended ||
        (!force && (!live.final || live.activeWork.size > 0 || live.backgroundWork.size > 0 || live.pendingExports.size > 0))
      )
        return;
      if (live.finalTimer) clearTimeout(live.finalTimer);
      if (live.ended) {
        live.voice.end_time ??= Date.now();
        live.root.end_time ??= Date.now();
      }
      const seconds = live.seconds ?? 0;
      if (!live.voiceReports.has(seconds) && (live.voiceReports.size === 0 || seconds > Math.max(...live.voiceReports.keys()))) {
        const previous = Math.max(0, ...live.voiceReports.keys());
        const voice =
          live.voiceReports.size === 0
            ? live.voice
            : live.root.createChild({
                name: live.voice.name,
                run_type: 'llm',
                inputs: {},
                metadata: { ...live.voice.extra.metadata, durationAdjustment: true },
              });
        voice.end_time = live.voice.end_time;
        const deltaCost = cost === null ? null : ((seconds - previous) / 60) * this.liveRate!;
        voice.outputs =
          deltaCost === null
            ? {}
            : {
                seconds: seconds - previous,
                cumulativeSeconds: live.seconds,
                usage_metadata: {
                  input_tokens: 0,
                  output_tokens: 0,
                  total_tokens: 0,
                  input_cost: 0,
                  output_cost: deltaCost,
                  total_cost: deltaCost,
                },
              };
        live.voiceReports.set(seconds, voice);
      }
      for (const voice of live.voiceReports.values()) await createRun(voice, true);
      this.summariseLive(live);
      await writeSummary(live.root, live.summaries);
    });
  }

  // the session's own figures plus everything the backend spent answering it, recomputed whenever either changes
  private summariseLive(live: LiveTrace): number | null {
    const cost = live.seconds === null || this.liveRate === null ? null : (live.seconds / 60) * this.liveRate;
    const summary = liveCostSummary(cost, live.final, live.backend, live.pendingExports.size === 0);
    if (live.activeWork.size > 0 || live.backgroundWork.size > 0) {
      summary.usageComplete = false;
      summary.sessionCostUsd = null;
      summary.costGaps.push('backend_work_pending');
    }
    const usage = {
      voiceSeconds: live.seconds,
      voiceCostUsd: cost,
      finalUsageConfirmed: live.final,
      ...summary,
    };
    live.root.extra.metadata = { ...live.root.extra.metadata, ...usage };
    live.root.outputs = usage;
    return cost;
  }

  async onModuleDestroy(): Promise<void> {
    this.exchanges.flushAll();
    for (const [id, live] of this.liveSessions) {
      this.endLiveSession(id, live.ctx, 'server_shutdown');
      this.updateLive(live, true);
    }
    for (const [id, session] of this.realtimeSessions) {
      this.endRealtimeSession(id, session.ctx);
      this.updateRealtime(session, true);
    }
    await Promise.all(
      [...this.liveSessions.values()]
        .map((live) => live.pending)
        .concat(
          [...this.exchangeWrites],
          [...this.realtimeSessions.values()].map((s) => s.pending),
        ),
    );
  }

  private postExchange(trace: TraceRun, id: string): void {
    const session = this.ownedRealtime(String(trace.metadata.sessionId), {
      userId: String(trace.metadata.user),
      entityId: trace.metadata.entity as string | null,
    });
    if (session) session.exchanges.set(id, trace.metadata.voiceUsageComplete === true && trace.metadata.pricingComplete === true);
    let state = this.exchangeTraces.get(id);
    if (!state) {
      const fields = {
        id,
        name: trace.name,
        run_type: trace.runType,
        project_name: this.project,
        start_time: trace.startedAt,
        inputs: trace.inputs,
        metadata: trace.metadata,
        tags: trace.tags,
      };
      const root = session ? session.root.createChild(fields) : new RunTree(fields);
      state = { root, children: new Map(), pending: Promise.resolve() };
      // Matches the buffer's 200 pending plus 200 published exchanges.
      if (this.exchangeTraces.size >= 400) this.exchangeTraces.delete(this.exchangeTraces.keys().next().value!);
      this.exchangeTraces.set(id, state);
    }
    const current = state;
    this.exchangeTraces.delete(id);
    this.exchangeTraces.set(id, current);
    const work = () => writeExchange(current, current.root, trace, '');
    current.pending = session
      ? this.enqueueRealtimeExport(session, id, work)
      : current.pending.then(work).catch((e: unknown) => this.logger.warn(`realtime trace failed: ${(e as Error).message}`));
    const pending = current.pending;
    this.exchangeWrites.add(pending);
    void pending.then(() => this.exchangeWrites.delete(pending));
    if (session) this.updateRealtime(session);
  }

  private post(trace: TraceRun, runId: string = randomUUID()): string {
    void this.send(trace, runId).catch((e: unknown) => {
      this.logger.warn(`trace failed: ${(e as Error).message}`);
    });
    return runId;
  }

  private async send(trace: TraceRun, runId: string): Promise<void> {
    const root = new RunTree({
      id: runId,
      name: trace.name,
      run_type: trace.runType,
      project_name: this.project,
      start_time: trace.startedAt,
      tags: trace.tags,
      inputs: trace.inputs,
      metadata: trace.metadata,
    });
    await root.postRun();
    for (const child of trace.children) await post(root, child);
    await root.end(trace.outputs, trace.error, trace.endedAt);
    await root.patchRun();
  }
}

// Late reports append new children; previously published runs and their charges stay unchanged.
async function writeExchange(state: ExchangeTrace, run: RunTree, node: TraceRun, path: string): Promise<void> {
  run.start_time = node.startedAt;
  run.end_time = node.endedAt;
  run.inputs = node.inputs;
  run.outputs = node.outputs;
  run.error = node.error;
  run.extra.metadata = node.metadata;
  run.tags = node.tags;
  await createRun(run, true);
  for (const [index, child] of node.children.entries()) {
    const key = JSON.stringify([path, child.key ?? index]);
    let held = state.children.get(key);
    if (!held) {
      held = run.createChild({
        name: child.name,
        run_type: child.runType,
        start_time: child.startedAt,
        inputs: child.inputs,
        metadata: child.metadata,
        tags: child.tags,
      });
      state.children.set(key, held);
    }
    await writeExchange(state, held, child, key);
  }
}

// Billing writes preserve IDs on retry and send snapshots, without serializing the growing child tree.
const createdRuns = new WeakSet<RunTree>();
const createPayloads = new WeakMap<RunTree, Parameters<Client['createRun']>[0]>();
const finalUpdates = new WeakMap<RunTree, Parameters<Client['updateRun']>[1]>();
const finalizedRuns = new WeakSet<RunTree>();

async function createRun(run: RunTree, completed = false): Promise<void> {
  if (createdRuns.has(run)) return;
  const payload = createPayloads.get(run) ?? {
    id: run.id,
    name: run.name,
    run_type: run.run_type,
    start_time: run.start_time,
    inputs: structuredClone(run.inputs),
    extra: structuredClone(run.extra),
    tags: run.tags,
    session_name: run.project_name,
    parent_run_id: run.parent_run?.id ?? run.parent_run_id,
    trace_id: run.trace_id,
    dotted_order: run.dotted_order,
    ...(completed ? { outputs: structuredClone(run.outputs), error: run.error, end_time: run.end_time } : {}),
  };
  createPayloads.set(run, payload);
  await run.client.createRun(structuredClone(payload));
  createdRuns.add(run);
  run.child_runs = [];
}

async function updateRun(run: RunTree): Promise<void> {
  if (finalizedRuns.has(run)) return;
  const payload = finalUpdates.get(run) ?? {
    ...(run.parent_run ? { start_time: run.start_time } : {}),
    inputs: structuredClone(run.inputs),
    outputs: structuredClone(run.outputs),
    error: run.error,
    extra: structuredClone(run.extra),
    tags: run.tags,
    end_time: run.end_time,
    parent_run_id: run.parent_run?.id ?? run.parent_run_id,
    trace_id: run.trace_id,
    dotted_order: run.dotted_order,
  };
  finalUpdates.set(run, payload);
  try {
    await run.client.updateRun(run.id, structuredClone(payload));
  } catch (e) {
    // A retry after a lost acknowledgement must resend the identical final payload, never a new subtotal.
    const message = (e as Error).message;
    if (!message.includes('[409]') || !message.includes('Run update payload already received')) throw e;
  }
  finalizedRuns.add(run);
  run.child_runs = [];
}

async function writeSummary(root: RunTree, summaries: Map<string, RunTree>): Promise<void> {
  const key = JSON.stringify(root.outputs);
  if (!summaries.has(key)) {
    const summary =
      summaries.size === 0
        ? root
        : root.createChild({
            name: 'nudge.voice.session.summary',
            run_type: 'chain',
            inputs: {},
            metadata: { ...structuredClone(root.extra.metadata), summaryOf: root.id, summaryVersion: summaries.size + 1 },
          });
    if (summary !== root) {
      summary.outputs = structuredClone(root.outputs);
      summary.end_time = Date.now();
    }
    summaries.set(key, summary);
  }
  // Late receipts append a non-billable summary; completed runs are immutable in LangSmith.
  for (const summary of summaries.values()) {
    if (summary === root) await updateRun(root);
    else await createRun(summary, true);
  }
}

async function post(parent: RunTree, node: TraceRun): Promise<void> {
  const run = parent.createChild({
    name: node.name,
    run_type: node.runType,
    start_time: node.startedAt,
    inputs: node.inputs,
    metadata: node.metadata,
    tags: node.tags,
  });
  run.outputs = node.outputs;
  run.error = node.error;
  run.end_time = node.endedAt;
  await createRun(run, true);
  for (const child of node.children) await post(run, child);
}
