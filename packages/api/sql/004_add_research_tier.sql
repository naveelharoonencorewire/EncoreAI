-- Adds the source tier to the research findings table. Run after 001, then run 005.
-- Additive and nullable, so it is safe against a table already holding rows and safe to run twice.
-- The tier is stored because it depends on the manufacturer being researched when the page was fetched, which the row alone cannot tell.

IF COL_LENGTH(N'dbo.Nudge_ResearchFindings', N'Tier') IS NULL
BEGIN
    ALTER TABLE dbo.Nudge_ResearchFindings
        ADD Tier NVARCHAR(20) NULL;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Nudge_ResearchFindings_Tier'
)
BEGIN
    ALTER TABLE dbo.Nudge_ResearchFindings
        ADD CONSTRAINT CK_Nudge_ResearchFindings_Tier
            CHECK (Tier IS NULL OR Tier IN
                ('seller', 'manufacturer', 'independent', 'distributor', 'trade_press', 'informal'));
END
GO

-- finds everything served from a weak source, which is the query worth having when a figure is disputed
IF NOT EXISTS (
    SELECT 1 FROM sys.indexes WHERE name = N'IX_Nudge_ResearchFindings_Tier'
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_Nudge_ResearchFindings_Tier
        ON dbo.Nudge_ResearchFindings (TenantId, Tier, RetrievedAt DESC);
END
GO
