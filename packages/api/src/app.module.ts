import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { RevokedSessions } from './auth/revoked-sessions';
import { ProgressBoard } from './common/progress';
import { MANUFACTURER_DOMAINS, REALTIME_VOICE_DEFAULT, voiceSpeed } from '@nudge/shared';
import { ConversationController } from './conversation/conversation.controller';
import { CustomerSearchService } from './conversation/customer-search.service';
import { RealtimeController } from './realtime/realtime.controller';
import { RealtimeService } from './realtime/realtime.service';
import { SpokenLedger } from './realtime/spoken-ledger';
import { REALTIME_BROKER, READER_MODEL_DEFAULT, FakeRealtimeBroker, OpenAiRealtimeBroker } from './realtime/realtime.broker';
import type { RealtimeBroker } from './realtime/realtime.broker';
import { PipelineService } from './pipeline/pipeline.service';
import { ClassificationService } from './classification/classification.service';
import { EntityResolutionService } from './resolution/entity-resolution.service';
import { SalesToolRouter } from './tools/sales-tools';
import { AnswerGenerationService } from './answer/answer-generation.service';
import { ValidationService } from './validation/validation.service';
import { ConversationStateStore } from './conversation/state.store';
import { ThreadStore } from './conversation/thread.store';
import { CacheService } from './cache/cache.service';
import { TelemetryService } from './common/telemetry.service';
import { HealthController } from './common/health.controller';
import { WebController } from './web/web.controller';
import { LangSmithTracer } from './common/langsmith.tracer';
import { TranscriptLog } from './common/transcript.log';
import { DiagnosticsLog } from './common/diagnostics.log';
import { DEFAULT_THRESHOLD, GroundingMonitor } from './common/grounding.monitor';
import { readPage, TradeFigureMonitor } from './common/trade-figures.monitor';
import { PASSAGE_PAGE_MS } from './answer/passage-check';
import { CorrelationMiddleware } from './common/correlation.middleware';
import { AuthGuard } from './auth/auth.guard';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth/auth.controller';
import { PasswordResetController } from './auth/password-reset.controller';
import { PasswordResetService } from './auth/password-reset.service';
import { AUTH_SECRET } from './auth/auth.tokens';
import { TOKEN_VERIFIER } from './auth/token-verifier';
import { MOCK_USERS } from './auth/permission';
import { sessionSecret } from './auth/session-token';
import { SessionTokenVerifier } from './auth/session-verifier';
import { SignInLimiter } from './auth/sign-in.limiter';
import { domainsFrom, EntitySwitchPolicy } from './auth/entity-switch';
import { CompositeUserDirectory, DemoUserDirectory, USER_DIRECTORY } from './auth/user-directory';
import type { UserDirectory } from './auth/user-directory';
import { SqlUserDirectory } from './auth/sql-user-directory';
import { THREAD_REPOSITORY, InMemoryThreadRepository } from './conversation/thread.repository';
import type { ThreadRepository } from './conversation/thread.repository';
import { SqliteThreadRepository } from './conversation/sqlite-thread.repository';
import { SqlServerThreadRepository } from './conversation/sqlserver-thread.repository';
import { AppSqlPool } from './data/app-sql-pool';
import { sqlConnection } from './data/sql-connection';
import { loadRealTerritories } from './auth/territory-loader';
import { trackTerritoryLoad } from './auth/territory-ready';
import { INTERACTION_LOG_WRITER, NoopInteractionLogWriter, SqlInteractionLogWriter } from './common/interaction-log.writer';
import type { InteractionLogWriter } from './common/interaction-log.writer';
import { FEEDBACK_WRITER, NoopFeedbackWriter, SqlFeedbackWriter } from './feedback/feedback.writer';
import type { FeedbackWriter } from './feedback/feedback.writer';
import { FeedbackController } from './feedback/feedback.controller';
import { NoopVoiceSessionWriter, SqlVoiceSessionWriter, VOICE_SESSION_WRITER } from './realtime/voice-session.writer';
import type { VoiceSessionWriter } from './realtime/voice-session.writer';
import { VoiceSessionTracker } from './realtime/voice-session.tracker';
import { VoiceThreads } from './realtime/voice-threads';
import { NoResearchProvider, RESEARCH_PROVIDER } from './research/research.provider';
import type { ResearchProvider } from './research/research.provider';
import { EFFORT_BY_NEED, OpenAiResearchProvider, TRADE_SEARCH_TIMEOUT_MS } from './research/openai-research.provider';
import { RememberedResearchProvider } from './research/remembered-research.provider';
import { NoResearchStore, SqlResearchStore } from './research/research-store';
import { NoopResearchFindingsWriter, RESEARCH_FINDINGS_WRITER, SqlResearchFindingsWriter } from './research/research-findings.writer';
import type { ResearchFindingsWriter } from './research/research-findings.writer';
import { VOICE_LAB, VOICE_LAB_DAILY_DEFAULT, VoiceLab, voiceLabHosts } from './voice-lab/voice-lab.service';
import { VoiceLabController } from './voice-lab/voice-lab.controller';
import { setting } from './common/setting';

const APP_SQL_POOL = Symbol('APP_SQL_POOL');
import { LLM_PROVIDER } from './llm/llm.provider';
import type { LlmProvider } from './llm/llm.provider';
import { FakeLlmProvider } from './llm/fake-llm.provider';
import { OpenAiLlmProvider } from './llm/openai-llm.provider';
import { DATA_PROVIDER } from './data/data-provider';
import type { NudgeDataProvider } from './data/data-provider';
import { MockDataProvider } from './data/mock-data.provider';
import { DEFAULT_POOL_MAX, SqlDataProvider } from './data/sql-data.provider';
import { EntityContext, parseDevEntities } from './data/entity-context.service';
import { dataProviderFor } from './data/data-provider-choice';
import { EntityMiddleware } from './common/entity.middleware';

@Module({
  // WebController is last on purpose, since it matches everything and must only see what no API route claimed
  controllers: [
    AuthController,
    PasswordResetController,
    ConversationController,
    RealtimeController,
    VoiceLabController,
    FeedbackController,
    HealthController,
    WebController,
  ],
  providers: [
    ProgressBoard,
    CustomerSearchService,
    PipelineService,
    RealtimeService,
    ClassificationService,
    EntityResolutionService,
    SalesToolRouter,
    AnswerGenerationService,
    ValidationService,
    ConversationStateStore,
    SpokenLedger,
    VoiceSessionTracker,
    VoiceThreads,
    ThreadStore,
    CacheService,
    TelemetryService,
    {
      // built by hand so the threshold stays a constructor argument the tests can set, and Nest never tries to inject it
      provide: GroundingMonitor,
      useFactory: (): GroundingMonitor => new GroundingMonitor(Number(process.env.NUDGE_GROUNDING_THRESHOLD) || DEFAULT_THRESHOLD),
    },
    {
      provide: TradeFigureMonitor,
      useFactory: (): TradeFigureMonitor => {
        const searched = process.env.NUDGE_RESEARCH === 'on' && process.env.NUDGE_TRADE_SEARCH !== 'off';
        const on = searched && process.env.NUDGE_TRADE_FIGURE_CHECK !== 'off';
        if (searched)
          console.log(`[nudge/api] trade figures -> ${on ? 'read against the cited pages after each searched answer' : 'not checked'}`);
        return new TradeFigureMonitor(on);
      },
    },
    LangSmithTracer,
    TranscriptLog,
    DiagnosticsLog,
    AuthGuard,
    {
      provide: PasswordResetService,
      inject: [AUTH_SECRET, SessionTokenVerifier],
      useFactory: (secret: string, verifier: SessionTokenVerifier): PasswordResetService => {
        const conn = sqlConnection();
        return new PasswordResetService(
          conn ? new SqlUserDirectory(conn) : null,
          {
            apiKey: process.env.SENDGRID_API_KEY,
            templateId: process.env.NUDGE_PASSWORD_RESET_TEMPLATE_ID,
            publicUrl: process.env.NUDGE_PUBLIC_URL,
            fromEmail: process.env.NUDGE_EMAIL_FROM,
            secret,
          },
          verifier,
        );
      },
    },
    // every route signed in unless marked public, so a route added later starts closed
    { provide: APP_GUARD, useExisting: AuthGuard },
    // registered as a provider, or Nest builds the middleware with no arguments and the injected service arrives undefined
    EntityMiddleware,
    {
      // built by hand, or the defaulted numbers on its constructor are read as dependencies and Nest tries to inject Number
      provide: SignInLimiter,
      useFactory: (): SignInLimiter => new SignInLimiter(),
    },
    {
      provide: EntitySwitchPolicy,
      useFactory: (): EntitySwitchPolicy => {
        const domains = domainsFrom(process.env.NUDGE_ENTITY_SWITCH_DOMAINS);
        if (domains.length > 0) console.log(`[nudge/api] entity switching -> allowed for ${domains.join(', ')}`);
        return new EntitySwitchPolicy(domains);
      },
    },
    {
      provide: AUTH_SECRET,
      useFactory: (): string => sessionSecret(),
    },
    {
      provide: USER_DIRECTORY,
      inject: [AUTH_SECRET],
      useFactory: (secret: string): UserDirectory => {
        const conn = sqlConnection();
        const parts: UserDirectory[] = [];
        if (conn) {
          console.log(`[nudge/api] sign-in -> their own user table on ${conn.server}/${conn.database}, written only by a password reset`);
          parts.push(new SqlUserDirectory(conn, null, secret));
        }
        // named explicitly once real credentials are available, so a deployment cannot leave a shared password on by inheriting a default
        const demo = process.env.NUDGE_DEV_PASSWORD;
        if (demo || parts.length === 0) {
          console.warn(`[nudge/api] DEMO LOGINS ON (${MOCK_USERS.join(', ')}). Leave NUDGE_DEV_PASSWORD unset for a real deployment`);
          // the copied .env.example carries the line blank, which node loads as an empty string that counts as set
          parts.push(new DemoUserDirectory(demo || 'nudge'));
        }
        return parts.length === 1 ? parts[0] : new CompositeUserDirectory(parts);
      },
    },
    {
      // a factory, since its file path is a plain string Nest would otherwise try to inject
      provide: RevokedSessions,
      useFactory: (): RevokedSessions => new RevokedSessions(),
    },
    {
      provide: SessionTokenVerifier,
      inject: [USER_DIRECTORY, AUTH_SECRET, EntityContext, RevokedSessions],
      useFactory: (directory: UserDirectory, secret: string, entities: EntityContext, revoked: RevokedSessions): SessionTokenVerifier =>
        new SessionTokenVerifier(directory, secret, entities, revoked),
    },
    {
      provide: TOKEN_VERIFIER,
      inject: [SessionTokenVerifier],
      useFactory: (verifier: SessionTokenVerifier): SessionTokenVerifier => verifier,
    },
    {
      provide: EntityContext,
      useFactory: (): EntityContext => {
        const defaultEntity = Number(process.env.NUDGE_SQL_ENTITY) || 0;
        const allowed = parseDevEntities(process.env.NUDGE_DEV_ENTITIES);
        const service = new EntityContext(defaultEntity, allowed);
        if (service.enabled) {
          console.warn(
            `[nudge/api] DEV ENTITY SWITCH ON, ${service.entities.map((e) => e.id).join(' and ')}. Leave NUDGE_DEV_ENTITIES unset for a real deployment`,
          );
        }
        return service;
      },
    },
    {
      provide: DATA_PROVIDER,
      inject: [EntityContext],
      useFactory: (entities: EntityContext): NudgeDataProvider => {
        const conn = sqlConnection();
        if (conn) {
          // refusing to start is the right failure, an unscoped provider answers a rep with another company's account and looks like it worked
          const entityId = Number(process.env.NUDGE_SQL_ENTITY);
          if (!Number.isInteger(entityId) || entityId <= 0) {
            throw new Error(
              'NUDGE_SQL_ENTITY must be set to the entity id this instance may read ' +
                '(e.g. 1002). Without it, customer name resolution can reach another ' +
                "distributor's accounts.",
            );
          }
          console.log(
            `[nudge/api] data -> SqlDataProvider (${conn.server}/${conn.database}, read-only), certificate ${conn.trustServerCertificate ? 'trusted' : 'validated'}, per request the entity its session signed in to, ${entityId} when nothing pinned one`,
          );
          const poolMax = Number(process.env.NUDGE_SQL_POOL_MAX) || DEFAULT_POOL_MAX;
          // every entity the switch can reach needs its own territories, or the accounts of the entity it started on come back not found
          const wanted = entities.enabled ? entities.entities.map((e) => e.id) : [entityId];
          for (const id of wanted) {
            // not awaited here, so a failure keeps the hand-made lists in place, empties no scope and does not hold up the boot
            const load = loadRealTerritories({ ...conn, entityId: id })
              .then((loaded) => {
                for (const t of loaded) {
                  console.log(
                    `[nudge/api] territory -> entity ${id}, ${t.login} = rep ${t.repUserId}, ${t.accounts} accounts, categories ${t.categories.join('/')}`,
                  );
                }
              })
              .catch((err: unknown) => {
                console.warn(`[nudge/api] real territories unavailable for entity ${id}, keeping mock scopes: ${(err as Error).message}`);
              });
            // a sign-in waits on this, since the read takes seconds and a sign-in that raced it and lost would be cached for five minutes
            trackTerritoryLoad(id, load);
          }
          const build = (id: number): NudgeDataProvider => new SqlDataProvider({ ...conn, entityId: id, poolMax });
          return dataProviderFor(entities, build);
        }
        console.log('[nudge/api] data -> MockDataProvider (set NUDGE_SQL_* to use real SQL)');
        return new MockDataProvider();
      },
    },
    {
      provide: REALTIME_BROKER,
      useFactory: (): RealtimeBroker => {
        const apiKey = process.env.OPENAI_API_KEY;
        if (apiKey) {
          console.log('[nudge/api] realtime -> OpenAiRealtimeBroker');
          return new OpenAiRealtimeBroker({
            apiKey,
            model: setting('NUDGE_REALTIME_MODEL', 'gpt-realtime-2.1'),
            voice: setting('NUDGE_REALTIME_VOICE', REALTIME_VOICE_DEFAULT),
            // without a pinned language the model answers in whatever it thinks it heard
            language: setting('NUDGE_REALTIME_LANGUAGE', 'en'),
            speed: voiceSpeed(process.env.NUDGE_VOICE_SPEED),
            readerModel: setting('NUDGE_READER_MODEL', READER_MODEL_DEFAULT),
          });
        }
        console.log('[nudge/api] realtime -> FakeRealtimeBroker (offline simulator)');
        return new FakeRealtimeBroker();
      },
    },
    {
      provide: VOICE_LAB,
      useFactory: (): VoiceLab => {
        const hosts = voiceLabHosts(process.env.NUDGE_VOICE_LAB);
        const cap = Number.parseInt(process.env.NUDGE_VOICE_LAB_DAILY ?? '', 10);
        const dailyCap = Number.isFinite(cap) && cap > 0 ? cap : VOICE_LAB_DAILY_DEFAULT;
        if (hosts === 'any' || hosts.length > 0) {
          const where = hosts === 'any' ? 'at any address' : `at ${hosts.join(', ')} only`;
          console.log(
            `[nudge/api] VOICE TESTS PAGE ON ${where}, ${dailyCap} a day per login. Leave NUDGE_VOICE_LAB unset for a real deployment`,
          );
        }
        return new VoiceLab({
          hosts,
          apiKey: process.env.OPENAI_API_KEY || null,
          model: setting('NUDGE_REALTIME_MODEL', 'gpt-realtime-2.1'),
          transcribeModel: setting('NUDGE_TRANSCRIBE_MODEL', 'gpt-transcribe'),
          voice: setting('NUDGE_REALTIME_VOICE', REALTIME_VOICE_DEFAULT),
          speed: voiceSpeed(process.env.NUDGE_VOICE_SPEED),
          dailyCap,
        });
      },
    },
    {
      provide: APP_SQL_POOL,
      useFactory: (): AppSqlPool | null => {
        if (process.env.NUDGE_APP_SQL === 'off') {
          console.log('[nudge/api] app SQL -> off, conversations stay local and SQL activity writers are disabled');
          return null;
        }
        const conn = sqlConnection();
        if (!conn) return null;
        return new AppSqlPool({
          ...conn,
          tenantId: process.env.NUDGE_SQL_ENTITY ?? process.env.NUDGE_TENANT_ID ?? '1002',
        });
      },
    },
    {
      provide: INTERACTION_LOG_WRITER,
      inject: [APP_SQL_POOL],
      useFactory: (pool: AppSqlPool | null): InteractionLogWriter => {
        if (pool) {
          console.log('[nudge/api] interaction log -> SQL Server');
          return new SqlInteractionLogWriter(pool);
        }
        console.log('[nudge/api] interaction log -> off (set NUDGE_SQL_* to record)');
        return new NoopInteractionLogWriter();
      },
    },
    {
      provide: FEEDBACK_WRITER,
      inject: [APP_SQL_POOL],
      useFactory: (pool: AppSqlPool | null): FeedbackWriter => (pool ? new SqlFeedbackWriter(pool) : new NoopFeedbackWriter()),
    },
    {
      provide: RESEARCH_PROVIDER,
      inject: [APP_SQL_POOL],
      useFactory: (pool: AppSqlPool | null): ResearchProvider => {
        const apiKey = process.env.OPENAI_API_KEY;
        if (process.env.NUDGE_RESEARCH !== 'on' || !apiKey) {
          console.log('[nudge/api] research -> off, answers say so rather than guessing');
          return new NoResearchProvider();
        }
        const model = setting('NUDGE_RESEARCH_MODEL', 'gpt-5.6-luna');
        const forced = process.env.NUDGE_RESEARCH_EFFORT;
        const effort = forced ? { technical: forced, availability: forced, background: forced, people: forced } : EFFORT_BY_NEED;
        console.log(
          `[nudge/api] research -> live web search on ${model}, effort ${effort.technical}/${effort.background} for a product/a company, ${MANUFACTURER_DOMAINS.length} manufacturer domains`,
        );
        const searchesTrade = process.env.NUDGE_TRADE_SEARCH !== 'off';
        const checksPassages = process.env.NUDGE_PASSAGE_CHECK !== 'off';
        console.log(
          `[nudge/api] brief passages -> ${checksPassages ? `checked against their cited pages, each read given ${PASSAGE_PAGE_MS}ms` : 'not checked against their pages'}`,
        );
        console.log(
          `[nudge/api] trade answers -> ${searchesTrade ? `searched and synthesised, giving up after ${Number(process.env.NUDGE_TRADE_TIMEOUT_MS) || TRADE_SEARCH_TIMEOUT_MS}ms and answering unsearched` : "unsearched, from the model's own knowledge"}`,
        );
        const web = new OpenAiResearchProvider({
          apiKey,
          model,
          effort,
          manufacturerDomains: MANUFACTURER_DOMAINS,
          timeoutMs: Number(process.env.NUDGE_RESEARCH_TIMEOUT_MS) || undefined,
          searchesTrade,
          tradeTimeoutMs: Number(process.env.NUDGE_TRADE_TIMEOUT_MS) || undefined,
          pageReader: checksPassages ? (url: string) => readPage(url, PASSAGE_PAGE_MS) : undefined,
          productPageReader: (url: string) => readPage(url, PASSAGE_PAGE_MS),
        });
        const store = pool ? new SqlResearchStore(pool) : new NoResearchStore();
        console.log(
          `[nudge/api] research -> reuse ${pool ? 'on, findings held since this server started are read back before any search' : 'off, no app database to read'}`,
        );
        return new RememberedResearchProvider(store, web);
      },
    },
    {
      provide: RESEARCH_FINDINGS_WRITER,
      inject: [APP_SQL_POOL],
      useFactory: (pool: AppSqlPool | null): ResearchFindingsWriter =>
        pool ? new SqlResearchFindingsWriter(pool) : new NoopResearchFindingsWriter(),
    },
    {
      provide: VOICE_SESSION_WRITER,
      inject: [APP_SQL_POOL],
      useFactory: (pool: AppSqlPool | null): VoiceSessionWriter => (pool ? new SqlVoiceSessionWriter(pool) : new NoopVoiceSessionWriter()),
    },
    {
      provide: THREAD_REPOSITORY,
      inject: [APP_SQL_POOL],
      useFactory: (pool: AppSqlPool | null): ThreadRepository => {
        if (pool && process.env.NUDGE_THREADS !== 'sqlite') {
          console.log(`[nudge/api] threads -> SQL Server (${pool.cfg.server}/${pool.cfg.database})`);
          const repo = new SqlServerThreadRepository(pool);
          void repo.verify().catch((err: unknown) => {
            console.error(`[nudge/api] thread store unusable, and /api/ready fails until it is fixed: ${(err as Error).message}`);
          });
          return repo;
        }
        const db = process.env.NUDGE_DB;
        if (db) {
          console.log(`[nudge/api] threads -> SQLite (${db})`);
          return new SqliteThreadRepository(db);
        }
        console.log('[nudge/api] threads -> in-memory (set NUDGE_DB or NUDGE_SQL_* to persist)');
        return new InMemoryThreadRepository();
      },
    },
    {
      provide: LLM_PROVIDER,
      useFactory: (): LlmProvider => {
        const apiKey = process.env.OPENAI_API_KEY;
        if (apiKey) {
          console.log('[nudge/api] using OpenAiLlmProvider');
          return new OpenAiLlmProvider({
            apiKey,
            fastModel: setting('NUDGE_FAST_MODEL', 'gpt-5.4-mini'),
            smartModel: setting('NUDGE_SMART_MODEL', 'gpt-5.4-mini'),
          });
        }
        console.log('[nudge/api] no OPENAI_API_KEY - using FakeLlmProvider (offline)');
        return new FakeLlmProvider();
      },
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // the entity is pinned before the guard runs, so the scope the guard builds already holds that entity's accounts
    consumer.apply(CorrelationMiddleware, EntityMiddleware).forRoutes('*');
  }
}
