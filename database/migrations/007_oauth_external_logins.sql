-- ============================================================================
-- 007_oauth_external_logins.sql
-- Phase 3: Federated OAuth / OpenID Connect External Login Links
-- Safe, additive migration for Google OIDC and Facebook Login (customer-only).
-- NOTE: Do NOT execute automatically against production databases without
-- reviewing audit/PHASE_3_DATABASE_MIGRATION_REVIEW.md.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

IF OBJECT_ID(N'dbo.UserExternalLogins', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserExternalLogins (
        ExternalLoginId       BIGINT         IDENTITY(1,1) NOT NULL PRIMARY KEY,
        UserId                BIGINT         NOT NULL FOREIGN KEY REFERENCES dbo.Users(UserId),
        Provider              VARCHAR(20)    NOT NULL
            CONSTRAINT CK_UserExternalLogins_Provider CHECK (Provider IN ('GOOGLE', 'FACEBOOK')),
        ProviderSubject       VARCHAR(255)   NOT NULL,
        ProviderEmail         NVARCHAR(254)  NULL,
        ProviderEmailVerified BIT            NOT NULL CONSTRAINT DF_UEL_EmailVerified DEFAULT 0,
        LinkedAtUtc           DATETIME2(3)   NOT NULL CONSTRAINT DF_UEL_Linked DEFAULT SYSUTCDATETIME(),
        LastUsedAtUtc         DATETIME2(3)   NULL,
        RevokedAtUtc          DATETIME2(3)   NULL,
        CreatedAtUtc          DATETIME2(3)   NOT NULL CONSTRAINT DF_UEL_Created DEFAULT SYSUTCDATETIME(),
        UpdatedAtUtc          DATETIME2(3)   NOT NULL CONSTRAINT DF_UEL_Updated DEFAULT SYSUTCDATETIME()
    );
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_UserExternalLogins_ProviderSub'
      AND object_id = OBJECT_ID(N'dbo.UserExternalLogins')
)
BEGIN
    CREATE UNIQUE NONCLUSTERED INDEX UX_UserExternalLogins_ProviderSub
        ON dbo.UserExternalLogins (Provider, ProviderSubject)
        WHERE RevokedAtUtc IS NULL;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'UX_UserExternalLogins_UserProvider'
      AND object_id = OBJECT_ID(N'dbo.UserExternalLogins')
)
BEGIN
    CREATE UNIQUE NONCLUSTERED INDEX UX_UserExternalLogins_UserProvider
        ON dbo.UserExternalLogins (UserId, Provider)
        WHERE RevokedAtUtc IS NULL;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE name = N'IX_UserExternalLogins_UserId'
      AND object_id = OBJECT_ID(N'dbo.UserExternalLogins')
)
BEGIN
    CREATE NONCLUSTERED INDEX IX_UserExternalLogins_UserId
        ON dbo.UserExternalLogins (UserId)
        INCLUDE (Provider, ProviderEmail, ProviderEmailVerified, LastUsedAtUtc, RevokedAtUtc);
END
GO

-- Grant least-privilege runtime permissions to boutique_app (soft revoke via RevokedAtUtc; no DELETE)
IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'boutique_app')
BEGIN
    IF IS_ROLEMEMBER(N'db_datareader', N'boutique_app') = 0
    BEGIN
        ALTER ROLE [db_datareader] ADD MEMBER [boutique_app];
    END
    GRANT SELECT, INSERT, UPDATE ON dbo.UserExternalLogins TO [boutique_app];
    DENY DELETE ON dbo.UserExternalLogins TO [boutique_app];
END
GO
