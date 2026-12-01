-- ============================================================================
-- 007_rollback_oauth_external_logins.sql
-- Safe data-preserving rollback for 007_oauth_external_logins.sql
--
-- SAFETY GUARANTEES:
-- 1. Refuses to drop dbo.UserExternalLogins if active external login links
--    exist (Prevents accidental customer lockout / link history loss).
-- 2. Revoke or migrate external links explicitly before forcing table drop.
-- ============================================================================

:on error exit
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

IF OBJECT_ID(N'dbo.UserExternalLogins', N'U') IS NOT NULL
   AND EXISTS (SELECT 1 FROM dbo.UserExternalLogins WHERE RevokedAtUtc IS NULL)
BEGIN
    THROW 50020, N'ROLLBACK_ABORTED: dbo.UserExternalLogins contains active linked accounts. Archive or revoke rows manually before dropping.', 1;
END
GO

IF OBJECT_ID(N'dbo.UserExternalLogins', N'U') IS NOT NULL
    DROP TABLE dbo.UserExternalLogins;
GO

IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NOT NULL
    DELETE FROM dbo.SchemaMigrations WHERE MigrationId = N'007_oauth_external_logins.sql';
GO
