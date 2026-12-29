import { BadRequestException, ConflictException, Logger } from '@nestjs/common';
import type { ConversationState, ThreadMessage } from '@nudge/shared';
import { assertEditable } from './thread.repository';
import type { SavedTurn } from './thread.repository';
import { freshState } from './state.store';
import { stateFromSaved } from './saved-state';
import { TypedTurns, servedPrefix, turnIds } from './typed-turns';
import type { TypedTurn } from './typed-turns';
import { untilStopped, withTurnCancellation } from '../common/turn-cancellation';
import { tapAnswerStream } from '../common/answer-stream';
import { watchLlmCalls } from '../common/llm-call-log';
import type { LlmCall } from '../common/llm-call-log';
import { watchSpans } from '../common/turn-spans';
import { mentionsName } from '../calendar/calendar-time';
import { withTurnNote } from '@nudge/shared';
import { withAccount } from '../pipeline/pipeline-result';
import type { PipelineResult } from '../pipeline/pipeline-result';
import { Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import type {
  AccountBook,
  AccountSearchResponse,
  SourceTablePage,
  AccountSuggestion,
  DevEntityList,
  MessageProgress,
  MessageRequest,
  MessageResponse,
  PermissionScope,
  StageSpan,
  Suggestions,
  Thread,
  ThreadsElsewhere,
  ThreadSummary,
} from '@nudge/shared';
import { ACCOUNT_BOOK_MAX, VISIT_BRIEF_DIRECT, bannedPhrasesIn, LIVE_TRANSCRIPT_MAX_LENGTH, suggestionsFor } from '@nudge/shared';
import { AuthGuard } from '../auth/auth.guard';
import { Public } from '../auth/public.decorator';
import { CorrelationId, CurrentScope, ReceivedAt } from '../common/request.decorators';
import { TelemetryService } from '../common/telemetry.service';
import type { TraceEvent } from '../common/telemetry.service';
import { TranscriptLog } from '../common/transcript.log';
import { DATA_PROVIDER } from '../data/data-provider';
import type { NudgeDataProvider } from '../data/data-provider';
import { PipelineService } from '../pipeline/pipeline.service';
import { offerVisual } from '../pipeline/visual-offer';
import { isBareYes, liveOfferIn } from '../pipeline/live-offer';
import { ThreadStore } from './thread.store';
import type { ThreadOwner } from './thread.repository';
import { EntityContext } from '../data/entity-context.service';
import { hasTerritoriesFor } from '../auth/permission';
import { ProgressBoard, progressKey, withProgress } from '../common/progress';
import { ConversationStateStore } from './state.store';
import { restoreSavedState, stateToSave } from './saved-state';
import { CustomerSearchService } from './customer-search.service';
import { publicAnswer, tablePage } from './source-tables';
import { validateAccountInView, validateAccountMentions } from './account-mentions';

const ACCOUNT_SAMPLE = 5;

const RECENT_ASKED = 10;
const RECENT_READ_WHOLE = 3;

// the reason can carry a host, a login or a model's error text; the reason stays in the log and the trace
export function spansForTheBrowser(spans: readonly StageSpan[]): StageSpan[] {
  return spans.map((s) => (s.status === 'error' ? { ...s, detail: 'failed, the reason is in the server log' } : s));
}

@Controller('api')
export class ConversationController {
  private readonly logger = new Logger('conversation');
  private readonly typedTurns = new TypedTurns();

  constructor(
    private readonly pipeline: PipelineService,
    private readonly threads: ThreadStore,
    private readonly telemetry: TelemetryService,
    private readonly transcript: TranscriptLog,
    @Inject(DATA_PROVIDER) private readonly data: NudgeDataProvider,
    private readonly entityContext: EntityContext,
    // last and defaulted, so the tests that build this by hand need no change
    private readonly progress: ProgressBoard = new ProgressBoard(),
    // left out, as by the tests that build this by hand, nothing is saved or put back
    private readonly states?: ConversationStateStore,
    private readonly customerSearch: CustomerSearchService = new CustomerSearchService(data, entityContext),
  ) {}

  private async restoreState(sessionId: string, scope: PermissionScope, threadId: string | undefined): Promise<void> {
    if (this.states) await restoreSavedState(this.states, this.threads, sessionId, scope, threadId, (m) => this.logger.warn(m));
  }

  @Get('message/progress/:requestId')
  @UseGuards(AuthGuard)
  messageProgress(@CurrentScope() scope: PermissionScope, @Param('requestId') requestId: string): MessageProgress {
    const key = progressKey(scope.userId, requestId);
    return { said: key ? this.progress.get(key) : null, searchingWeb: key !== null && this.progress.searchingWeb(key) };
  }

  @Get('entities')
  @Public()
  entities(): DevEntityList {
    // public, so with switching off it names no distributor at all, the one this server reads included
    if (!this.entityContext.enabled) return { entities: [], current: 0, enabled: false };
    const list = this.entityContext.entities.map((e) => ({ ...e, hasTerritories: hasTerritoriesFor(e.id) }));
    return { entities: list, current: this.entityContext.current, enabled: this.entityContext.enabled };
  }

  @Get('accounts')
  @UseGuards(AuthGuard)
  async accounts(@CurrentScope() scope: PermissionScope): Promise<{ accounts: string[] }> {
    const records = await this.data.listCustomers(scope.custIds.slice(0, ACCOUNT_SAMPLE));
    return { accounts: records.map((c) => c.name) };
  }

  // the panel searches through accounts/search now, and this stays for a page opened before that, until it reloads
  @Get('accounts/book')
  @UseGuards(AuthGuard)
  async book(@CurrentScope() scope: PermissionScope): Promise<AccountBook> {
    const records = await this.data.listCustomers(scope.custIds);
    const accounts = records
      .map((c) => ({ name: c.name, accountNumber: c.accountNumber ?? null, customerType: c.customerType ?? null }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { accounts: accounts.slice(0, ACCOUNT_BOOK_MAX), total: accounts.length, capped: accounts.length > ACCOUNT_BOOK_MAX };
  }

  @Get('accounts/search')
  @UseGuards(AuthGuard)
  searchAccounts(
    @CurrentScope() scope: PermissionScope,
    @Query('q') query?: string,
    @Query('offset') offset?: string,
  ): Promise<AccountSearchResponse> {
    return this.customerSearch.search(scope, query, offset);
  }

  // @ suggestions in the question box: the first few matching accounts, from the same search as the accounts panel
  @Get('accounts/suggest')
  @UseGuards(AuthGuard)
  async suggestAccounts(@CurrentScope() scope: PermissionScope, @Query('q') query: string): Promise<{ accounts: AccountSuggestion[] }> {
    if (typeof query !== 'string' || query.length > 100 || scope.custIds.length === 0) return { accounts: [] };
    // one page of matches from the paged search, ranked with exact and prefix matches first, so a suggestion never reads the whole book
    const page = await this.customerSearch.search(scope, query, '0');
    // filtered against the scope again, so an unexpected provider response cannot show another book
    const allowed = new Set(scope.custIds);
    const accounts = page.accounts
      .map((a) => ({ custId: Number(a.id), name: a.name, accountNumber: a.accountNumber, customerType: a.customerType ?? null }))
      .filter((a) => allowed.has(a.custId))
      .slice(0, 15);
    return { accounts };
  }

  // the caller cannot ask for anyone else's because they never get to name whose
  @Get('threads')
  @UseGuards(AuthGuard)
  list(@CurrentScope() scope: PermissionScope): Promise<ThreadSummary[]> {
    return this.threads.listForUser(ownerOf(scope));
  }

  // declared before threads/:id, which would otherwise take elsewhere for an id
  @Get('threads/elsewhere')
  @UseGuards(AuthGuard)
  async elsewhere(@CurrentScope() scope: PermissionScope): Promise<ThreadsElsewhere[]> {
    const counts = await this.threads.countElsewhere(ownerOf(scope));
    return counts
      .map((c) => ({ entityId: Number(c.tenantId), conversations: c.conversations }))
      .filter((c) => Number.isInteger(c.entityId) && c.entityId > 0 && c.conversations > 0);
  }

  @Get('threads/search')
  @UseGuards(AuthGuard)
  searchThreads(@CurrentScope() scope: PermissionScope, @Query('q') query: string = '', @Query('offset') offset?: string) {
    return this.threads.search(ownerOf(scope), query, offset === undefined ? 0 : /^\d+$/.test(offset) ? Number(offset) : NaN);
  }

  @Get('suggestions')
  @UseGuards(AuthGuard)
  async suggestions(@CurrentScope() scope: PermissionScope): Promise<Suggestions> {
    const threads = [...(await this.threads.listForUser(ownerOf(scope)))].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    // a title is only a conversation's first question, so the newest few are read whole and the rest by their titles
    const whole = await Promise.all(threads.slice(0, RECENT_READ_WHOLE).map((t) => this.threads.get(t.id, ownerOf(scope))));
    const asked = whole.flatMap((t) =>
      (t?.messages ?? [])
        .filter((m) => m.role === 'user')
        .map((m) => m.text)
        .reverse(),
    );
    const recent = [...asked, ...threads.slice(RECENT_READ_WHOLE).map((t) => t.title)].slice(0, RECENT_ASKED);
    const records = await this.data.listCustomers(scope.custIds);
    return suggestionsFor(
      recent,
      records.map((c) => c.name),
      records[0]?.name ?? null,
    );
  }

  // a 404, so it never confirms that someone else's exists
  @Get('threads/:id')
  @UseGuards(AuthGuard)
  async thread(@CurrentScope() scope: PermissionScope, @Param('id') id: string): Promise<Thread> {
    const thread = await this.threads.get(id, ownerOf(scope));
    if (!thread) throw new NotFoundException();
    const last = [...thread.messages].reverse().find((m) => m.role === 'user');
    const editableMessageId =
      last &&
      thread.messages.slice(thread.messages.indexOf(last)).every((m) => m.via !== 'voice') &&
      (await this.threads.beforeState(id, last.id, ownerOf(scope)))
        ? last.id
        : undefined;
    return {
      ...thread,
      editableMessageId,
      messages: thread.messages.map((message) => ({ ...message, answer: publicAnswer(message.answer, scope) })),
    };
  }

  @Get('threads/:id/messages/:messageId/sources/:sourceId')
  @UseGuards(AuthGuard)
  async sourceTable(
    @CurrentScope() scope: PermissionScope,
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Param('sourceId') sourceId: string,
    @Query() query: { offset?: string; filter?: string; sort?: string; direction?: string } = {},
  ): Promise<SourceTablePage> {
    if (![id, messageId, sourceId].every((value) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)))
      throw new NotFoundException();
    const message = await this.threads.getMessage(id, messageId, ownerOf(scope));
    if (!message || message.role !== 'assistant') throw new NotFoundException();
    return tablePage(message.answer, sourceId, scope, query);
  }

  @Post('message/stop')
  @UseGuards(AuthGuard)
  stopMessage(
    @CurrentScope() scope: PermissionScope,
    @CorrelationId() correlationId: string,
    @Body() body: MessageRequest & { shownText: string },
  ): Promise<MessageResponse> {
    if (!body) throw new BadRequestException('Invalid stop request.');
    return this.typedTurns.stop(ownerOf(scope), body, body.shownText, (turn) => this.executeMessage(scope, correlationId, body, turn));
  }

  @Post('threads/:id/messages/:messageId/live-transcript')
  @HttpCode(204)
  @UseGuards(AuthGuard)
  async liveTranscript(
    @CurrentScope() scope: PermissionScope,
    @Param('id') id: string,
    @Param('messageId') messageId: string,
    @Body() body: { transcript?: unknown },
  ): Promise<void> {
    if (![id, messageId].every((value) => /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value))) throw new NotFoundException();
    const text = typeof body?.transcript === 'string' ? body.transcript.trim() : '';
    if (!text || text.length > LIVE_TRANSCRIPT_MAX_LENGTH) throw new BadRequestException('Invalid voice transcript');
    if (!(await this.threads.saveLiveTranscript(id, messageId, ownerOf(scope), text))) throw new NotFoundException();
  }

  @Post('message')
  @UseGuards(AuthGuard)
  message(
    @CurrentScope() scope: PermissionScope,
    @CorrelationId() correlationId: string,
    @Body() body: MessageRequest,
    @ReceivedAt() receivedAt: number = Date.now(),
  ): Promise<MessageResponse> {
    if (
      body.liveSessionId !== undefined &&
      (typeof body.liveSessionId !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(body.liveSessionId))
    )
      throw new BadRequestException('Invalid liveSessionId');
    return this.typedTurns.start(ownerOf(scope), body, (turn) => this.executeMessage(scope, correlationId, body, turn, receivedAt)).promise;
  }

  private async savedTurn(owner: ThreadOwner, body: MessageRequest, ids: { user: string; answer: string }): Promise<SavedPair | null> {
    if (!body.requestId) return null;
    const found = await this.threads.locate(ids.user, owner);
    if (!found) return null;
    const thread = found.superseded ? null : await this.threads.get(found.threadId, owner);
    const asked = thread?.messages.find((m) => m.id === ids.user);
    const answer = thread?.messages.find((m) => m.id === ids.answer);
    if (!thread || !asked || !answer || asked.text !== body.text) throw new ConflictException('This question was already sent.');
    return { thread, answer };
  }

  private executeMessage(
    scope: PermissionScope,
    correlationId: string,
    body: MessageRequest,
    turn: TypedTurn,
    receivedAt = Date.now(),
  ): Promise<MessageResponse> {
    const work = () => this.performMessage(scope, correlationId, body, turn, receivedAt);
    if (!body.liveSessionId) return work();
    return this.telemetry.withLiveWork(
      body.liveSessionId,
      { userId: scope.userId, entityId: scope.tenantId, accounts: scope.custIds.length },
      correlationId,
      work,
    );
  }

  // the offer Live's last spoken answer in the thread ended on, if it ended on one
  private async lastLiveOffer(threadId: string, scope: PermissionScope): Promise<string | null> {
    const thread = await this.threads.get(threadId, ownerOf(scope)).catch(() => null);
    const last = thread?.messages.filter((m) => m.role === 'assistant' && !m.supersededBy).at(-1);
    return liveOfferIn(last?.answer?.liveTranscript);
  }

  private async performMessage(
    scope: PermissionScope,
    correlationId: string,
    body: MessageRequest,
    turn: TypedTurn,
    receivedAt = Date.now(),
  ): Promise<MessageResponse> {
    // the thread is created after the pipeline returns, not before, so a request that dies mid-flight leaves no empty thread in the rep's history
    const askedAt = new Date().toISOString();

    const run = async (): Promise<PipelineResult> => {
      const selected = await validateAccountMentions(body.text, body.accountMentions, scope, this.data);
      // an account picked with @ is the one asked about, and an edit is asked again as it was first sent
      const inView = await validateAccountInView(body.accountInView, scope, this.data);
      if (inView && selected.length === 0 && !body.editMessageId)
        await this.pipeline.putInViewInPlay(body.sessionId, scope, inView, body.text);
      // a bare yes to an offer GPT Live made of its own accord carries that offer, read from what Live said last in this thread
      const liveOffer =
        body.spoken === true && body.liveSessionId && body.threadId && isBareYes(body.text)
          ? await this.lastLiveOffer(body.threadId, scope)
          : null;
      // words a voice model handed on run as the spoken catch-all does, so a name heard a few letters out still finds the account
      const spoken =
        body.spoken === true
          ? { heard: body.text, said: body.text, ...(body.liveSessionId ? { live: true } : {}), ...(liveOffer ? { liveOffer } : {}) }
          : undefined;
      const direct =
        body.direct === VISIT_BRIEF_DIRECT && selected.length === 1 && !spoken
          ? { ask: { intent: 'visit_brief' as const }, account: selected[0].name }
          : undefined;
      return this.pipeline.run(body.sessionId, scope, body.text, correlationId, body.threadId, spoken, selected, body.timeZone, direct);
    };
    const owner = ownerOf(scope);
    const ids = turnIds(owner, body.requestId);
    const saved = await this.savedTurn(owner, body, ids);
    if (saved && (turn.shown === undefined || saved.answer.outcome === 'stopped'))
      return savedResponse(saved, ids.user, scope, correlationId);
    let before: ConversationState;
    let reached: ConversationState | null = null;
    if (saved) {
      // a stop that outlives the turn in memory replaces the answer saved for it, from the checkpoint saved with it
      assertEditable(saved.thread.messages, ids.user);
      const checkpoint = await this.threads.beforeState(saved.thread.id, ids.user, owner);
      const restored = checkpoint ? stateFromSaved(checkpoint, body.sessionId, scope) : null;
      if (!restored) throw new ConflictException('This answer can no longer be stopped.');
      before = restored;
      const latest = await this.threads.latestState(saved.thread.id, owner);
      reached = latest ? stateFromSaved(latest, body.sessionId, scope) : null;
      turn.threadId = saved.thread.id;
      turn.written = saved.answer.text;
    } else if (body.editMessageId) {
      if (!body.threadId || !this.states) throw new ConflictException("This message can't be edited any more.");
      const thread = await this.threads.get(body.threadId, owner);
      if (!thread) throw new NotFoundException();
      assertEditable(thread.messages, body.editMessageId);
      const checkpoint = await this.threads.beforeState(body.threadId, body.editMessageId, owner);
      const restored = checkpoint ? stateFromSaved(checkpoint, body.sessionId, scope) : null;
      if (!restored) throw new ConflictException("This message can't be edited any more.");
      before = restored;
    } else {
      await this.restoreState(body.sessionId, scope, body.threadId);
      await this.pipeline.noteWritten(body.sessionId, scope);
      before = structuredClone(this.states?.getOrCreate(body.sessionId, scope) ?? freshState(body.sessionId, scope));
    }
    const key = progressKey(scope.userId, body.requestId);
    if (key) this.progress.start(key);
    let r: PipelineResult;
    let after = before;
    let snapshotWorking = () => structuredClone(reached ?? before);
    const served = (shown: string) => servedPrefix(shown, [turn.streamed, turn.written]);
    const spent = { spans: [] as StageSpan[], llmCalls: [] as LlmCall[] };
    // a stopped turn is logged with the stages it reached and the model calls it paid for
    const stopped = (shown: string, ran: Pick<PipelineResult, 'spans' | 'llmCalls'> = spent): PipelineResult => ({
      ...stoppedResult(served(shown)),
      spans: [...ran.spans],
      llmCalls: [...ran.llmCalls],
    });
    try {
      const work = () =>
        tapAnswerStream(
          (draft) => {
            turn.streamed = draft;
          },
          () =>
            withTurnCancellation(turn.controller.signal, () =>
              untilStopped(turn.controller.signal, () =>
                watchSpans(spent.spans, () =>
                  watchLlmCalls(spent.llmCalls, async () => {
                    if (this.states) {
                      const isolated = await this.states.isolate(before, run, (snapshot) => {
                        snapshotWorking = snapshot;
                      });
                      after = isolated.state;
                      return isolated.result;
                    }
                    return run();
                  }),
                ),
              ),
            ),
        );
      r = withAccount(
        await (key
          ? withProgress(
              (said) => this.progress.set(key, said),
              work,
              (change) => this.progress.searchChanged(key, change),
            )
          : work()),
        body.liveSessionId && body.spoken === true ? after.activeCustomer : null,
      );
      if (body.liveSessionId && body.spoken === true && r.answer) {
        r.answer = { ...r.answer, spoken: offerVisual(r, after, r.answer.spoken) };
      }
      turn.written = r.answer?.written ?? r.clarificationQuestion ?? undefined;
      turn.answered = true;
    } catch (error) {
      if (turn.shown === undefined) throw error;
      r = stopped(turn.shown);
    } finally {
      if (key) this.progress.end(key);
    }
    const thread = await this.threads.ensure(owner, body.sessionId, turn.threadId ?? body.threadId, body.text);
    turn.threadId = thread.id;
    const userId = ids.user;
    const answerId = ids.answer;
    const beforeJson = stateToSave(before);
    const persist = async (result: PipelineResult, state: ConversationState): Promise<MessageResponse> => {
      const text = result.answer?.written ?? result.clarificationQuestion ?? '';
      const live = body.spoken === true && Boolean(body.liveSessionId);
      const saved: SavedTurn = {
        user: {
          id: userId,
          role: 'user',
          text: body.text,
          answer: null,
          outcome: null,
          dataAsOf: null,
          at: askedAt,
          ...(live ? { via: 'voice' } : {}),
        },
        assistant: {
          id: answerId,
          role: 'assistant',
          text,
          // a spoken answer waits for the words Live says for it, while a question back stays tappable once voice is off
          answer: live && result.answer ? { ...result.answer, liveTranscript: '' } : result.answer,
          ...(live && result.answer ? { via: 'voice' } : {}),
          outcome: result.outcome,
          dataAsOf: result.asOf,
          at: new Date().toISOString(),
        },
        beforeState: beforeJson,
        afterState: stateToSave(state),
        replaceUserId: body.editMessageId,
      };
      await this.threads.commitTurn(thread.id, owner, saved);
      turn.saved = true;
      this.states?.save(state);
      return {
        threadId: thread.id,
        userMessageId: userId,
        messageId: answerId,
        outcome: result.outcome,
        answer: publicAnswer(result.answer, scope),
        clarificationQuestion: result.clarificationQuestion,
        clarificationOptions: result.clarificationOptions,
        dataAsOf: result.asOf,
        spans: spansForTheBrowser(result.spans),
        correlationId,
      };
    };
    turn.stopSaved = async (reported) => {
      const current = await this.threads.get(thread.id, owner);
      if (!current) throw new NotFoundException();
      assertEditable(current.messages, userId);
      const shown = served(reported);
      const response = await persist(stoppedResult(shown), stoppedState(before, snapshotWorking(), body.text, shown));
      this.transcript.append({
        at: new Date().toISOString(),
        correlationId,
        sessionId: body.sessionId,
        user: scope.userId,
        channel: 'text',
        kind: 'turn',
        outcome: 'stopped',
        asked: body.text,
        written: shown,
        threadId: thread.id,
        messageId: answerId,
        requestId: body.requestId,
      });
      return response;
    };
    let response: MessageResponse;
    // a stop that arrives during the database commit replaces the answer just saved too
    do {
      if (turn.shown !== undefined) {
        const shown = served(turn.shown);
        r = stopped(turn.shown, r);
        after = stoppedState(before, snapshotWorking(), body.text, shown);
      }
      response = await persist(r, after);
    } while (turn.shown !== undefined && r.outcome !== 'stopped');
    const assistantText = r.answer?.written ?? r.clarificationQuestion ?? '';
    const traced: TraceEvent = {
      ...(body.liveSessionId ? { liveSessionId: body.liveSessionId } : {}),
      billingPending: Boolean(body.liveSessionId && r.backgroundLlmCalls),
      correlationId,
      outcome: r.outcome,
      spans: r.spans,
      channel: 'text',
      question: body.text,
      userId: scope.userId,
      sessionId: body.sessionId,
      intent: r.intent,
      tool: r.tool,
      customerName: r.resolvedCustomerName,
      spoken: r.answer?.spoken ?? r.clarificationQuestion,
      written: assistantText || null,
      asOf: r.asOf,
      llmCalls: r.llmCalls,
      custId: r.resolvedCustId,
      threadId: thread.id,
      messageId: answerId,
      entityId: scope.tenantId,
      accounts: scope.custIds.length,
      assigned: scope.assignedCount ?? null,
      figures: r.answer?.factualClaims.length ?? null,
      receivedAt,
    };
    this.telemetry.record(traced);
    // a GPT-Live question's conversation note is written after the answer, and its model calls still belong on that voice session's bill
    if (body.liveSessionId && r.backgroundLlmCalls) {
      void r.backgroundLlmCalls
        .then((calls) => {
          this.telemetry.recordBackgroundUsage(traced, calls);
        })
        .catch((e: unknown) => this.logger.warn(`background billing update failed: ${(e as Error).message}`));
    }
    const banned = bannedPhrasesIn(`${r.answer?.spoken ?? ''}
${assistantText}`).map((rule) => rule.rule);
    this.transcript.append({
      at: new Date().toISOString(),
      correlationId,
      sessionId: body.sessionId,
      user: scope.userId,
      channel: 'text',
      kind: 'turn',
      threadId: thread.id,
      messageId: answerId,
      requestId: body.requestId,
      replacesMessageId: body.editMessageId,
      outcome: r.outcome,
      asked: body.text,
      spoken: r.answer?.spoken ?? null,
      written: assistantText || null,
      ...(banned.length > 0 ? { bannedPhrases: banned } : {}),
      intent: r.intent ?? null,
      tool: r.tool ?? null,
      stages: r.spans.map((s) => `${s.stage} ${s.status}${s.detail ? `: ${s.detail}` : ''}`),
    });

    return response;
  }
}

// the distributor comes off the signed session, so a rep who switches keeps one history per distributor, none of it under the process's
function ownerOf(scope: PermissionScope): ThreadOwner {
  return { tenantId: scope.tenantId, userId: scope.userId };
}

interface SavedPair {
  thread: Thread;
  answer: ThreadMessage;
}

function savedResponse(saved: SavedPair, userMessageId: string, scope: PermissionScope, correlationId: string): MessageResponse {
  const { thread, answer } = saved;
  return {
    threadId: thread.id,
    userMessageId,
    messageId: answer.id,
    outcome: answer.outcome ?? 'answered',
    answer: publicAnswer(answer.answer, scope),
    clarificationQuestion: answer.answer ? null : answer.text || null,
    clarificationOptions: [],
    dataAsOf: answer.dataAsOf,
    spans: [],
    correlationId,
  };
}

function stoppedResult(shown: string): PipelineResult {
  return {
    outcome: 'stopped',
    answer: { spoken: '', written: shown, factualClaims: [], suggestedTalkingPoints: [] },
    clarificationQuestion: null,
    clarificationOptions: [],
    asOf: null,
    intent: 'unsupported_request',
    tool: null,
    resolvedCustId: null,
    resolvedCustomerName: null,
    spans: [],
    llmCalls: [],
  };
}

function stoppedState(before: ConversationState, working: ConversationState, asked: string, shown: string): ConversationState {
  const state: ConversationState = {
    ...structuredClone(before),
    restoreTried: true,
    pendingChart: null,
    pendingClarification: null,
    offeredOptions: [],
    pendingMore: null,
    pendingPage: null,
    pendingBook: null,
    pendingDetail: null,
    pendingFollowUp: null,
    pendingSources: null,
    heldCompanyAnswer: null,
    heldList: null,
    lastBundle: null,
  };
  const account = working.activeCustomer;
  if (
    account &&
    before.permissionScope.custIds.includes(account.custId) &&
    (account.custId === before.activeCustomer?.custId || mentionsName(`${asked}\n${shown}`, account.name))
  ) {
    state.activeCustomer = structuredClone(account);
    state.activePeriod = working.activePeriod;
    state.activeCategory = working.activeCategory;
  }
  if (working.outsideCompany && mentionsName(`${asked}\n${shown}`, working.outsideCompany)) {
    state.outsideCompany = working.outsideCompany;
    if (!working.activeCustomer) state.activeCustomer = null;
  }
  state.turnNo = (before.turnNo ?? 0) + 1;
  withTurnNote(state, {
    turn: state.turnNo,
    asked,
    got: 'answer stopped before completion',
    custId: state.activeCustomer?.custId ?? null,
    account: state.activeCustomer?.name ?? null,
    said: shown,
  });
  return state;
}
