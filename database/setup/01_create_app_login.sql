-- ============================================================================
-- 01_create_app_login.sql
-- Creates a dedicated least-privilege SQL Server login & database user for
-- the Node.js backend (`boutique_app`). NEVER use `sa` for application access.
--
-- Usage via sqlcmd (SQLCMD mode enabled in SSMS or CLI `-v` flag):
--   sqlcmd -S tcp:localhost,1433 -E -C -v APP_DB_PASSWORD="StrongPasswordHere!" -i database\setup\01_create_app_login.sql
-- ============================================================================

:on error exit
SET NOCOUNT ON;

USE [master];
GO

IF N'$(APP_DB_PASSWORD)' = N'' OR N'$(APP_DB_PASSWORD)' = N'CHANGE_ME_STRONG_SQL_PASSWORD'
BEGIN
    RAISERROR(N'Provide a strong non-default APP_DB_PASSWORD via sqlcmd variable.', 16, 1);
    RETURN;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'boutique_app')
BEGIN
    DECLARE @sql NVARCHAR(MAX) = N'CREATE LOGIN [boutique_app] WITH PASSWORD = ' + QUOTENAME(N'$(APP_DB_PASSWORD)', '''') + N', CHECK_POLICY = ON, CHECK_EXPIRATION = OFF, DEFAULT_DATABASE = [BoutiqueStudioDB];';
    EXEC sp_executesql @sql;
    PRINT N'Created server login [boutique_app].';
END
ELSE
BEGIN
    DECLARE @alterSql NVARCHAR(MAX) = N'ALTER LOGIN [boutique_app] WITH PASSWORD = ' + QUOTENAME(N'$(APP_DB_PASSWORD)', '''') + N';';
    EXEC sp_executesql @alterSql;
    PRINT N'Updated password for existing server login [boutique_app].';
END
GO

USE [BoutiqueStudioDB];
GO

IF NOT EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'boutique_app')
BEGIN
    CREATE USER [boutique_app] FOR LOGIN [boutique_app] WITH DEFAULT_SCHEMA = [dbo];
    PRINT N'Created database user [boutique_app] in [BoutiqueStudioDB].';
END
GO

-- Grant strictly least-privilege runtime permissions (no db_owner, no db_ddladmin, no global db_datawriter)
IF IS_ROLEMEMBER(N'db_datawriter', N'boutique_app') = 1
BEGIN
    ALTER ROLE [db_datawriter] DROP MEMBER [boutique_app];
END
ALTER ROLE [db_datareader] ADD MEMBER [boutique_app];
GRANT EXECUTE ON SCHEMA::[dbo] TO [boutique_app];

-- If schema tables already exist (re-running login setup after migrations), apply explicit table DML grants
IF OBJECT_ID(N'dbo.AuditLogs', N'U') IS NOT NULL
BEGIN
    -- Append-only audit & financial/operational history tables: INSERT + SELECT only
    GRANT INSERT ON dbo.AuditLogs TO [boutique_app];
    GRANT INSERT ON dbo.OrderStatusHistory TO [boutique_app];
    GRANT INSERT ON dbo.StockMovements TO [boutique_app];
    GRANT INSERT ON dbo.InventoryAdjustments TO [boutique_app];
    GRANT INSERT ON dbo.DesignRequestHistory TO [boutique_app];
    GRANT INSERT ON dbo.MeasurementHistory TO [boutique_app];
    GRANT INSERT ON dbo.QuotationApprovals TO [boutique_app];
    GRANT INSERT ON dbo.CouponUsage TO [boutique_app];

    DENY UPDATE, DELETE ON dbo.AuditLogs TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.OrderStatusHistory TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.StockMovements TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.InventoryAdjustments TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.DesignRequestHistory TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.MeasurementHistory TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.QuotationApprovals TO [boutique_app];
    DENY UPDATE, DELETE ON dbo.CouponUsage TO [boutique_app];
    DENY INSERT, UPDATE, DELETE ON dbo.SchemaMigrations TO [boutique_app];
    DENY INSERT, UPDATE, DELETE ON dbo.Roles TO [boutique_app];
    DENY INSERT, UPDATE, DELETE ON dbo.Permissions TO [boutique_app];
    DENY INSERT, UPDATE, DELETE ON dbo.RolePermissions TO [boutique_app];

    -- Operational tables (INSERT + UPDATE, no DELETE on core financial/identity records)
    GRANT INSERT, UPDATE ON dbo.Users TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.CustomerProfiles TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.StaffProfiles TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Sessions TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.AuthChallenges TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.MeasurementProfiles TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.MeasurementConfirmations TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Products TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.ProductVariants TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.ProductImages TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.ServicePricing TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.InventoryItems TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.InventoryVariants TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.MaterialReservations TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.DesignRequests TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.DesignAttachments TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.DesignComments TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Quotations TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.QuotationItems TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.AvailabilitySlots TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Appointments TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Coupons TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Orders TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.OrderItems TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.ProductionAssignments TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.PickupRecords TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Payments TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.PaymentTransactions TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.PaymentWebhookEvents TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Refunds TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Carts TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Wishlists TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Notifications TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.NotificationPreferences TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.ContentPages TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.Reviews TO [boutique_app];
    GRANT INSERT, UPDATE ON dbo.BusinessSettings TO [boutique_app];

    -- Tables legitimately requiring DELETE by runtime code
    GRANT INSERT, UPDATE, DELETE ON dbo.CartItems TO [boutique_app];
    GRANT INSERT, UPDATE, DELETE ON dbo.WishlistItems TO [boutique_app];
    GRANT INSERT, UPDATE, DELETE ON dbo.UserRoles TO [boutique_app];
    GRANT INSERT, UPDATE, DELETE ON dbo.MeasurementEntries TO [boutique_app];
    IF OBJECT_ID(N'dbo.RateLimitBuckets', N'U') IS NOT NULL
        GRANT INSERT, UPDATE, DELETE ON dbo.RateLimitBuckets TO [boutique_app];

    DENY DELETE ON dbo.Orders TO [boutique_app];
    DENY DELETE ON dbo.OrderItems TO [boutique_app];
    DENY DELETE ON dbo.Payments TO [boutique_app];
    DENY DELETE ON dbo.PaymentTransactions TO [boutique_app];
    DENY DELETE ON dbo.PaymentWebhookEvents TO [boutique_app];
    DENY DELETE ON dbo.Refunds TO [boutique_app];
    DENY DELETE ON dbo.Users TO [boutique_app];
    DENY DELETE ON dbo.CustomerProfiles TO [boutique_app];
    DENY DELETE ON dbo.StaffProfiles TO [boutique_app];
    IF OBJECT_ID(N'dbo.PaymentReconciliations', N'U') IS NOT NULL
    BEGIN
        GRANT SELECT, INSERT, UPDATE ON dbo.PaymentReconciliations TO [boutique_app];
        DENY DELETE ON dbo.PaymentReconciliations TO [boutique_app];
    END
    IF OBJECT_ID(N'dbo.ScheduledJobRuns', N'U') IS NOT NULL
    BEGIN
        GRANT SELECT, INSERT, UPDATE ON dbo.ScheduledJobRuns TO [boutique_app];
        DENY DELETE ON dbo.ScheduledJobRuns TO [boutique_app];
    END
END
GO

PRINT N'Least-privilege grants applied to [boutique_app].';
GO
