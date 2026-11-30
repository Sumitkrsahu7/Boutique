-- ============================================================================
-- 005_rollback_security_integrity_remediation.sql
-- Reverts 005_security_integrity_remediation.sql where safe.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

IF OBJECT_ID(N'dbo.sp_ExpireStaleReservations', N'P') IS NOT NULL
    DROP PROCEDURE dbo.sp_ExpireStaleReservations;
GO

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_MaterialReservations_Expiry' AND object_id = OBJECT_ID(N'dbo.MaterialReservations'))
    DROP INDEX IX_MaterialReservations_Expiry ON dbo.MaterialReservations;
GO

IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'UX_Payments_OrderIdempotency' AND object_id = OBJECT_ID(N'dbo.Payments'))
    DROP INDEX UX_Payments_OrderIdempotency ON dbo.Payments;
GO

IF OBJECT_ID(N'dbo.CK_Quo_Bounds', N'C') IS NOT NULL
    ALTER TABLE dbo.Quotations DROP CONSTRAINT CK_Quo_Bounds;
GO
IF OBJECT_ID(N'dbo.CK_OI_NonNeg', N'C') IS NOT NULL
    ALTER TABLE dbo.OrderItems DROP CONSTRAINT CK_OI_NonNeg;
GO
IF OBJECT_ID(N'dbo.CK_Coupons_PercentMax', N'C') IS NOT NULL
    ALTER TABLE dbo.Coupons DROP CONSTRAINT CK_Coupons_PercentMax;
GO
IF OBJECT_ID(N'dbo.CK_Pay_PaidMax', N'C') IS NOT NULL
    ALTER TABLE dbo.Payments DROP CONSTRAINT CK_Pay_PaidMax;
GO
IF OBJECT_ID(N'dbo.CK_Ord_PaidMax', N'C') IS NOT NULL
    ALTER TABLE dbo.Orders DROP CONSTRAINT CK_Ord_PaidMax;
GO
IF OBJECT_ID(N'dbo.UQ_MeasurementConfirmations_ProfileVersion', N'UQ') IS NOT NULL
    ALTER TABLE dbo.MeasurementConfirmations DROP CONSTRAINT UQ_MeasurementConfirmations_ProfileVersion;
GO

IF COL_LENGTH(N'dbo.StaffProfiles', N'LastUsedTotpStep') IS NOT NULL
    ALTER TABLE dbo.StaffProfiles DROP COLUMN LastUsedTotpStep;
GO
IF COL_LENGTH(N'dbo.StaffProfiles', N'PendingMfaSecretEncrypted') IS NOT NULL
    ALTER TABLE dbo.StaffProfiles DROP COLUMN PendingMfaSecretEncrypted;
GO

IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NOT NULL
    DELETE FROM dbo.SchemaMigrations WHERE MigrationId = '005_security_integrity_remediation.sql';
GO
