-- ============================================================================
-- ssms_admin_inspection.sql
-- Read-only administrative diagnostic queries for SSMS operators.
-- Run against database [BoutiqueStudioDB].
-- ============================================================================

USE [BoutiqueStudioDB];
GO

-- 1. Live Admin Dashboard KPIs & Low Stock Alerts
SELECT * FROM dbo.vw_AdminDashboardSummary;
SELECT TOP 50 * FROM dbo.vw_LowStockInventory ORDER BY AvailableQuantity ASC;
SELECT TOP 50 * FROM dbo.vw_OrderFinancialSummary ORDER BY OrderId DESC;
GO

-- 2. Applied Schema Migrations & Checksums
SELECT MigrationId, Checksum, AppliedAtUtc
FROM dbo.SchemaMigrations
ORDER BY AppliedAtUtc DESC;
GO

-- 3. RBAC Roles & Assigned Permission Matrix
SELECT r.Code AS RoleCode, r.NameEn AS RoleName, p.Code AS PermissionCode
FROM dbo.Roles r
INNER JOIN dbo.RolePermissions rp ON rp.RoleId = r.RoleId
INNER JOIN dbo.Permissions p ON p.PermissionId = rp.PermissionId
ORDER BY r.Code, p.Code;
GO

-- 4. Active Inventory Reservations vs Non-Negative Invariant Verification
SELECT
    iv.InventoryVariantId,
    iv.VariantCode,
    ii.Sku,
    ii.ItemType,
    iv.OnHandQuantity,
    iv.ReservedQuantity,
    iv.AvailableQuantity
FROM dbo.InventoryVariants iv
INNER JOIN dbo.InventoryItems ii ON ii.InventoryItemId = iv.InventoryItemId
WHERE iv.ReservedQuantity > 0 OR iv.AvailableQuantity <= 3
ORDER BY iv.AvailableQuantity ASC;
GO

-- 5. SQL Server Query Store: Top Resource-Consuming Queries (Last 24h)
SELECT TOP 20
    qt.query_sql_text,
    SUM(rs.count_executions) AS total_executions,
    CAST(AVG(rs.avg_duration) / 1000.0 AS DECIMAL(12, 2)) AS avg_duration_ms,
    CAST(AVG(rs.avg_logical_io_reads) AS DECIMAL(12, 2)) AS avg_logical_reads
FROM sys.query_store_runtime_stats rs
INNER JOIN sys.query_store_plan p ON p.plan_id = rs.plan_id
INNER JOIN sys.query_store_query q ON q.query_id = p.query_id
INNER JOIN sys.query_store_query_text qt ON qt.query_text_id = q.query_text_id
WHERE rs.last_execution_time >= DATEADD(DAY, -1, SYSUTCDATETIME())
GROUP BY qt.query_sql_text
ORDER BY avg_duration_ms DESC;
GO
