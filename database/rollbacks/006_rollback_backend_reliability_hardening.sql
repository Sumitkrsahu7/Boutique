-- ============================================================================
-- 006_rollback_backend_reliability_hardening.sql
-- Safe additive rollback for 006_backend_reliability_hardening.sql
-- Note: Preserves PaymentReconciliations / ScheduledJobRuns data if non-empty unless manually cleared.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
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
