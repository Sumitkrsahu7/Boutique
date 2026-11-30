# Production Deployment, Security, Recovery & Performance Checklist

> Architecture preserved: Single hardened Next.js 16 (App Router) web/API deployment + external Microsoft SQL Server (`BoutiqueStudioDB`) over private networking. No invented domains, providers, or credentials.

---

## 1. Hosting & Runtime Requirements

| Component | Production Baseline | Notes |
|---|---|---|
| **Runtime** | **Node.js `22.x` LTS** (verified locally on `v22.23.4`) | Long-running Node container or VM (`next start`) required for `mssql` connection pooling (`min: 2`, `max: 15`) and `sharp`. |
| **Compute (App)** | >= 2 vCPU, >= 2 GB RAM (4 GB+ recommended with local `sharp` uploads) | Scale horizontally only with shared DB rate limiting (`dbo.usp_ConsumeRateLimit`) and external object storage (`S3` or `CLOUDINARY`). |
| **Database** | **Microsoft SQL Server Standard/Enterprise** (VNet/Private Subnet) or **Azure SQL Database** / managed SQL Server | Never use SQL Server Developer Edition in production; never expose TCP port `1433` to the public internet. |
| **Disk / Storage** | Ephemeral + Shared Object Storage (`MEDIA_PROVIDER=S3` or `CLOUDINARY`) | Private customer sketches/attachments must be stored in non-public buckets/storage, served exclusively through `/api/files/private/[id]`. |

---

## 2. Build, Migration & Startup Commands

1. **Install dependencies:**
   ```powershell
   npm ci
   ```
2. **Apply database schema migrations (run once per release under privileged DBA/migration credentials before app traffic):**
   ```powershell
   $env:MIGRATION_DB_USER="<migration_admin_login>"
   $env:MIGRATION_DB_PASSWORD="<migration_admin_password>"
   npm run db:migrate
   Remove-Item Env:MIGRATION_DB_USER, Env:MIGRATION_DB_PASSWORD -ErrorAction SilentlyContinue
   ```
   Verify checksums when app boots cleanly against runtime login `boutique_app`:
   ```powershell
   npm run db:migrate
   ```
3. **Production build:**
   ```powershell
   npm run build
   ```
   (`next build --webpack` isolates storefront public pages under `(storefront)` cleanly from `(admin)` bundles.)
4. **Production start (port configurable via `-p` / `PORT`):**
   ```powershell
   npm run start
   ```
5. **Bootstrap initial Super Admin (one-time per environment) & enroll TOTP MFA:**
   - Set temporary `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD` (>= 12 chars), run `npm run db:seed-admin`, then unset bootstrap env vars:
     ```powershell
     $env:ADMIN_BOOTSTRAP_EMAIL="admin@<your-configured-domain>"
     $env:ADMIN_BOOTSTRAP_PASSWORD="<StrongAdminPassword#2026>"
     npm run db:seed-admin
     Remove-Item Env:ADMIN_BOOTSTRAP_EMAIL, Env:ADMIN_BOOTSTRAP_PASSWORD -ErrorAction SilentlyContinue
     ```
   - Sign in at `/admin/login`, open **Overview & Health -> Account Security · Authenticator TOTP MFA**, enroll your authenticator app, and set `REQUIRE_PRIVILEGED_MFA=true` in production environment variables.

---

## 3. Environment Variable Matrix

Populate in your deployment secret manager (never commit `.env.local` or secrets to Git):

| Category | Variables | Required / Fallback Behavior |
|---|---|---|
| **App Core** | `NODE_ENV=production`, `APP_URL=https://<your-configured-domain>`, `APP_TIMEZONE=Asia/Kolkata`, `DEFAULT_LOCALE=en` | `APP_URL` controls canonical SEO URLs, `hreflang` alternates, and CSRF same-origin host checks. |
| **SQL Server** | `DB_SERVER`, `DB_PORT=1433`, `DB_INSTANCE` (optional), `DB_NAME=BoutiqueStudioDB`, `DB_USER=boutique_app`, `DB_PASSWORD`, `DB_ENCRYPT=true`, `DB_TRUST_SERVER_CERT=false`, `DB_POOL_MAX=15`, `DB_POOL_MIN=2`, `DB_REQUEST_TIMEOUT_MS=15000` | Startup throws if `DB_TRUST_SERVER_CERT=true` on any non-loopback host in `production`. `/api/health` returns `503` if DB unreachable. |
| **App Cryptography & MFA** | `SESSION_SIGNING_SECRET`, `OTP_HMAC_SECRET`, `MFA_ENCRYPTION_KEY` (>= 64 random hex chars each), `ALLOW_DEV_OTP_CONSOLE=false`, `REQUIRE_PRIVILEGED_MFA=true` | `getEnv()` fails startup in `production` if any `dev-only-` secret remains. `REQUIRE_PRIVILEGED_MFA=true` blocks `SUPER_ADMIN`, `MANAGER`, `ACCOUNTANT` operations until TOTP MFA is verified. |
| **Razorpay** | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Order creation returns `503 GATEWAY_UNCONFIGURED` cleanly until live merchant keys are supplied. Configure Razorpay webhook pointing to `<APP_URL>/api/webhooks/razorpay` for `payment.captured`. |
| **OTP & Transactional Email** | `OTP_PROVIDER` (`MSG91` or `TWILIO`) + DLT Template ID / Auth keys; `EMAIL_PROVIDER` (`SMTP` or `RESEND`) + credentials | OTP dispatch queues challenge safely without leaking plaintext codes; transactional email logs explicit `PROVIDER_UNCONFIGURED` status in outbox until configured. |
| **WhatsApp Business** | `WHATSAPP_PROVIDER=META_CLOUD` + Phone Number ID, API token, approved templates | Queues outbox messages with `UNCONFIGURED` status until Meta Cloud credentials are added. |
| **Private File & Media Storage** | `MEDIA_PROVIDER` (`S3` or `CLOUDINARY`), `PUBLIC_MEDIA_CDN_URL`, bucket/region/key credentials | Private customer design references are re-encoded with `sharp` (EXIF-stripped) and saved out of `public/`. Use `S3` / object storage whenever running `> 1` app container. |
| **Video Consultations** | `VIDEO_PROVIDER` (`MANUAL_LINK` or `DAILY`) + `DAILY_API_KEY` | Uses staff-entered verified join URLs cleanly under `MANUAL_LINK`. |

---

## 4. HTTPS, Reverse Proxy & Network Hardening

1. **TLS & Reverse Proxy (`Nginx` / `Caddy` / Cloud Load Balancer):**
   - Terminate TLS 1.2/1.3 at proxy and enforce HTTP -> HTTPS `301` redirect.
   - Forward `X-Forwarded-Proto: https`, `X-Forwarded-For`, and `X-Forwarded-Host`.
   - Allow request body sizes `>= 12 MB` (`client_max_body_size 12m`) so 10 MB design attachment uploads pass cleanly.
2. **HTTP Headers Enforced in [`src/proxy.ts`](../../src/proxy.ts) & [`next.config.ts`](../../next.config.ts):**
   - `Content-Security-Policy` (`script-src 'self' 'unsafe-inline' https://checkout.razorpay.com`, `frame-ancestors 'none'`)
   - `Strict-Transport-Security: max-age=31536000; includeSubDomains` (auto-enabled when `NODE_ENV=production`)
   - `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`
   - `X-Robots-Tag: noindex, nofollow` & `Cache-Control: private, no-store, max-age=0` enforced across `/admin/**`, `/api/admin/**`, `/api/files/private/**`, `/api/v1/{account,cart,checkout,orders,design-requests,appointments,payments,notifications}/**`, `*/account/**`, `*/cart`, `*/checkout`.
   - Mutating `/api/*` requests (excluding signed `/api/webhooks/*`) enforce same-origin `Origin` / `Sec-Fetch-Site` CSRF validation.
   - `poweredByHeader: false` disables `X-Powered-By`.
3. **SQL Server Private Networking & Least Privilege:**
   - Restrict port `1433` via private subnet / VNet firewall to app server and bastion/CI migration runner only — **never public `0.0.0.0/0`**.
   - Runtime login `boutique_app` holds strictly `db_datareader`, `db_datawriter`, and `EXECUTE ON OBJECT::dbo.usp_ConsumeRateLimit` / `SCHEMA::dbo` (no `db_owner`, `db_ddladmin`, or `sysadmin`).

---

## 5. Domain & DNS Configuration

- Configure `A` / `ALIAS` / `CNAME` records at your DNS provider for `<your-configured-domain>` pointing to your TLS load balancer / reverse proxy, and canonicalize `www` <-> apex consistently to match `APP_URL`.
- Add `CAA` DNS records restricting certificate issuance to your chosen ACME / enterprise CA.
- Configure `SPF`, `DKIM`, and `DMARC` TXT records for your transactional email sending domain before enabling `EMAIL_PROVIDER`.

---

## 6. Database Backup, Recovery & Migration Rollback Procedures

1. **Automated Backup Schedule (`FULL` Recovery Model):**
   - **Full Checksummed Backup:** Daily off-peak (`database/backup_restore/backup_database.sql` using `COMPRESSION, CHECKSUM` + `RESTORE VERIFYONLY`), copied to encrypted off-host/cloud backup storage with restricted access.
   - **Transaction Log Backups:** Every **15 minutes** to prevent unbounded `.ldf` growth and maintain `<= 15 minute` RPO (or managed Azure SQL automated PITR).
   - **Quarterly Restore Verification Drill:** Restore latest backup to an isolated verification database (`BoutiqueStudioDB_AuditRestore` or staging instance), run `DBCC CHECKDB WITH NO_INFOMSGS`, verify row counts across `dbo.Orders`, `dbo.Payments`, `dbo.MeasurementProfiles`, `dbo.Users`, and re-link `ALTER USER [boutique_app] WITH LOGIN = [boutique_app]`.
2. **Migration & Rollback Discipline:**
   - Schema changes must be additive/forward-only numbered scripts in `database/migrations/` tracked via SHA-256 checksums in `dbo.SchemaMigrations`.
   - Reversible changes (such as v003 indexes and rate-limit tables) ship paired operator scripts in `database/rollbacks/` (never stored inside `database/migrations/`).
   - **Deployment Rollback Procedure:**
     1. Drain load balancer / switch traffic back to previous verified build tag & restart Next.js (`pm2` / container revision rollback).
     2. If a schema change broke compatibility: either run the corresponding `database/rollbacks/*.sql` script via SSMS/DBA `sqlcmd` (if non-destructive) OR restore the pre-deploy SQL Server backup/PITR snapshot, run `RESTORE VERIFYONLY`, re-link `[boutique_app]`, and verify `/api/health` returns `200 {"ok":true,"status":"healthy","database":"connected"}`.

---

## 7. Monitoring, Logging & Alerts

- **Health Probe:** Poll `GET /api/health` every 30s (`200` when Next.js + `BoutiqueStudioDB` `SELECT 1` succeed; `503` otherwise).
- **Application Logs:** Structured JSON logs via `logger` (`src/backend/config/logger.ts`), correlated per-event without leaking SQL errors, stack traces, or PII/OTPs to HTTP responses; capture Razorpay signature failures (`401`), webhook processing errors (`422`/`500`), and `STAFF_LOGIN_FAILED` / `ACCOUNT_LOCKED` spikes.
- **SQL Server Diagnostics:** Review [`database/queries/ssms_admin_inspection.sql`](../../database/queries/ssms_admin_inspection.sql) regularly in SSMS (Query Store top queries, missing index DMVs, active locks/blocked processes, and transaction log space usage).
- **Audit Trails:** Sensitive staff logins, MFA events, staff provisioning, settings updates, refund decisions, pickup confirmations, and private attachment reads are recorded in `dbo.AuditLogs`.
