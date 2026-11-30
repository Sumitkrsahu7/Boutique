-- ============================================================================
-- 004_unicode_bilingual_columns.sql
-- Ensure all unit and city/color display fields store Unicode NVARCHAR
-- for natural Devanagari Hindi & English bilingual round-tripping.
-- ============================================================================

SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET NOCOUNT ON;
GO

-- 1. Convert free-text unit columns from VARCHAR(20) to NVARCHAR(20)
IF EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'QuotationItems' AND COLUMN_NAME = 'Unit' AND DATA_TYPE = 'varchar'
)
BEGIN
    ALTER TABLE dbo.QuotationItems ALTER COLUMN Unit NVARCHAR(20) NOT NULL;
END
GO

IF EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'OrderItems' AND COLUMN_NAME = 'Unit' AND DATA_TYPE = 'varchar'
)
BEGIN
    ALTER TABLE dbo.OrderItems ALTER COLUMN Unit NVARCHAR(20) NOT NULL;
END
GO

-- 2. Add bilingual Hindi city column on BusinessSettings
IF COL_LENGTH(N'dbo.BusinessSettings', N'CityHi') IS NULL
BEGIN
    ALTER TABLE dbo.BusinessSettings
        ADD CityHi NVARCHAR(100) NULL
            CONSTRAINT DF_BS_CityHi DEFAULT N'नई दिल्ली, भारत';
END
GO

UPDATE dbo.BusinessSettings
SET CityHi = N'नई दिल्ली, भारत'
WHERE CityHi IS NULL OR CityHi LIKE N'%à¤%' OR CityHi LIKE N'%à¥%';
GO

-- 3. Add Hindi color label on InventoryVariants for Admin bilingual views
IF COL_LENGTH(N'dbo.InventoryVariants', N'ColorNameHi') IS NULL
BEGIN
    ALTER TABLE dbo.InventoryVariants ADD ColorNameHi NVARCHAR(80) NULL;
END
GO

UPDATE iv
SET iv.ColorNameHi = pv.ColorNameHi
FROM dbo.InventoryVariants iv
INNER JOIN dbo.ProductVariants pv ON pv.ProductVariantId = iv.ProductVariantId
WHERE iv.ColorNameHi IS NULL AND pv.ColorNameHi IS NOT NULL;
GO
