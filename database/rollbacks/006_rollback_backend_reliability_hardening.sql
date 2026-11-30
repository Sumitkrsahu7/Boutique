-- ============================================================================
-- 006_rollback_backend_reliability_hardening.sql
-- Safe data-preserving rollback for 006_backend_reliability_hardening.sql
--
-- SAFETY GUARANTEES & MANUAL RECOVERY NOTES:
-- 1. Refuses to drop dbo.PaymentReconciliations or dbo.ScheduledJobRuns if either
--    contains rows (prevents accidental loss of financial/operational audit data).
--    Export/archive or clear those tables manually before re-running if you
--    intentionally want them removed.
-- 2. Does NOT drop the 5 additive columns on dbo.PaymentWebhookEvents
--    (AttemptCount, LastError, GatewayOrderId, GatewayPaymentId, GatewayRefundId
--    plus DF_PWE_Attempts) so existing webhook history & retry metadata remain
--    intact without blocking index/data recovery.
-- 3. Stored procedures sp_ReserveInventoryForOrder, sp_ReleaseInventoryForOrder,
--    and sp_ExpireStaleReservations remain at their 006 definitions (backward
--    compatible with 005 callers since new parameters have defaults). To revert
--    their exact SQL bodies to 005, re-apply 005_security_integrity_remediation.sql
--    stored procedure batches manually after this script.
-- ============================================================================

:on error exit
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

IF OBJECT_ID(N'dbo.PaymentReconciliations', N'U') IS NOT NULL
   AND EXISTS (SELECT 1 FROM dbo.PaymentReconciliations)
BEGIN
    THROW 50010, N'ROLLBACK_ABORTED: dbo.PaymentReconciliations contains rows. Archive and clear rows manually before dropping.', 1;
END
GO

IF OBJECT_ID(N'dbo.ScheduledJobRuns', N'U') IS NOT NULL
   AND EXISTS (SELECT 1 FROM dbo.ScheduledJobRuns)
BEGIN
    THROW 50011, N'ROLLBACK_ABORTED: dbo.ScheduledJobRuns contains rows. Archive and clear rows manually before dropping.', 1;
END
GO

IF OBJECT_ID(N'dbo.sp_ConsumeInventoryForOrder', N'P') IS NOT NULL
    DROP PROCEDURE dbo.sp_ConsumeInventoryForOrder;
GO

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_MaterialReservations_ActiveItem' AND object_id = OBJECT_ID(N'dbo.MaterialReservations'))
    DROP INDEX UX_MaterialReservations_ActiveItem ON dbo.MaterialReservations;
GO

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_PaymentTx_OneOrderPerPayment' AND object_id = OBJECT_ID(N'dbo.PaymentTransactions'))
    DROP INDEX UX_PaymentTx_OneOrderPerPayment ON dbo.PaymentTransactions;
GO

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Refunds_GatewayRefundId' AND object_id = OBJECT_ID(N'dbo.Refunds'))
    DROP INDEX UX_Refunds_GatewayRefundId ON dbo.Refunds;
GO

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Refunds_StatusCreated' AND object_id = OBJECT_ID(N'dbo.Refunds'))
    DROP INDEX IX_Refunds_StatusCreated ON dbo.Refunds;
GO

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Refunds_PaymentStatus' AND object_id = OBJECT_ID(N'dbo.Refunds'))
    DROP INDEX IX_Refunds_PaymentStatus ON dbo.Refunds;
GO

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_Payments_OrderStatusCreated' AND object_id = OBJECT_ID(N'dbo.Payments'))
    DROP INDEX IX_Payments_OrderStatusCreated ON dbo.Payments;
GO

IF OBJECT_ID(N'dbo.ScheduledJobRuns', N'U') IS NOT NULL
    DROP TABLE dbo.ScheduledJobRuns;
GO

IF OBJECT_ID(N'dbo.PaymentReconciliations', N'U') IS NOT NULL
    DROP TABLE dbo.PaymentReconciliations;
GO

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_PaymentWebhookEvents_Status' AND object_id = OBJECT_ID(N'dbo.PaymentWebhookEvents'))
    DROP INDEX IX_PaymentWebhookEvents_Status ON dbo.PaymentWebhookEvents;
GO

IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NOT NULL
    DELETE FROM dbo.SchemaMigrations WHERE MigrationId = N'006_backend_reliability_hardening.sql';
GO
