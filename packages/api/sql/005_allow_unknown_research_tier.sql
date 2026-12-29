-- Widens the tier check from 004 to the seventh tier, a page on a site nothing recognises. Run after 004.
-- Without it a finding on such a page fails to insert, and the API logs that as a warning rather than losing the answer.
-- Safe to run twice and against a table already holding rows, since the old set of tiers is a subset of the new one.

IF EXISTS (
    SELECT 1 FROM sys.check_constraints WHERE name = N'CK_Nudge_ResearchFindings_Tier'
)
BEGIN
    ALTER TABLE dbo.Nudge_ResearchFindings
        DROP CONSTRAINT CK_Nudge_ResearchFindings_Tier;
END
GO

ALTER TABLE dbo.Nudge_ResearchFindings
    ADD CONSTRAINT CK_Nudge_ResearchFindings_Tier
        CHECK (Tier IS NULL OR Tier IN
            ('seller', 'manufacturer', 'independent', 'distributor', 'trade_press', 'informal', 'unknown'));
GO
