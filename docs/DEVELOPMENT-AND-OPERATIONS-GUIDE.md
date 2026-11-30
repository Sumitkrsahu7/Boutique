# Development, Operations & Hosting-Independent Deployment Guide

> **Scope:** Complete practical manual for running the application locally on Windows with Microsoft SQL Server Developer Edition & SSMS, maintaining migrations and backups, executing automated checks, preparing hosting-independent releases (`Deploy-Production.ps1`), and troubleshooting common failures.
>
> **Companion Quickstart:** See also [`docs/DEVELOPMENT-AND-DEPLOYMENT.md`](./DEVELOPMENT-AND-DEPLOYMENT.md) and [`docs/database/07-ssms-and-database-guide.md`](./database/07-ssms-and-database-guide.md).

---

## Table of Contents

1. [Local Windows Prerequisites & Initial SQL Setup](#1-local-windows-prerequisites--initial-sql-setup)
2. [PowerShell Automation Scripts Reference](#2-powershell-automation-scripts-reference)
3. [Package Scripts (`npm run ...`) Reference](#3-package-scripts-npm-run--reference)
4. [Database Migrations, Seeds & Maintenance Workflows](#4-database-migrations-seeds--maintenance-workflows)
5. [Hosting-Independent Production Deployment Pipeline](#5-hosting-independent-production-deployment-pipeline)
6. [Adding a Hosting Provider Adapter Later](#6-adding-a-hosting-provider-adapter-later)
7. [Operations Troubleshooting Playbook](#7-operations-troubleshooting-playbook)

---

## 1. Local Windows Prerequisites & Initial SQL Setup

### Required Software

- **OS:** Windows (`10`/`11`/`Server`) with **Windows PowerShell `5.1+`** or **PowerShell `7+`**.
- **Runtime:** **Node.js `22.x` LTS** (minimum `>= 20.x`) and **`npm`**.
- **Database Engine:** **Microsoft SQL Server Developer Edition** (local service `MSSQLSERVER` or configured instance) with **TCP/IP enabled on port `1433`** in SQL Server Configuration Manager.
- **Management Tool:** **SQL Server Management Studio (SSMS)** or `sqlcmd` CLI.

### First-Time Database Provisioning Steps

1. Copy environment template and populate non-placeholder database + cryptographic values (see [`ENVIRONMENT-AND-CREDENTIALS-REFERENCE.md`](./ENVIRONMENT-AND-CREDENTIALS-REFERENCE.md)):
   ```powershell
   Copy-Item .env.example .env.local
   ```
2. Install Node dependencies:
   ```powershell
   npm ci
   ```
3. In SSMS (using Windows Authentication / `sysadmin`), execute [`database/setup/00_create_database.sql`](../database/setup/00_create_database.sql). This creates `[BoutiqueStudioDB]` with `RECOVERY FULL`, `READ_COMMITTED_SNAPSHOT ON`, `ALLOW_SNAPSHOT_ISOLATION ON`, and `QUERY_STORE = ON`.
4. Create the least-privilege application SQL login `[boutique_app]` (`db_datareader`, `db_datawriter`, `EXECUTE`, `VIEW DEFINITION` on `dbo` — **never `sa`**) via `sqlcmd` or SSMS SQLCMD Mode:
   ```powershell
   sqlcmd -S tcp:localhost,1433 -E -C -v APP_DB_PASSWORD="<SAME_PASSWORD_AS_ENV_LOCAL>" -i database\setup\01_create_app_login.sql
   ```
5. Run database migrations (temporarily set `MIGRATION_DB_USER` / `MIGRATION_DB_PASSWORD` to a DDL-capable login since `boutique_app` intentionally lacks DDL permissions!):
   ```powershell
   npm run db:migrate
   ```
6. Load core RBAC roles (`5`), permissions (`31`), service categories, FAQs, legal pages, and business settings:
   ```powershell
   npm run db:seed
   ```
   *(Optional sample catalog products/inventory live in `database/seeds/002_seed_sample_catalog.sql`, which `npm run db:seed` runs alongside `001_seed_core_data.sql`.)*
7. Create the initial owner Super Admin (`EMP-OWNER-001`) using temporary bootstrap variables (see [`ADMIN-PANEL-AND-SUPER-ADMIN-GUIDE.md`](./ADMIN-PANEL-AND-SUPER-ADMIN-GUIDE.md#procedure-1-initial-first-super-admin-bootstrap-clean-setup)):
   ```powershell
   npm run db:seed-admin
   ```

---

## 2. PowerShell Automation Scripts Reference

| Script | Purpose & Safety Behavior | Key Parameters / Examples |
|---|---|---|
| [`Start-Local.ps1`](../Start-Local.ps1) | Pre-flight env + SQL check + safe port check (never kills unrelated PIDs; reuses healthy instance if already running) + starts Next.js dev server directly via `node.exe` + waits for `/api/health` + opens browser + streams logs (`storage/logs/`). | `.\Start-Local.ps1` · `.\Start-Local.ps1 -Port 3001 -NoBrowser` · `.\Start-Local.ps1 -Locale hi` · `.\Start-Local.ps1 -SkipDatabaseCheck` |
| [`Deploy-Production.ps1`](../Deploy-Production.ps1) | 9-step hosting-independent production preparation & verification pipeline. Stops before publish in `PreparationOnly` & `DryRun` modes; generates reports in `storage/deployment/`. | `.\Deploy-Production.ps1 -DryRun` · `.\Deploy-Production.ps1 -StrictProductionEnv` · Live deploy requires `-Mode Execute -TargetProvider <Name> -StrictProductionEnv -StrictGit -ConfirmBackupReady -ConfirmPublish` + typing `DEPLOY`. |
| [`scripts/check-environment.ps1`](../scripts/check-environment.ps1) | Checks PowerShell `>=5`, Node `>=20`, `npm`, `git`, `node_modules`, masked env keys, production hardening rules, and optional `-FailIfPortBusy`. Never prints secrets. | `.\scripts\check-environment.ps1 -Mode development` · `.\scripts\check-environment.ps1 -Mode production -StrictProduction` |
| [`scripts/check-database.ps1`](../scripts/check-database.ps1) | **Read-only** check of `MSSQL*` Windows service, localhost TCP `1433`, SQL query via `mssql`, `dbo.SchemaMigrations` SHA-256 checksums vs disk `.sql` files, recovery model, and presence of backup/rollback scripts. | `.\scripts\check-database.ps1` · `.\scripts\check-database.ps1 -FailOnPendingMigrations` |
| [`scripts/run-quality-checks.ps1`](../scripts/run-quality-checks.ps1) | Sequentially runs `npm run format:check`, `npm run typecheck`, and `npm run lint`. | `.\scripts\run-quality-checks.ps1` |
| [`scripts/run-tests.ps1`](../scripts/run-tests.ps1) | Runs Vitest unit, security, and SQL Server integration test suites (`37` tests across `6` files). | `.\scripts\run-tests.ps1` · Flags: `-SkipUnit`, `-SkipSecurity`, `-SkipIntegration` |
| [`scripts/verify-deployment.ps1`](../scripts/verify-deployment.ps1) | Verifies `.next` build manifests, catalog `.webp` & i18n JSON assets, ensures `.env*` files are NOT tracked by Git, and optionally probes `-HealthUrl`. | `.\scripts\verify-deployment.ps1 -HealthUrl http://localhost:3000/api/health` |

> **Execution Policy Note:** If unsigned script execution is blocked in your PowerShell session, run:
> `powershell -ExecutionPolicy Bypass -File .\Start-Local.ps1`

---

## 3. Package Scripts (`npm run ...`) Reference

All scripts from [`package.json`](../package.json):

| Command | Underlying Command | What It Does |
|---|---|---|
| `npm run dev` | `next dev --turbopack` | Starts Next.js development server directly (no pre-flight DB/env check). Prefer `.\Start-Local.ps1`. |
| `npm run build` | `next build --webpack` | Builds production Next.js bundle using `--webpack` bundler (matches `Deploy-Production.ps1`). |
| `npm run start` | `next start` | Serves the compiled `.next` production build. Requires `NODE_ENV=production` & valid secrets. |
| `npm run format:check` | `prettier --check "src/**/*.{ts,tsx,css}" "tests/**/*.ts"` | Verifies code formatting compliance across TypeScript, CSS, and tests. |
| `npm run typecheck` | `tsc --noEmit` | Runs full TypeScript strict type-checking. |
| `npm run lint` | `eslint .` | Runs ESLint across the repository (`eslint.config.mjs`). |
| `npm run test` | `vitest run` | Runs all `6` test files (`37` tests total: unit, security, and live SQL integration). |
| `npm run test:unit` | `vitest run tests/unit` | Runs unit tests (`money.test.ts`, `security-workflows.test.ts`, `validation-schemas.test.ts`). |
| `npm run test:security` | `vitest run tests/security` | Runs security control tests (`security-controls.test.ts`). |
| `npm run test:integration` | `vitest run tests/integration` | Runs concurrency & workflow tests against SQL Server (`db-concurrency.test.ts`, `end-to-end-workflows.test.ts`). Requires valid `DB_*` credentials. |
| `npm run db:migrate` | `tsx src/database/scripts/migrate.ts up` | Applies pending `database/migrations/*.sql` files in `GO`-split batches with SHA-256 checksum validation in `dbo.SchemaMigrations`. |
| `npm run db:seed` | `tsx src/database/scripts/migrate.ts seed` | Executes all `database/seeds/*.sql` files (`001_seed_core_data.sql`, `002_seed_sample_catalog.sql`). **Do not run blindly on populated prod without inspecting idempotency.** |
| `npm run db:seed-admin` | `tsx src/database/scripts/seed-admin.ts` | Bootstraps initial `EMP-OWNER-001` Super Admin or resets that email's password. |
| `npm run assets:generate` | `node scripts/assets/generate-editorial-assets.mjs` | Regenerates optimized editorial/catalog `.webp` assets in `public/images/`. |

---

## 4. Database Migrations, Seeds & Maintenance Workflows

### Migration Architecture (`dbo.SchemaMigrations`)

- `src/database/scripts/migrate.ts` splits SQL scripts on `^\s*GO\s*;?\s*$`, runs each file inside a SQL transaction, hashes file contents with SHA-256, and records `MigrationId` + `Checksum` in `dbo.SchemaMigrations`.
- **Never edit an already-applied migration file** (`001`–`004`), or `migrate.ts up` and `check-database.ps1` will fail with a checksum mismatch! Always add `005_<description>.sql` instead.
- **Rollback Script (`004`):** `database/rollbacks/004_rollback_unicode_bilingual_columns.sql` cleanly drops `InventoryVariants.ColorNameHi` and `BusinessSettings.CityHi`, restores `OrderItems.Unit` and `QuotationItems.Unit` to `VARCHAR(20)`, and deletes `'004_unicode_bilingual_columns.sql'` from `dbo.SchemaMigrations` when executed. Prefer forward-fix migrations or full backup restore over manual production rollbacks.

### Routine SQL Server Diagnostics

Use [`database/queries/ssms_admin_inspection.sql`](../database/queries/ssms_admin_inspection.sql) in SSMS to inspect:
1. Live KPIs (`vw_AdminDashboardSummary`), low stock (`vw_LowStockInventory`), order balances (`vw_OrderFinancialSummary`).
2. Applied migration checksums (`dbo.SchemaMigrations`).
3. Role-permission mappings (`Roles` ↔ `RolePermissions` ↔ `Permissions`).
4. Reserved vs. on-hand stock invariants (`InventoryVariants`).
5. SQL Server Query Store top slow queries over the last `24` hours.

---

## 5. Hosting-Independent Production Deployment Pipeline

Always run a verified preparation dry-run before releasing:

```powershell
.\Deploy-Production.ps1 -DryRun
```

### What All `9` Stages Validate

1. **Environment Validation** (`check-environment.ps1 -Mode production`) — masked presence check + warnings/errors on `NODE_ENV`, `localhost` `APP_URL`, `DB_TRUST_SERVER_CERT`, `ALLOW_DEV_OTP_CONSOLE`, `REQUIRE_PRIVILEGED_MFA`. Add `-StrictProductionEnv` to convert warnings into hard failures.
2. **Git Hygiene** — inspects branch, commit SHA, dirty count. Fails in `-StrictGit` or `-Mode Execute` if tree is uncommitted.
3. **Quality Checks** (`run-quality-checks.ps1`) — Prettier, TypeScript, ESLint.
4. **Automated Tests** (`run-tests.ps1`) — Unit, Security, and SQL Server Integration suites (`46` tests: `20` unit, `16` security, `10` integration).
5. **Database & Backup Readiness** (`check-database.ps1`) — confirms zero checksum mismatches, zero pending migrations (unless `-AllowPendingMigrations`), and presence of backup/restore scripts.
6. **Production Build** (`npm run build` / `next build --webpack`).
7. **Deployment Artifact Verification** (`verify-deployment.ps1`) — checks `.next/BUILD_ID`, `routes-manifest.json`, `build-manifest.json`, `required-server-files.json`, `server/app-paths-manifest.json`, `public/images/catalog/*.webp`, translations, Git secret hygiene, and optional `-HealthCheckUrl`.
8. **Manifest & Provider Preparation** — writes `storage/deployment/prep-<timestamp>/deployment-manifest.json` + `storage/deployment/deployment-report-latest.md`.
9. **Confirmation Gate** — stops safely unless `-Mode Execute`, valid `scripts/providers/<TargetProvider>.ps1`, `-ConfirmBackupReady`, `-ConfirmPublish`, and interactive typing of `DEPLOY` are all supplied.

---

## 6. Adding a Hosting Provider Adapter Later

The codebase stays deliberately **hosting-independent**; `scripts/providers/` contains only [`ProviderAdapter.template.ps1`](../scripts/providers/ProviderAdapter.template.ps1). When your hosting provider is chosen:

1. Copy `scripts/providers/ProviderAdapter.template.ps1` to `scripts/providers/<ProviderName>.ps1` (e.g., `VPS.ps1`, `Azure.ps1`, `Vercel.ps1`).
2. Implement `Invoke-ProviderPreparation` and `Invoke-ProviderDeploy`.
3. **Storage Warning Before Cloud/Serverless Hosting:** `src/backend/integrations/storage.ts` currently stores private attachments in `storage/private/` and uploaded catalog images in `public/images/uploads/`. Deploying on ephemeral serverless hosts (like default Vercel functions) will **lose uploaded files** across cold starts until `storage.ts` is extended with S3/Cloudinary/Azure Blob SDKs, or until hosted on a VM/container with persistent mounted volumes (`storage/private/` and `public/images/uploads/`).

---

## 7. Operations Troubleshooting Playbook

| Symptom | Likely Cause | Verified Fix |
|---|---|---|
| `Execution of scripts is disabled on this system` | Windows PowerShell execution policy | Run `powershell -ExecutionPolicy Bypass -File .\Start-Local.ps1`. |
| `DB_PASSWORD is [EMPTY]` or SQL login failed | `.env.local` missing password or password differs from SQL login `boutique_app` | Verify `.env.local` and run `sqlcmd ... -i database\setup\01_create_app_login.sql`. |
| `/api/health` returns `503` (`db: error`) | SQL service `MSSQLSERVER` stopped, TCP/IP port `1433` disabled, or firewall block | Start `MSSQLSERVER` service (`Start-Service MSSQLSERVER` as Admin), enable TCP/IP in SQL Server Config Manager, restart SQL Server. |
| `Port 3000 is occupied by PID ...` | Another dev server or service on port `3000` | Stop the other app or run `.\Start-Local.ps1 -Port 3001`. |
| `Checksum mismatch for already-applied migration` | An applied `database/migrations/00*.sql` file was edited after execution | Revert the edit to match DB checksum, and create a new numbered migration `005_*.sql`. |
| `npm run db:seed-admin` fails with `UNIQUE KEY` violation | `EMP-OWNER-001` already exists with a different email | Use `POST /api/admin/staff` (authenticated as existing `SUPER_ADMIN`) with a unique `employeeCode` instead (see Admin Guide). |
| `Production secrets must be configured` on `npm start` | One of `SESSION_SIGNING_SECRET`, `OTP_HMAC_SECRET`, `MFA_ENCRYPTION_KEY` is missing in prod | Set strong `64`-char hex values in production secret store (`NODE_ENV=production`). |
| `DB_TRUST_SERVER_CERT must be false for non-local SQL Server in production` | Production host points to remote SQL server with `DB_TRUST_SERVER_CERT=true` | Use valid TLS certificate on remote SQL Server and set `DB_TRUST_SERVER_CERT=false`. |
| Payment modal says `GATEWAY_UNCONFIGURED` (`503`) | Razorpay `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` unset in env | Add Razorpay test/live credentials to `.env.local` or secret store and restart app. |
| Customer OTP requested, no SMS/Email arrives | `OTP_PROVIDER=UNCONFIGURED` (or SMS/Email HTTP adapters are stubs only) | Locally with `ALLOW_DEV_OTP_CONSOLE=true`, read the `[DEV_OTP_HELPER]` code printed in the Node server terminal. |
