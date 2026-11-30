-- ============================================================================
-- Rollback for 003_shared_rate_limits_and_indexes.sql
-- Execute manually via SSMS / sqlcmd under DBA credentials if rolling back v003.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

DROP PROCEDURE IF EXISTS dbo.usp_ConsumeRateLimit;
GO
DROP TABLE IF EXISTS dbo.RateLimitBuckets;
GO

DROP INDEX IF EXISTS IX_OrderItems_OrderId ON dbo.OrderItems;
DROP INDEX IF EXISTS IX_Payments_OrderId ON dbo.Payments;
DROP INDEX IF EXISTS IX_PaymentTransactions_PaymentId ON dbo.PaymentTransactions;
DROP INDEX IF EXISTS IX_OrderStatusHistory_OrderId ON dbo.OrderStatusHistory;
DROP INDEX IF EXISTS IX_DesignAttachments_DesignRequestId ON dbo.DesignAttachments;
DROP INDEX IF EXISTS IX_DesignComments_DesignRequestId ON dbo.DesignComments;
DROP INDEX IF EXISTS IX_ProductImages_ProductId ON dbo.ProductImages;
DROP INDEX IF EXISTS IX_InventoryVariants_InventoryItemId ON dbo.InventoryVariants;
DROP INDEX IF EXISTS IX_StockMovements_InventoryVariantId ON dbo.StockMovements;
GO

IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NOT NULL
BEGIN
    DELETE FROM dbo.SchemaMigrations WHERE MigrationId = N'003_shared_rate_limits_and_indexes.sql';
END
GO
