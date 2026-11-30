# SQL Server Developer Edition & SSMS Administration Guide

> **Critical Architectural Rule:** Microsoft SQL Server is the database engine; **SSMS (SQL Server Management Studio)** is the administrative workbench. Never connect the frontend browser to SQL Server and never use SSMS as an application runtime layer.

---

## 1. Installing & Verifying SQL Server Developer Edition (Windows)

1. Download **SQL Server 2022 or 2025 Developer Edition** (free full-featured license for development/testing only) from Microsoft SQL Server Downloads.
2. Run setup -> **Custom** or **Basic** -> select **Developer Edition** -> enable **Database Engine Services** and **Mixed Mode Authentication (SQL Server and Windows Authentication)**.
3. Configure TCP/IP in **SQL Server Configuration Manager**:
   - Navigate to `SQL Server Network Configuration` -> `Protocols for MSSQLSERVER` -> ensure **TCP/IP** is `Enabled`.
   - Under `TCP/IP Properties` -> `IP Addresses` -> `IPAll` -> set **TCP Port** = `1433` (for default instance `MSSQLSERVER`).
   - Restart the **SQL Server (MSSQLSERVER)** Windows service (`services.msc` or elevated PowerShell `Restart-Service MSSQLSERVER`).

## 2. Installing SQL Server Management Studio (SSMS)

1. Install **SSMS** (v20 / v21 / v22) via Microsoft Learn (`vs_SSMS.exe`).
2. Launch SSMS -> **Connect to Server**:
   - Server Type: `Database Engine`
   - Server Name: `localhost` (or `tcp:localhost,1433`; if using a named instance, `localhost\INSTANCE_NAME`)
   - Authentication: `Windows Authentication` (for admin setup/backups)
   - Encryption: `Optional` or `Mandatory` with `Trust server certificate` checked for local self-signed dev certs.

## 3. Identifying Local SQL Server Service & Instance

Run in PowerShell:
```powershell
Get-Service *SQL* | Select-Object Name, DisplayName, Status
sqlcmd -S tcp:localhost,1433 -E -C -W -Q "SELECT SERVERPROPERTY('ProductVersion') AS Ver, SERVERPROPERTY('Edition') AS Edition, SERVERPROPERTY('IsIntegratedSecurityOnly') AS WinAuthOnly;"
```
- `WinAuthOnly = 0` confirms Mixed Mode Authentication is active.
- Ensure `SQL Server (MSSQLSERVER)` status is `Running`.

## 4. Creating the Database & Least-Privilege Login (`boutique_app`)

Never configure the Node.js application to connect as `sa`.

1. Run [`database/setup/00_create_database.sql`](../../database/setup/00_create_database.sql) in SSMS (or via `sqlcmd`):
   ```powershell
   sqlcmd -S tcp:localhost,1433 -E -C -i database\setup\00_create_database.sql
   ```
   This creates `BoutiqueStudioDB`, enables `READ_COMMITTED_SNAPSHOT`, and turns on **Query Store**.
2. Create the least-privilege login `boutique_app` using [`database/setup/01_create_app_login.sql`](../../database/setup/01_create_app_login.sql):
   ```powershell
   sqlcmd -S tcp:localhost,1433 -E -C -v APP_DB_PASSWORD="YourStrongDevPassword123!" -i database\setup\01_create_app_login.sql
   ```
   This grants `db_datareader`, `db_datawriter`, and `EXECUTE` on `dbo` (never `db_owner` or `sysadmin`).

## 5. Configuring & Connecting the Backend

Copy `.env.example` to `.env.local` and set:
```dotenv
DB_SERVER=localhost
DB_PORT=1433
DB_NAME=BoutiqueStudioDB
DB_USER=boutique_app
DB_PASSWORD=YourStrongDevPassword123!
DB_ENCRYPT=true
DB_TRUST_SERVER_CERT=true
```
Verify backend connectivity and execute migrations:
```powershell
npm run db:migrate
npm run db:seed
```

## 6. Inspecting Tables, Queries & Execution Plans in SSMS

1. In SSMS **Object Explorer**, expand `Databases` -> `BoutiqueStudioDB` -> `Tables`, `Views`, `Programmability -> Stored Procedures`.
2. Inspect live reporting views and RBAC mappings (also packaged in [`database/queries/ssms_admin_inspection.sql`](../../database/queries/ssms_admin_inspection.sql)):
   ```sql
   SELECT * FROM dbo.vw_AdminDashboardSummary;
   SELECT * FROM dbo.vw_LowStockInventory;
   SELECT * FROM dbo.vw_OrderFinancialSummary;
   SELECT * FROM dbo.SchemaMigrations ORDER BY AppliedAtUtc DESC;
   ```
3. **Query Store & Performance Tuning:** Expand `BoutiqueStudioDB` -> `Query Store` -> `Top Resource Consuming Queries` and `Regressed Queries` to review execution plans and verify index usage.

## 7. Backups & Restoration Verification

Create a checksum-verified compressed backup:
```powershell
sqlcmd -S tcp:localhost,1433 -E -C -v BACKUP_PATH="C:\SQLBackups\BoutiqueStudioDB_20261111.bak" -i database\backup_restore\backup_database.sql
```
Restore and automatically re-link the `boutique_app` database user:
```powershell
sqlcmd -S tcp:localhost,1433 -E -C -v BACKUP_PATH="C:\SQLBackups\BoutiqueStudioDB_20261111.bak" -i database\backup_restore\restore_database.sql
```
Protect `.bak` files outside the web repository with restricted NTFS permissions (or encrypted cloud storage in production) because backups contain customer PII and measurements.

## 8. Production Migration Strategy (Azure SQL Database / Hosted SQL Server)

SQL Server Developer Edition is strictly prohibited in production. For production:
1. Provision **Azure SQL Database** (or properly licensed SQL Server Standard/Enterprise inside a private VNet with Private Endpoint / firewall allowlisting).
2. Set `DB_ENCRYPT=true` and `DB_TRUST_SERVER_CERT=false` in production environment variables (strict TLS certificate verification).
3. Create a dedicated contained database user (`CREATE USER [boutique_app] WITH PASSWORD = '...'`) with `db_datareader`, `db_datawriter`, `EXECUTE`.
4. Run `npm run db:migrate` from a privileged CI/CD migration job (using a migration admin login), while the web runtime uses only `boutique_app`.
5. Configure automated Azure SQL geo-redundant backups + Point-In-Time Restore (PITR) and test restoration drills quarterly.
