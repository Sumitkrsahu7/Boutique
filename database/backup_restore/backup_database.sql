-- ============================================================================
-- backup_database.sql
-- Verified full database backup with CHECKSUM & RESTORE VERIFYONLY.
-- Usage in SSMS (SQLCMD Mode) or CLI:
--   sqlcmd -S tcp:localhost,1433 -E -C -v BACKUP_PATH="D:\SQLBackups\BoutiqueStudioDB_full.bak" -i database\backup_restore\backup_database.sql
-- ============================================================================

:on error exit
SET NOCOUNT ON;

DECLARE @BackupFile NVARCHAR(500) = N'$(BACKUP_PATH)';
IF @BackupFile = N'' OR @BackupFile LIKE N'%$(BACKUP_PATH)%'
BEGIN
    SET @BackupFile = N'C:\Program Files\Microsoft SQL Server\MSSQL16.MSSQLSERVER\MSSQL\Backup\BoutiqueStudioDB_Manual.bak';
END

BACKUP DATABASE [BoutiqueStudioDB]
TO DISK = @BackupFile
WITH
    FORMAT,
    INIT,
    COMPRESSION,
    CHECKSUM,
    STATS = 10,
    NAME = N'BoutiqueStudioDB Full Verified Backup';

RESTORE VERIFYONLY
FROM DISK = @BackupFile
WITH CHECKSUM;

PRINT N'Backup created and verified successfully at: ' + @BackupFile;
GO
