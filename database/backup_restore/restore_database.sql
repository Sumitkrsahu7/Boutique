-- ============================================================================
-- restore_database.sql
-- Safe database restoration template for disaster recovery or dev refresh.
-- WARNING: Replaces target database. Disconnect active app pools first.
--
-- Usage:
--   sqlcmd -S tcp:localhost,1433 -E -C -v BACKUP_PATH="D:\SQLBackups\BoutiqueStudioDB_full.bak" -i database\backup_restore\restore_database.sql
-- ============================================================================

:on error exit
SET NOCOUNT ON;

USE [master];
GO

DECLARE @BackupFile NVARCHAR(500) = N'$(BACKUP_PATH)';

RESTORE VERIFYONLY FROM DISK = @BackupFile WITH CHECKSUM;

IF DB_ID(N'BoutiqueStudioDB') IS NOT NULL
BEGIN
    ALTER DATABASE [BoutiqueStudioDB] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
END

RESTORE DATABASE [BoutiqueStudioDB]
FROM DISK = @BackupFile
WITH
    REPLACE,
    RECOVERY,
    CHECKSUM,
    STATS = 10;

ALTER DATABASE [BoutiqueStudioDB] SET MULTI_USER;
GO

-- Re-verify orphaned database user mapping if restoring onto a new SQL Server instance
USE [BoutiqueStudioDB];
GO
IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'boutique_app')
   AND EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'boutique_app')
BEGIN
    ALTER USER [boutique_app] WITH LOGIN = [boutique_app];
END
GO
