# Production Readiness & Infrastructure Audit (`audit/PRODUCTION_READINESS.md`)

**Overall Infrastructure Verdict:** **NOT READY FOR PRODUCTION**

---

## 1. Environment Configuration & Fail-Closed Gaps (`src/backend/config/env.ts`, `.env.example`)

- **Positive:** `env.ts:56-73` blocks `dev-only-*` secrets, `ALLOW_DEV_OTP_CONSOLE=true`, and `DB_TRUST_SERVER_CERT=true` on non-local SQL Server hosts when `NODE_ENV=production`.
- **Gaps Verified (`AUD-006`, `AUD-019`, `AUD-051`):**
  1. **`REQUIRE_PRIVILEGED_MFA` defaults to `"false"`** (`env.ts:30`) and is **not** enforced in `NODE_ENV === "production"`, allowing privileged `SUPER_ADMIN`/`MANAGER`/`ACCOUNTANT` operations without MFA if omitted from `.env`.
  2. **`DB_ENCRYPT === "false"` is NOT blocked in production** (`env.ts:56-73`).
  3. **`src/database/scripts/migrate.ts:46-47`** defaults `DB_TRUST_SERVER_CERT` to `"true"` with no production remote-host check.
  4. **Secret Entropy Not Validated:** `env.ts:57-61` only checks `!startsWith("dev-only-")`, permitting short/weak production secrets (e.g., `"123"`).
  5. **Proxy IP Configuration Fragility (`AUD-006`):** `TRUSTED_PROXY_HEADERS` defaults to `"false"`, which collapses all users onto `127.0.0.1` in Next.js 16 Node runtime. Setting `"true"` is required behind a reverse proxy, yet `guards.ts:128` skips `TRUSTED_PROXY_IPS` validation when `remoteAddress` is null—requiring strict proxy-level `X-Forwarded-For` overwriting and firewall isolation of port `3000`.
  6. **Dead Config Variables:** `SESSION_SIGNING_SECRET` (`env.ts:24`) and `NEXT_PUBLIC_RAZORPAY_KEY_ID` (`env.ts:35`) are defined in `.env.example` and `env.ts` but unused in runtime code.

---

## 2. Integrations Readiness (`src/backend/integrations/status.ts`)

`getIntegrationsHealth()` **honestly** reports integration status without claiming stubs are live (`AUD-052`). However, production operation is blocked until customer communication channels are wired:

| Integration | Current Implementation Status | Production Impact |
|---|---|---|
| **SQL Server (`BoutiqueStudioDB`)** | Implemented (`mssql` pool) | Ready (needs TLS `DB_ENCRYPT=true`, `DB_TRUST_SERVER_CERT=false`, and `AuditLogs` `DENY` hardening `AUD-001`) |
| **Razorpay Checkout / Webhooks / Refunds** | Implemented in code | Ready once keys set, **blocked by `AUD-004`, `AUD-011`–`AUD-014`, `AUD-028`** |
| **Mobile OTP (`MSG91` / `TWILIO`)** | **STUB (`NOT_IMPLEMENTED`)** | **Production Blocker:** `ALLOW_DEV_OTP_CONSOLE` is blocked in production (`env.ts:70`), so customers **cannot log in or register** unless external SMS or Email delivery is implemented |
| **Transactional Email (`SMTP` / `RESEND`)** | **STUB (`NOT_IMPLEMENTED`)** | **Production Blocker:** Email OTP and order/pickup emails fail silently as `UNCONFIGURED` |
| **WhatsApp (`META_CLOUD`)** | **STUB (`NOT_IMPLEMENTED`)** | Optional if SMS/Email active; currently queued as `UNCONFIGURED` |
| **Media Storage (`LOCAL_DISK` vs `S3`/`CLOUDINARY`)** | `LOCAL_DISK` active; **`S3`/`CLOUDINARY` STUB** | **Deployment Risk (`AUD-040`):** Ephemeral container/PaaS deploys wipe `storage/private/` and `public/images/uploads/` unless mounted on persistent disk or S3/Cloudinary is implemented |
| **Video Consultations (`MANUAL_LINK` vs `DAILY`)** | `MANUAL_LINK` active; `DAILY` STUB | Operational with manual links (blocked by XSS `AUD-016` & clear-link bug `AUD-046`) |

---

## 3. Deployment, Hosting & Windows-Only Scripts (`AUD-040`)

1. **Windows-Only Automation:** `Start-Local.ps1:182,265` (`node.exe`, `taskkill.exe`), `Deploy-Production.ps1:290` (`next.cmd`), `scripts/check-environment.ps1:92,96` (`npm.cmd`), `scripts/run-quality-checks.ps1`, and `scripts/run-tests.ps1` hardcode Windows binaries/paths, failing on Linux/macOS/Docker hosts.
2. **No Hosting Provider Adapter or Containerization:** `scripts/providers/` contains only `ProviderAdapter.template.ps1`; no `Dockerfile`, `docker-compose.yml`, PM2 `ecosystem.config.js`, `systemd` service, or `output: "standalone"` in `next.config.ts` exists.
3. **Git Hygiene Gap on Product Uploads:** `src/backend/integrations/storage.ts:64` writes admin-uploaded product photos to `public/images/uploads/`, which is **not** ignored in `.gitignore` (unlike `storage/private/*` and `storage/public/*`).
4. **No Process Supervision / Auto-Restart:** `Start-Local.ps1` is a dev foreground wrapper; no production process manager or graceful `SIGTERM`/`closeDbPool()` shutdown hook exists in Next.js runtime.
5. **Log Rotation & Observability:** `logger.ts` writes JSON to stdout/stderr cleanly (with secret redaction), and `Start-Local.ps1:156-159` truncates dev logs on startup, but there is no log rotation, error aggregation (Sentry/OpenTelemetry), or alerting for failed webhooks/500s.

---

## 4. Database Backup, Migration & Recovery Readiness

- **Migrations (`src/database/scripts/migrate.ts`):** Uses SHA-256 checksums in `dbo.SchemaMigrations` and runs per-file transactions. **Gaps:** falls back to `boutique_app` (`DB_USER`) if `MIGRATION_DB_USER` is omitted (which fails DDL if `boutique_app` lacks `db_ddladmin`); `003_rollback` lacks `OBJECT_ID` check; `004_rollback` risks corrupting Hindi `Unit` values (`AUD-044`).
- **Backups (`database/backup_restore/backup_database.sql`, `restore_database.sql`):** Properly uses `COMPRESSION, CHECKSUM` + `RESTORE VERIFYONLY` and re-links `boutique_app` SID on restore (`ALTER USER [boutique_app] WITH LOGIN = [boutique_app]`). **Gaps (`AUD-040`):**
  - Windows-only default path (`C:\Program Files\Microsoft SQL Server\...`), no backup encryption (`WITH ENCRYPTION`), no SQL Agent / scheduled automation, and `scripts/check-database.ps1:221-234` cannot verify backups under `boutique_app` (silently catches `msdb` error).
  - **Zero backup strategy** for filesystem assets (`storage/private/` customer sketches and `public/images/uploads/` product photos).
- **Health Endpoint (`src/app/api/health/route.ts`):** Executes `SELECT 1 AS Ok` and returns `200`/`503` without leaking DB details, but lacks `Cache-Control: no-store` (`AUD-027`).
