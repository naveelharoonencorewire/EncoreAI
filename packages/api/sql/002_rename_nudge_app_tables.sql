-- Rename the Nudge application tables
-- edit the mapping block below, run once to see what it would do, then set @WhatIf = 0 and run it again
-- it also renames the constraints, defaults and indexes carrying the old table name, which sp_rename leaves behind
-- after running this, update packages/api/src/data/app-table-names.ts, the only place in the code that spells these names out

SET NOCOUNT ON;

DECLARE @WhatIf BIT = 1;   -- 1 = print only, 0 = actually rename

DECLARE @Map TABLE (OldName SYSNAME NOT NULL PRIMARY KEY, NewName SYSNAME NOT NULL);

-- ---- EDIT HERE ----------------------------------------------------------
INSERT INTO @Map (OldName, NewName) VALUES
    (N'Nudge_ConversationThreads',      N'Nudge_ConversationThreads'),
    (N'Nudge_ConversationMessages',     N'Nudge_ConversationMessages'),
    (N'Nudge_ConversationMessageParts', N'Nudge_ConversationMessageParts'),
    (N'Nudge_InteractionLog',           N'Nudge_InteractionLog'),
    (N'Nudge_ResearchFindings',         N'Nudge_ResearchFindings'),
    (N'Nudge_AnswerFeedback',           N'Nudge_AnswerFeedback'),
    (N'Nudge_VoiceSessions',            N'Nudge_VoiceSessions');
-- ---- STOP EDITING -------------------------------------------------------

DECLARE @OldName SYSNAME, @NewName SYSNAME, @Old SYSNAME, @New SYSNAME, @Sql NVARCHAR(1000);

DECLARE TableCursor CURSOR LOCAL FAST_FORWARD FOR
    SELECT OldName, NewName FROM @Map WHERE OldName <> NewName;

OPEN TableCursor;
FETCH NEXT FROM TableCursor INTO @OldName, @NewName;

WHILE @@FETCH_STATUS = 0
BEGIN
    IF OBJECT_ID(N'dbo.' + QUOTENAME(@OldName), N'U') IS NULL
    BEGIN
        PRINT N'SKIP: dbo.' + @OldName + N' does not exist.';
        FETCH NEXT FROM TableCursor INTO @OldName, @NewName;
        CONTINUE;
    END

    -- constraints first
    DECLARE ConstraintCursor CURSOR LOCAL FAST_FORWARD FOR
        SELECT o.name, REPLACE(o.name, @OldName, @NewName)
        FROM sys.objects AS o
        WHERE o.parent_object_id = OBJECT_ID(N'dbo.' + QUOTENAME(@OldName))
          AND o.type IN ('PK', 'F', 'UQ', 'C', 'D')
          AND o.name LIKE N'%' + @OldName + N'%';

    OPEN ConstraintCursor;
    FETCH NEXT FROM ConstraintCursor INTO @Old, @New;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        SET @Sql = N'EXEC sp_rename N''dbo.' + @Old + N''', N''' + @New + N''', ''OBJECT'';';
        IF @WhatIf = 1 PRINT @Sql; ELSE EXEC sp_executesql @Sql;
        FETCH NEXT FROM ConstraintCursor INTO @Old, @New;
    END
    CLOSE ConstraintCursor;
    DEALLOCATE ConstraintCursor;

    -- then standalone indexes, the constraint-backed ones were renamed above
    DECLARE IndexCursor CURSOR LOCAL FAST_FORWARD FOR
        SELECT i.name, REPLACE(i.name, @OldName, @NewName)
        FROM sys.indexes AS i
        WHERE i.object_id = OBJECT_ID(N'dbo.' + QUOTENAME(@OldName))
          AND i.is_primary_key = 0
          AND i.is_unique_constraint = 0
          AND i.name IS NOT NULL
          AND i.name LIKE N'%' + @OldName + N'%';

    OPEN IndexCursor;
    FETCH NEXT FROM IndexCursor INTO @Old, @New;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        SET @Sql = N'EXEC sp_rename N''dbo.' + @OldName + N'.' + @Old
                 + N''', N''' + @New + N''', ''INDEX'';';
        IF @WhatIf = 1 PRINT @Sql; ELSE EXEC sp_executesql @Sql;
        FETCH NEXT FROM IndexCursor INTO @Old, @New;
    END
    CLOSE IndexCursor;
    DEALLOCATE IndexCursor;

    -- table last, so everything above can still find it by its old name
    SET @Sql = N'EXEC sp_rename N''dbo.' + @OldName + N''', N''' + @NewName + N''';';
    IF @WhatIf = 1 PRINT @Sql; ELSE EXEC sp_executesql @Sql;

    FETCH NEXT FROM TableCursor INTO @OldName, @NewName;
END

CLOSE TableCursor;
DEALLOCATE TableCursor;

IF @WhatIf = 1
    PRINT N'';
IF @WhatIf = 1
    PRINT N'Nothing was changed. Set @WhatIf = 0 to run these for real.';
GO
