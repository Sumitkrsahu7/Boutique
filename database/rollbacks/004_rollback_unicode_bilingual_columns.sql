-- ============================================================================
-- 004_rollback_unicode_bilingual_columns.sql
-- Manual rollback for 004_unicode_bilingual_columns.sql (do not run automatically).
-- WARNING: Reverting NVARCHAR Unit columns to VARCHAR will raise string-truncation errors if Hindi Unicode data exists.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

IF COL_LENGTH(N'dbo.InventoryVariants', N'ColorNameHi') IS NOT NULL
BEGIN
    ALTER TABLE dbo.InventoryVariants DROP COLUMN ColorNameHi;
END
GO

IF COL_LENGTH(N'dbo.BusinessSettings', N'CityHi') IS NOT NULL
BEGIN
    IF OBJECT_ID(N'DF_BS_CityHi', N'D') IS NOT NULL
        ALTER TABLE dbo.BusinessSettings DROP CONSTRAINT DF_BS_CityHi;
    ALTER TABLE dbo.BusinessSettings DROP COLUMN CityHi;
END
GO

IF EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'OrderItems' AND COLUMN_NAME = 'Unit' AND DATA_TYPE = 'nvarchar'
)
BEGIN
    ALTER TABLE dbo.OrderItems ALTER COLUMN Unit VARCHAR(20) NOT NULL;
END
GO

IF EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'QuotationItems' AND COLUMN_NAME = 'Unit' AND DATA_TYPE = 'nvarchar'
)
BEGIN
    ALTER TABLE dbo.QuotationItems ALTER COLUMN Unit VARCHAR(20) NOT NULL;
END
GO

IF OBJECT_ID(N'dbo.SchemaMigrations', N'U') IS NOT NULL
BEGIN
    DELETE FROM dbo.SchemaMigrations WHERE MigrationId = N'004_unicode_bilingual_columns.sql';
END
GO
