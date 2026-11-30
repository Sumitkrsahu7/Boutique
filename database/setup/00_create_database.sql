-- ============================================================================
-- 00_create_database.sql
-- Creates the primary Microsoft SQL Server database for local development.
-- Run as a SQL Server administrator (e.g. Windows Auth / sysadmin in SSMS).
-- Compatible with SQL Server 2022 Developer Edition; Azure SQL uses portal/ARM
-- provisioning and applies migrations 001+ directly inside the target DB.
-- ============================================================================

SET NOCOUNT ON;

IF DB_ID(N'BoutiqueStudioDB') IS NULL
BEGIN
    CREATE DATABASE [BoutiqueStudioDB];
    PRINT N'Created database [BoutiqueStudioDB].';
END
ELSE
BEGIN
    PRINT N'Database [BoutiqueStudioDB] already exists.';
END
GO

ALTER DATABASE [BoutiqueStudioDB] SET RECOVERY FULL;
ALTER DATABASE [BoutiqueStudioDB] SET READ_COMMITTED_SNAPSHOT ON WITH NO_WAIT;
ALTER DATABASE [BoutiqueStudioDB] SET ALLOW_SNAPSHOT_ISOLATION ON;
GO

-- Enable SQL Server Query Store for execution plan & slow-query diagnostics
ALTER DATABASE [BoutiqueStudioDB] SET QUERY_STORE = ON (
    OPERATION_MODE = READ_WRITE,
    CLEANUP_POLICY = (STALE_QUERY_THRESHOLD_DAYS = 30),
    DATA_FLUSH_INTERVAL_SECONDS = 900,
    INTERVAL_LENGTH_MINUTES = 60,
    MAX_STORAGE_SIZE_MB = 256,
    QUERY_CAPTURE_MODE = AUTO
);
GO
