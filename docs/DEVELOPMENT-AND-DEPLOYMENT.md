# Local Development & Hosting-Independent Deployment Guide

> **Scope:** Operational guide for starting the local development environment cleanly on Windows with SQL Server Developer Edition (`Start-Local.ps1`) and running the hosting-independent production deployment preparation pipeline (`Deploy-Production.ps1`). Zero secrets are ever printed or committed.

---

## 1. Prerequisites & Environment Configuration

1. **Runtime Tools:**
   - **PowerShell:** Windows PowerShell `5.1+` or PowerShell `7+`
   - **Node.js:** `22.x` LTS (`>= 20.x`) and `npm`
   - **Git:** Standard CLI (`git`)
   - **Microsoft SQL Server Developer Edition** (local service `MSSQLSERVER` or configured instance) with TCP/IP enabled on port `1433` and database `BoutiqueStudioDB` initialized via:
     - [`database/setup/00_create_database.sql`](../database/setup/00_create_database.sql)
     - [`database/setup/01_create_app_login.sql`](../database/setup/01_create_app_login.sql)

2. **Environment File (`.env.local`):**
   - Copy `.env.example` to `.env.local` (`Copy-Item .env.example .env.local`).
   - Required configuration keys checked by `scripts/check-environment.ps1`:
     - `APP_URL` (e.g., `http://localhost:3000` locally; `https://<your-domain>` in production)
     - `DB_SERVER`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`
     - `SESSION_SIGNING_SECRET`, `OTP_HMAC_SECRET`, `MFA_ENCRYPTION_KEY` (non-placeholder, `>= 64` hex chars in production)
   - Never commit `.env.local`, `.env.production.local`, or backup `.bak` files to Git.

---

## 2. Starting Local Development (`Start-Local.ps1`)

Run from the repository root (`D:\GovindUncle`):

```powershell
.\Start-Local.ps1
```

If PowerShell script execution policy restricts local unsigned scripts in your terminal session:

```powershell
powershell -ExecutionPolicy Bypass -File .\Start-Local.ps1
```

### Supported Parameters

| Parameter | Default | Description |
|---|---|---|
| `-Port <int>` | `3000` | HTTP port for the Next.js dev server |
| `-Locale <en\|hi>` | `"en"` | Initial locale path opened (`http://localhost:<Port>/<Locale>`) |
| `-EnvFile <path>` | `.env.local` | Override environment file path |
| `-NoBrowser` | `$false` | Start and stay attached without launching a browser window |
| `-AutoInstallDependencies` | `$false` | Run `npm ci` automatically if `node_modules` is missing |
| `-SkipDatabaseCheck` | `$false` | Bypass SQL Server pre-flight verification (not recommended) |
| `-ReadyTimeoutSeconds <int>` | `90` | Startup readiness probe timeout |

### What `Start-Local.ps1` Does

1. Runs [`scripts/check-environment.ps1`](../scripts/check-environment.ps1) to verify PowerShell, Node.js, npm, `node_modules`, and masked `.env.local` key presence (values are never logged).
2. Runs [`scripts/check-database.ps1`](../scripts/check-database.ps1) to verify the local SQL Server Windows service, TCP reachability, `BoutiqueStudioDB` connectivity, core tables, and applied vs. pending migration checksums (`dbo.SchemaMigrations`).
3. Inspects listeners on `-Port`:
   - If **this application** is already running and healthy on `-Port`, it reuses the running server, opens the URL cleanly, and avoids starting a duplicate process.
   - If an **unrelated process** occupies `-Port`, it stops safely with the owning PID/process name without killing anything, suggesting `-Port 3001`.
4. Launches Next.js dev server directly via `node node_modules/next/dist/bin/next dev --turbopack --hostname localhost --port <Port>` (avoiding Windows `cmd.exe` batch `Terminate batch job (Y/N)?` Ctrl+C prompts), waits for `/api/health` and `/en` (or `/hi`) to return HTTP `200`, safely launches the default browser, and remains attached streaming stdout/stderr logs (`storage/logs/dev-server-<Port>-*.log`).

### Clean Shutdown

Press **`Ctrl + C`** in the attached terminal. `Start-Local.ps1` runs its cleanup block and terminates only the Next.js child process tree it started.

---

## 3. Hosting-Independent Production Preparation (`Deploy-Production.ps1`)

`Deploy-Production.ps1` validates everything needed for a safe production release and generates a clean staging manifest + markdown report under `storage/deployment/` without performing any external deployment or destructive database mutation by default.

### Safe Dry-Run / Preparation Command

```powershell
.\Deploy-Production.ps1 -DryRun
```

(Or default `.\Deploy-Production.ps1`, which defaults `-Mode PreparationOnly` and `-TargetProvider None`.)

### Pipeline Stages

1. **Environment Validation** (`scripts/check-environment.ps1 -Mode production`) — checks required secrets/vars (masked) and flags local-only values (`NODE_ENV`, `APP_URL`, `ALLOW_DEV_OTP_CONSOLE`, `REQUIRE_PRIVILEGED_MFA`, `RAZORPAY_*`). Add `-StrictProductionEnv` when validating a live `.env.production` file.
2. **Git Hygiene Inspection** — inspects current branch, HEAD commit, and uncommitted/untracked files. Fails immediately if `-StrictGit` or `-Mode Execute` is active and changes are uncommitted.
3. **Code Quality Checks** (`scripts/run-quality-checks.ps1`) — `npm run format:check`, `npm run typecheck`, `npm run lint`.
4. **Automated Test Suites** (`scripts/run-tests.ps1`) — `npm run test:unit`, `npm run test:security`, `npm run test:integration`.
5. **Database & Backup Readiness** (`scripts/check-database.ps1`) — non-destructive check verifying `BoutiqueStudioDB` connectivity, recovery model, zero migration checksum mismatches, pending migration count, backup/restore SQL scripts, and recent backup state (`-ConfirmBackupReady` required before `Execute`).
6. **Production Build** (`npm run build` — `next build --webpack`).
7. **Deployment Artifact Verification** (`scripts/verify-deployment.ps1`) — verifies `.next` manifests (`BUILD_ID`, `routes-manifest.json`, `build-manifest.json`, `required-server-files.json`, `server/app-paths-manifest.json`), static WebPs/favicon/translations, zero tracked `.env*` files, and optional live health URL probe (`-HealthCheckUrl`).
8. **Staging Manifest & Report** — saves `storage/deployment/prep-<timestamp>/deployment-manifest.json` and `storage/deployment/deployment-report-latest.md` with zero secrets.
9. **Confirmation Gate** — stops before any publish in `PreparationOnly` and `DryRun` modes.

### Supporting Scripts Reference (`scripts/`)

- `scripts/common.ps1` — shared logging, masked `.env` parsing, port/process inspection, HTTP probe, and native command execution helpers.
- `scripts/check-environment.ps1` — toolchain, dependencies, masked `.env`, production rules, and port availability checks.
- `scripts/check-database.ps1` — non-destructive SQL Server service, TCP, `mssql` read-only query, `dbo.SchemaMigrations` checksum verification, and backup readiness check.
- `scripts/run-quality-checks.ps1` — runs Prettier, TypeScript, and ESLint checks.
- `scripts/run-tests.ps1` — runs unit, security, and integration test suites.
- `scripts/verify-deployment.ps1` — validates `.next` outputs, media assets, Git secret hygiene, and optional health probes.
- `scripts/providers/ProviderAdapter.template.ps1` — provider hook interface.

---

## 4. Integrating Future Hosting Providers

`Deploy-Production.ps1` discovers provider adapters automatically at `scripts/providers/<TargetProvider>.ps1` implementing:
- `Invoke-ProviderPreparation -ProjectRoot <path> -ManifestPath <jsonPath> [-DryRun]`
- `Invoke-ProviderDeploy -ProjectRoot <path> -ManifestPath <jsonPath> [-DryRun]`

Recommended patterns when provisioning hosting later:

| Hosting Target | Notes & Integration Hook |
|---|---|
| **Vercel** | Create `scripts/providers/Vercel.ps1` wrapping `vercel build --prod` (`Preparation`) and `vercel deploy --prebuilt --prod` (`Deploy`). Ensure external Azure SQL / managed SQL Server allows Vercel egress securely with TLS (`DB_TRUST_SERVER_CERT=false`) and keep `S3`/`CLOUDINARY` enabled for persistent private uploads. |
| **VPS / Windows Server / Linux VM** | Create `scripts/providers/VPS.ps1` packaging `.next`, `package.json`, `public`, `messages`, and `database` into a release archive synced over SSH/WinRM to a long-running Node process (`PM2` / `systemd` / Windows Service) behind Nginx, Caddy, or IIS ARR. |
| **Azure App Service / Container Apps** | Create `scripts/providers/Azure.ps1` invoking `az webapp deploy` or building/pushing a Linux container image connected over VNet Private Endpoint to Azure SQL Database. |

Live publishing still requires all checks passing, a clean committed Git tree, `-StrictProductionEnv`, `-ConfirmBackupReady`, `-ConfirmPublish`, and typing `DEPLOY` interactively.

---

## 5. Troubleshooting

| Symptom | Cause & Resolution |
|---|---|
| `Execution of scripts is disabled on this system` | Run `powershell -ExecutionPolicy Bypass -File .\Start-Local.ps1` or set `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. |
| `Missing environment file: .env.local` | Copy `.env.example` to `.env.local` and set `DB_PASSWORD`, `SESSION_SIGNING_SECRET`, `OTP_HMAC_SECRET`, `MFA_ENCRYPTION_KEY`. |
| `Port 3000 is already occupied by another process` | Stop the reported PID manually if unwanted, or launch on another port: `.\Start-Local.ps1 -Port 3001`. |
| `No local SQL Server database engine service is Running` | Start `MSSQLSERVER` in `services.msc` or elevated PowerShell (`Start-Service MSSQLSERVER`) and confirm TCP/IP port `1433` in SQL Server Configuration Manager. |
| `Pending unapplied migrations` | Take a verified SQL backup (`database\backup_restore\backup_database.sql`), then apply schema updates cleanly via `npm run db:migrate`. |
| `Middleware` / `/api/health` returns `503` on startup | Verify SQL Server credentials in `.env.local` match login `boutique_app` and database `BoutiqueStudioDB` exists. |
