-- Nudge application tables for Datawhispers, schema dbo
-- safe to run more than once, every object is guarded
-- the underscore keeps these clear of the generated NudgeWhispers / NudgeRevenueTable layer, which is rebuilt on every load
-- no audio is ever stored, voice sessions hold timings and counts only

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- one row per conversation, belongs to a user and never moves
IF OBJECT_ID(N'dbo.Nudge_ConversationThreads', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Nudge_ConversationThreads
    (
        ThreadId        UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT DF_Nudge_ConversationThreads_ThreadId DEFAULT (NEWSEQUENTIALID()),
        TenantId        NVARCHAR(50)    NOT NULL,   -- entity id
        UserId          NVARCHAR(100)   NOT NULL,   -- whoever the auth layer resolves
        SessionId       NVARCHAR(100)   NULL,       -- the browser session it started in, which does not decide access
        Title           NVARCHAR(400)   NULL,       -- derived from the first question
        CustId          INT             NULL,       -- account in focus, if one is pinned
        CustomerName    NVARCHAR(200)   NULL,       -- denormalised for display
        Channel         NVARCHAR(20)    NOT NULL,   -- 'text' | 'voice'
        StartedAt       DATETIME2(3)    NOT NULL
            CONSTRAINT DF_Nudge_ConversationThreads_StartedAt DEFAULT (SYSUTCDATETIME()),
        LastMessageAt   DATETIME2(3)    NULL,
        MessageCount    INT             NOT NULL
            CONSTRAINT DF_Nudge_ConversationThreads_MessageCount DEFAULT (0),
        ClosedAt        DATETIME2(3)    NULL,

        CONSTRAINT PK_Nudge_ConversationThreads PRIMARY KEY CLUSTERED (ThreadId),
        CONSTRAINT CK_Nudge_ConversationThreads_Channel
            CHECK (Channel IN (N'text', N'voice'))
    );

    CREATE NONCLUSTERED INDEX IX_Nudge_ConversationThreads_User
        ON dbo.Nudge_ConversationThreads (TenantId, UserId, LastMessageAt DESC)
        INCLUDE (Title, CustomerName, Channel);

    CREATE NONCLUSTERED INDEX IX_Nudge_ConversationThreads_Cust
        ON dbo.Nudge_ConversationThreads (TenantId, CustId, StartedAt DESC);
END
GO

-- one row per turn - written and spoken are separate because what is said aloud is not what appears on screen, dates get read as words and item codes as a category while the written form keeps the code as a tap target
IF OBJECT_ID(N'dbo.Nudge_ConversationMessages', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Nudge_ConversationMessages
    (
        MessageId       UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT DF_Nudge_ConversationMessages_MessageId DEFAULT (NEWSEQUENTIALID()),
        ThreadId        UNIQUEIDENTIFIER NOT NULL,
        Seq             INT             NOT NULL,   -- 1-based order within the thread
        Role            NVARCHAR(20)    NOT NULL,   -- 'rep' | 'nudge' | 'system'
        Channel         NVARCHAR(20)    NOT NULL,   -- 'text' | 'voice'
        WrittenText     NVARCHAR(MAX)   NULL,       -- what appears on screen
        SpokenText      NVARCHAR(MAX)   NULL,       -- what was said aloud, when it differs
        Outcome         NVARCHAR(40)    NULL,       -- answered | partial | clarify | refused | unsupported | not_found | error
        DataAsOf        NVARCHAR(50)    NULL,       -- so an answer read back next year still says which data it came from
        CorrelationId   NVARCHAR(64)    NULL,       -- joins to Nudge_InteractionLog
        CreatedAt       DATETIME2(3)    NOT NULL
            CONSTRAINT DF_Nudge_ConversationMessages_CreatedAt DEFAULT (SYSUTCDATETIME()),

        CONSTRAINT PK_Nudge_ConversationMessages PRIMARY KEY CLUSTERED (MessageId),
        CONSTRAINT FK_Nudge_ConversationMessages_Thread
            FOREIGN KEY (ThreadId) REFERENCES dbo.Nudge_ConversationThreads (ThreadId),
        CONSTRAINT UQ_Nudge_ConversationMessages_ThreadSeq UNIQUE (ThreadId, Seq),
        CONSTRAINT CK_Nudge_ConversationMessages_Role
            CHECK (Role IN (N'rep', N'nudge', N'system')),
        CONSTRAINT CK_Nudge_ConversationMessages_Channel
            CHECK (Channel IN (N'text', N'voice'))
    );

    CREATE NONCLUSTERED INDEX IX_Nudge_ConversationMessages_Thread
        ON dbo.Nudge_ConversationMessages (ThreadId, Seq);

    CREATE NONCLUSTERED INDEX IX_Nudge_ConversationMessages_Correlation
        ON dbo.Nudge_ConversationMessages (CorrelationId)
        WHERE CorrelationId IS NOT NULL;
END
GO

-- an answer carries ordered typed parts rather than one blob of prose
-- PartType has no CHECK on purpose, adding a part type should be a code change not a migration
IF OBJECT_ID(N'dbo.Nudge_ConversationMessageParts', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Nudge_ConversationMessageParts
    (
        PartId          BIGINT          NOT NULL IDENTITY(1,1),
        MessageId       UNIQUEIDENTIFIER NOT NULL,
        PartIndex       INT             NOT NULL,   -- 0-based render order
        PartType        NVARCHAR(30)    NOT NULL,   -- 'answer' at index 0, and 'state' at index 1 on a thread's latest answer only
        Payload         NVARCHAR(MAX)   NULL,       -- JSON, shape depends on PartType
        CreatedAt       DATETIME2(3)    NOT NULL
            CONSTRAINT DF_Nudge_ConversationMessageParts_CreatedAt DEFAULT (SYSUTCDATETIME()),

        CONSTRAINT PK_Nudge_ConversationMessageParts PRIMARY KEY CLUSTERED (PartId),
        CONSTRAINT FK_Nudge_ConversationMessageParts_Message
            FOREIGN KEY (MessageId) REFERENCES dbo.Nudge_ConversationMessages (MessageId),
        CONSTRAINT UQ_Nudge_ConversationMessageParts_Order UNIQUE (MessageId, PartIndex),
        CONSTRAINT CK_Nudge_ConversationMessageParts_Payload
            CHECK (Payload IS NULL OR ISJSON(Payload) = 1)
    );
END
GO

-- the route and the timings for every question asked, answered or not
-- deliberately independent of the conversation tables, a question that fails before a thread exists still gets logged, hence the nullable ThreadId
IF OBJECT_ID(N'dbo.Nudge_InteractionLog', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Nudge_InteractionLog
    (
        InteractionId   BIGINT          NOT NULL IDENTITY(1,1),
        CorrelationId   NVARCHAR(64)    NOT NULL,
        TenantId        NVARCHAR(50)    NOT NULL,
        UserId          NVARCHAR(100)   NOT NULL,
        ThreadId        UNIQUEIDENTIFIER NULL,
        MessageId       UNIQUEIDENTIFIER NULL,
        Channel         NVARCHAR(20)    NOT NULL,   -- 'text' | 'voice'
        Question        NVARCHAR(MAX)   NULL,
        Intent          NVARCHAR(60)    NULL,       -- what the classifier decided
        ToolName        NVARCHAR(100)   NULL,       -- which approved tool ran, if any
        CustId          INT             NULL,
        CustomerName    NVARCHAR(200)   NULL,
        Outcome         NVARCHAR(40)    NOT NULL,   -- answered | partial | clarify | refused | unsupported | not_found | error
        TotalMs         INT             NULL,
        Spans           NVARCHAR(MAX)   NULL,       -- JSON: per-stage name, status, durationMs
        LlmCalls        NVARCHAR(MAX)   NULL,       -- JSON: model, tokens, purpose per call
        TraceId         NVARCHAR(100)   NULL,       -- LangSmith trace, for the deep dive
        AsOf            NVARCHAR(50)    NULL,       -- the data's own as-of label
        ErrorMessage    NVARCHAR(MAX)   NULL,
        CreatedAt       DATETIME2(3)    NOT NULL
            CONSTRAINT DF_Nudge_InteractionLog_CreatedAt DEFAULT (SYSUTCDATETIME()),

        CONSTRAINT PK_Nudge_InteractionLog PRIMARY KEY CLUSTERED (InteractionId),
        CONSTRAINT CK_Nudge_InteractionLog_Spans
            CHECK (Spans IS NULL OR ISJSON(Spans) = 1),
        CONSTRAINT CK_Nudge_InteractionLog_LlmCalls
            CHECK (LlmCalls IS NULL OR ISJSON(LlmCalls) = 1)
    );

    CREATE NONCLUSTERED INDEX IX_Nudge_InteractionLog_Correlation
        ON dbo.Nudge_InteractionLog (CorrelationId);

    CREATE NONCLUSTERED INDEX IX_Nudge_InteractionLog_UserTime
        ON dbo.Nudge_InteractionLog (TenantId, UserId, CreatedAt DESC)
        INCLUDE (Outcome, ToolName, TotalMs);

    -- supports "what is failing", the first query anyone debugging runs
    CREATE NONCLUSTERED INDEX IX_Nudge_InteractionLog_Outcome
        ON dbo.Nudge_InteractionLog (TenantId, Outcome, CreatedAt DESC);
END
GO

-- external research, kept because it has to be - a finding is attributed to a source or it is not used
-- ExpiresAt has no default until the freshness rule is set
IF OBJECT_ID(N'dbo.Nudge_ResearchFindings', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Nudge_ResearchFindings
    (
        FindingId       BIGINT          NOT NULL IDENTITY(1,1),
        TenantId        NVARCHAR(50)    NOT NULL,
        Subject         NVARCHAR(400)   NOT NULL,   -- the company or manufacturer researched
        CustId          INT             NULL,       -- set when the subject is one of their accounts
        Query           NVARCHAR(1000)  NULL,       -- what was actually searched
        FindingText     NVARCHAR(MAX)   NOT NULL,
        SourceName      NVARCHAR(400)   NULL,
        SourceUrl       NVARCHAR(2000)  NOT NULL,
        PublishedAt     DATETIME2(3)    NULL,       -- source's own date, when it has one
        RetrievedAt     DATETIME2(3)    NOT NULL
            CONSTRAINT DF_Nudge_ResearchFindings_RetrievedAt DEFAULT (SYSUTCDATETIME()),
        ExpiresAt       DATETIME2(3)    NULL,       -- freshness policy, not yet set
        CorrelationId   NVARCHAR(64)    NULL,
        CreatedAt       DATETIME2(3)    NOT NULL
            CONSTRAINT DF_Nudge_ResearchFindings_CreatedAt DEFAULT (SYSUTCDATETIME()),

        CONSTRAINT PK_Nudge_ResearchFindings PRIMARY KEY CLUSTERED (FindingId)
    );

    CREATE NONCLUSTERED INDEX IX_Nudge_ResearchFindings_Subject
        ON dbo.Nudge_ResearchFindings (TenantId, Subject, RetrievedAt DESC);

    CREATE NONCLUSTERED INDEX IX_Nudge_ResearchFindings_Cust
        ON dbo.Nudge_ResearchFindings (TenantId, CustId, RetrievedAt DESC)
        WHERE CustId IS NOT NULL;
END
GO

-- Rating is -1, 0 or 1 rather than text so it can be averaged without a lookup
IF OBJECT_ID(N'dbo.Nudge_AnswerFeedback', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Nudge_AnswerFeedback
    (
        FeedbackId      BIGINT          NOT NULL IDENTITY(1,1),
        MessageId       UNIQUEIDENTIFIER NULL,
        CorrelationId   NVARCHAR(64)    NULL,
        TenantId        NVARCHAR(50)    NOT NULL,
        UserId          NVARCHAR(100)   NOT NULL,
        Rating          SMALLINT        NOT NULL,   -- -1 unhelpful, 0 neutral, 1 helpful
        Reason          NVARCHAR(100)   NULL,       -- optional preset: 'wrong number', 'not what I asked'
        Comment         NVARCHAR(MAX)   NULL,
        CreatedAt       DATETIME2(3)    NOT NULL
            CONSTRAINT DF_Nudge_AnswerFeedback_CreatedAt DEFAULT (SYSUTCDATETIME()),

        CONSTRAINT PK_Nudge_AnswerFeedback PRIMARY KEY CLUSTERED (FeedbackId),
        CONSTRAINT FK_Nudge_AnswerFeedback_Message
            FOREIGN KEY (MessageId) REFERENCES dbo.Nudge_ConversationMessages (MessageId),
        CONSTRAINT CK_Nudge_AnswerFeedback_Rating
            CHECK (Rating IN (-1, 0, 1))
    );

    CREATE NONCLUSTERED INDEX IX_Nudge_AnswerFeedback_Message
        ON dbo.Nudge_AnswerFeedback (MessageId)
        WHERE MessageId IS NOT NULL;

    CREATE NONCLUSTERED INDEX IX_Nudge_AnswerFeedback_Rating
        ON dbo.Nudge_AnswerFeedback (TenantId, Rating, CreatedAt DESC);
END
GO

-- one row per voice session, no audio
-- FiguresChecked and FiguresUnsupported record the spoken-figure check, since on the voice path the model speaks straight to the rep
IF OBJECT_ID(N'dbo.Nudge_VoiceSessions', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Nudge_VoiceSessions
    (
        VoiceSessionId      UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT DF_Nudge_VoiceSessions_VoiceSessionId DEFAULT (NEWSEQUENTIALID()),
        TenantId            NVARCHAR(50)    NOT NULL,
        UserId              NVARCHAR(100)   NOT NULL,
        ThreadId            UNIQUEIDENTIFIER NULL,
        ProviderSessionId   NVARCHAR(200)   NULL,   -- the realtime provider's own id
        Voice               NVARCHAR(40)    NULL,
        Language            NVARCHAR(10)    NULL,
        StartedAt           DATETIME2(3)    NOT NULL
            CONSTRAINT DF_Nudge_VoiceSessions_StartedAt DEFAULT (SYSUTCDATETIME()),
        EndedAt             DATETIME2(3)    NULL,
        DurationMs          INT             NULL,
        TurnCount           INT             NOT NULL
            CONSTRAINT DF_Nudge_VoiceSessions_TurnCount DEFAULT (0),
        ToolCallCount       INT             NOT NULL
            CONSTRAINT DF_Nudge_VoiceSessions_ToolCallCount DEFAULT (0),
        FiguresChecked      INT             NULL,   -- figures spoken and checked
        FiguresUnsupported  INT             NULL,   -- of those, how many had no source
        EndReason           NVARCHAR(60)    NULL,   -- 'user_stopped' | 'timeout' | 'error' | 'provider_closed'
        ErrorMessage        NVARCHAR(MAX)   NULL,

        CONSTRAINT PK_Nudge_VoiceSessions PRIMARY KEY CLUSTERED (VoiceSessionId),
        CONSTRAINT FK_Nudge_VoiceSessions_Thread
            FOREIGN KEY (ThreadId) REFERENCES dbo.Nudge_ConversationThreads (ThreadId)
    );

    CREATE NONCLUSTERED INDEX IX_Nudge_VoiceSessions_UserTime
        ON dbo.Nudge_VoiceSessions (TenantId, UserId, StartedAt DESC);

    -- finds sessions that spoke a figure with no source behind it
    CREATE NONCLUSTERED INDEX IX_Nudge_VoiceSessions_Unsupported
        ON dbo.Nudge_VoiceSessions (TenantId, StartedAt DESC)
        INCLUDE (FiguresChecked, FiguresUnsupported)
        WHERE FiguresUnsupported > 0;
END
GO

PRINT 'Nudge application tables are in place.';
GO
