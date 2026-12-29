-- Run in the Nudge application database before deploying Stop/Edit.
-- Original messages and answer parts remain available for audit.
SET XACT_ABORT ON;
BEGIN TRANSACTION;

IF COL_LENGTH(N'dbo.Nudge_ConversationMessages', N'SupersededBy') IS NULL
    ALTER TABLE dbo.Nudge_ConversationMessages ADD SupersededBy UNIQUEIDENTIFIER NULL;
IF COL_LENGTH(N'dbo.Nudge_ConversationMessages', N'SupersededAt') IS NULL
    ALTER TABLE dbo.Nudge_ConversationMessages ADD SupersededAt DATETIME2(3) NULL;

COMMIT TRANSACTION;

-- Before-turn snapshots use existing message parts (PartType = 'before-state',
-- PartIndex = 2). Older turns have no such snapshot and cannot be edited.
