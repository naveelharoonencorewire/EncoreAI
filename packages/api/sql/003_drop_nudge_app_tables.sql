-- Drop the Nudge application tables
-- destroys conversation history, the interaction log and all feedback
-- exists so a botched create can be rolled back during setup, it is not a maintenance script
-- will not run until @IUnderstand is set to 1

SET NOCOUNT ON;

DECLARE @IUnderstand BIT = 0;

IF @IUnderstand <> 1
BEGIN
    PRINT N'Refusing to run. This drops all conversation history, the';
    PRINT N'interaction log and all feedback. Set @IUnderstand = 1 if that';
    PRINT N'is genuinely what you want.';
    RETURN;
END

DROP TABLE IF EXISTS dbo.Nudge_AnswerFeedback;
DROP TABLE IF EXISTS dbo.Nudge_ConversationMessageParts;
DROP TABLE IF EXISTS dbo.Nudge_VoiceSessions;
DROP TABLE IF EXISTS dbo.Nudge_ConversationMessages;
DROP TABLE IF EXISTS dbo.Nudge_ResearchFindings;
DROP TABLE IF EXISTS dbo.Nudge_InteractionLog;
DROP TABLE IF EXISTS dbo.Nudge_ConversationThreads;

PRINT N'Nudge application tables dropped.';
GO
