# Environment Variables & Credentials Reference

> **Security & Masking Rule:** **NEVER commit `.env.local`, `.env.production.local`, or real secrets into Git or documentation.** All secret values below are placeholders; live local `.env.local` verification reports **presence status only** (`SET`, `MASKED(len=N)`, `EMPTY`, or `UNSET`).

---

## Table of Contents

1. [Complete Environment Variable Inventory](#1-complete-environment-variable-inventory)
2. [Current Masked Status of `.env.local` (Verified Snapshot)](#2-current-masked-status-of-envlocal-verified-snapshot)
3. [Where Secrets Must Live: Development vs. Production](#3-where-secrets-must-live-development-vs-production)
4. [Critical Runtime Guards & Validation Rules](#4-critical-runtime-guards--validation-rules)
5. [Safe Secret Generation & Rotation Commands](#5-safe-secret-generation--rotation-commands)

---

## 1. Complete Environment Variable Inventory

This inventory covers every key present across `.env.example`, `src/backend/config/env.ts`, `src/proxy.ts`, `next.config.ts`, `src/database/scripts/{migrate,seed-admin}.ts`, `scripts/*.ps1`, and `tests/**`.

### 1.1 Core Application & Brand Placeholders

| Variable | Referenced By | Exposure | Dev Default / Example | Production Requirement | Purpose |
|---|---|---|---|---|---|
| `NODE_ENV` | `env.ts`, `proxy.ts`, `session.ts`, `notifications.ts`, `next.config.ts`, `check-environment.ps1` | Server | `development` | **`production`** (Required; enables `Secure` cookies, HSTS, removes `'unsafe-eval'`/`ws:` from CSP, blocks insecure defaults) | Runtime mode selector (`development` \| `test` \| `production`). |
| `APP_URL` | `env.ts`, `proxy.ts`, `sitemap.ts`, `robots.ts`, `check-environment.ps1` | Server | `http://localhost:3000` | **`https://your-domain.example`** (Must not be `localhost` in prod) | Canonical site URL for CSRF Origin check, `sitemap.xml`, and `robots.txt`. |
| `APP_TIMEZONE` | `env.ts`, `.env.example` | Server | `Asia/Kolkata` | `Asia/Kolkata` | Display timezone identifier (IST). |
| `DEFAULT_LOCALE` | `env.ts`, `.env.example` | Server | `en` | `en` or `hi` | Default storefront locale (`en` \| `hi`). |
| `BRAND_NAME_PLACEHOLDER` | `env.ts`, `.env.example` | Server | `Atelier [Brand Name]` | Optional fallback | Fallback brand name if `BusinessSettings` is unavailable. |
| `BRAND_CITY_PLACEHOLDER` | `env.ts`, `.env.example` | Server | `New Delhi, India` | Optional fallback | Fallback studio city label. |
| `NEXT_ALLOWED_DEV_ORIGINS` | `next.config.ts` | Dev Server | *(empty)* | Unused in prod | Optional comma-separated LAN origins for Next.js HMR dev access. |

### 1.2 Microsoft SQL Server Connection & Migration Overrides

| Variable | Referenced By | Exposure | Dev Default / Example | Production Requirement | Purpose |
|---|---|---|---|---|---|
| `DB_SERVER` | `env.ts`, `pool.ts`, `check-database.ps1` | Server-only | `localhost` | Managed SQL host / private endpoint | SQL Server hostname or IP. |
| `DB_PORT` | `env.ts`, `pool.ts`, `migrate.ts`, `check-database.ps1` | Server-only | `1433` | `1433` *(ignored if `DB_INSTANCE` set)* | TCP port for `mssql` / Tedious driver. |
| `DB_INSTANCE` | `env.ts`, `pool.ts`, `migrate.ts`, `check-database.ps1` | Server-only | *(empty)* | Empty for Azure SQL / default instance | Optional Windows SQL named instance (e.g. `SQLEXPRESS`). |
| `DB_NAME` | `env.ts`, `pool.ts`, `migrate.ts`, `check-database.ps1` | Server-only | `BoutiqueStudioDB` | `BoutiqueStudioDB` | Target SQL database name. |
| `DB_USER` | `env.ts`, `pool.ts`, `migrate.ts`, `check-database.ps1` | Server-only | `boutique_app` | Least-privilege runtime app user (never `sa`) | Runtime login with `db_datareader`, `db_datawriter`, `EXECUTE`. |
| `DB_PASSWORD` | `env.ts`, `pool.ts`, `check-database.ps1`, integration tests | **Server Secret** | `<STRONG_SQL_PASSWORD>` | **Required** (Strong secret from Secret Manager) | Password for `DB_USER`. Pool refuses to start if empty. |
| `DB_ENCRYPT` | `env.ts`, `pool.ts`, `migrate.ts` | Server-only | `true` | **`true`** | Enforces TLS encryption for SQL connections. |
| `DB_TRUST_SERVER_CERT` | `env.ts`, `pool.ts`, `migrate.ts`, `check-environment.ps1` | Server-only | `true` *(local self-signed cert only)* | **`false`** (Mandatory hard fail in `env.ts` if non-local host uses `true` in `production`!) | Trusts SQL Server self-signed TLS cert on localhost only. |
| `DB_POOL_MAX` | `env.ts`, `pool.ts` | Server-only | `15` (`1–100`) | Tuned per node instance | Maximum `mssql` pool connections. |
| `DB_POOL_MIN` | `env.ts`, `pool.ts` | Server-only | `2` (`0–50`) | `>= 2` recommended | Minimum warm SQL pool connections. |
| `DB_REQUEST_TIMEOUT_MS` | `env.ts`, `pool.ts` | Server-only | `15000` (`1000–60000`) | `15000` | Per-query timeout in milliseconds. |
| `MIGRATION_DB_SERVER` | `migrate.ts` only | CLI / Ops | *(falls back to `DB_SERVER`)* | Dedicated migration host if needed | Optional override host for `npm run db:migrate`. |
| `MIGRATION_DB_USER` | `migrate.ts` only | CLI / Ops | *(falls back to `DB_USER`)* | DDL-capable migration user | Elevated SQL login used **only** during schema migrations (not runtime). |
| `MIGRATION_DB_PASSWORD` | `migrate.ts` only | **CLI Secret** | *(falls back to `DB_PASSWORD`)* | Elevated migration password | Password for `MIGRATION_DB_USER`. |

### 1.3 Cryptographic Secrets & Auth Security Toggles

| Variable | Referenced By | Exposure | Dev Default / Example | Production Requirement | Purpose |
|---|---|---|---|---|---|
| `SESSION_SIGNING_SECRET` | `env.ts`, `check-environment.ps1` | **Server Secret** | `CHANGE_ME_64_CHAR_HEX...` (`dev-only-*` default in Zod) | **Required** (`>= 64` random hex chars; `env.ts` throws in prod if `dev-only-*`) | Session / token cryptographic secret. |
| `OTP_HMAC_SECRET` | `env.ts`, `crypto.ts`, `check-environment.ps1`, `security-workflows.test.ts` | **Server Secret** | `CHANGE_ME_64_CHAR_HEX...` (`dev-only-*` default in Zod) | **Required** (`>= 64` random hex chars; `env.ts` throws in prod if `dev-only-*`) | HMAC-SHA256 key hashing 6-digit OTPs in `dbo.AuthChallenges`. Rotating invalidates active OTPs. |
| `MFA_ENCRYPTION_KEY` | `env.ts`, `crypto.ts`, `check-environment.ps1`, `security-workflows.test.ts` | **Server Secret** | `CHANGE_ME_64_CHAR_HEX...` (`dev-only-*` default in Zod) | **Required** (`>= 64` random hex chars; `env.ts` throws in prod if `dev-only-*`) | AES-256-GCM key (`SHA-256` derived) encrypting `StaffProfiles.MfaSecretEncrypted`. **Do not rotate without re-encrypting or resetting staff MFA!** |
| `ALLOW_DEV_OTP_CONSOLE` | `env.ts`, `notifications.ts`, `status.ts`, `check-environment.ps1` | Server-only (Dev helper) | `true` locally / `false` in `.env.example` | **`false`** (`env.ts` **throws fail-closed error** if `true` when `NODE_ENV=production`) | Logs `[DEV_OTP_HELPER]` OTP codes to Node server console only in non-production environments when SMS/Email providers are unconfigured. |
| `REQUIRE_PRIVILEGED_MFA` | `env.ts`, `guards.ts`, `check-environment.ps1` | Server-only | `false` | **`true`** *(Enable after initial `SUPER_ADMIN` TOTP enrollment)* | Blocks `SUPER_ADMIN`, `MANAGER`, `ACCOUNTANT` from operational admin APIs & private attachment downloads until TOTP MFA is verified. |
| `TRUSTED_PROXY_HEADERS` | `env.ts`, `guards.ts`, `proxy.ts` | Server-only | `false` | `true` *(Only when behind a trusted reverse proxy / LB overwriting `X-Forwarded-*`)* | Controls whether `getClientIp()` and `proxy.ts` trust forwarded client IP/host headers. |
| `TRUSTED_PROXY_IPS` | `env.ts`, `guards.ts` | Server-only | `127.0.0.1,::1` | Reverse proxy peer IP(s) / CIDR-exact hosts | Comma-separated trusted reverse-proxy hop IPs skipped right-to-left when resolving `x-forwarded-for`. |

### 1.4 Payment Gateway (Razorpay India)

| Variable | Referenced By | Exposure | Default | Implementation Status |
|---|---|---|---|---|
| `RAZORPAY_KEY_ID` | `env.ts`, `razorpay.ts`, `status.ts`, `payments/create-order/route.ts` | Server-only *(sent to authenticated customer checkout response)* | `""` | **Implemented.** `rzp_test_...` triggers `TEST_SANDBOX`; `rzp_live_...` triggers `LIVE`. Empty triggers `503 GATEWAY_UNCONFIGURED`. |
| `RAZORPAY_KEY_SECRET` | `env.ts`, `razorpay.ts`, `status.ts` | **Server Secret** | `""` | **Implemented.** Used for Razorpay SDK auth & HMAC-SHA256 payment verification. |
| `RAZORPAY_WEBHOOK_SECRET` | `env.ts`, `razorpay.ts`, `status.ts` | **Server Secret** | `""` | **Implemented.** Verifies `X-Razorpay-Signature` header on `POST /api/webhooks/razorpay`. |
| `NEXT_PUBLIC_RAZORPAY_KEY_ID` | `.env.example`, `env.ts`, `check-environment.ps1` | **Public Browser Var** | `""` | Exposed if client needs pre-init public key ID (currently `create-order` returns `RAZORPAY_KEY_ID` dynamically). Safe to publish (`rzp_live_...` / `rzp_test_...` only — NEVER put `KEY_SECRET` here!). |

### 1.5 Optional / Partially Implemented External Provider Keys

> **CRITICAL REALITY CHECK:** Only `MEDIA_PROVIDER=LOCAL_DISK`, `VIDEO_PROVIDER=MANUAL_LINK`, and `ALLOW_DEV_OTP_CONSOLE=true` (non-prod) have working end-to-end delivery today. The cloud/messaging provider keys below exist in `.env.example` (and partially `env.ts`), **without live HTTP/SDK delivery implementations yet**:

| Variable Group | Keys Listed in `.env.example` / `env.ts` | Default | Actual Implementation Truth |
|---|---|---|---|
| **Media & CDN** | `MEDIA_PROVIDER` (`LOCAL_DISK` \| `S3` \| `CLOUDINARY`), `PUBLIC_MEDIA_CDN_URL`, `S3_BUCKET`, `S3_REGION` (`ap-south-1`), `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | `LOCAL_DISK` | **Explicit Guard:** `storage.ts` implements local filesystem (`storage/private` + `public/images/uploads`). `status.ts` marks `S3`/`CLOUDINARY` `NOT_IMPLEMENTED` (`ready: false`) and `assertLocalStorageDriverActive()` throws loudly rather than silently misrouting uploads. |
| **SMS / OTP** | `OTP_PROVIDER` (`UNCONFIGURED` \| `MSG91` \| `TWILIO`), `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | `UNCONFIGURED` | **Honest Status:** `status.ts` reports `NOT_IMPLEMENTED` for `MSG91`/`TWILIO` and `DEVELOPMENT_ONLY` when local dev console fallback is active. `dispatchOtpMessage()` returns `{ delivered: false, reasonCode: "NOT_IMPLEMENTED" }` unless `ALLOW_DEV_OTP_CONSOLE=true` in non-prod. |
| **Email** | `EMAIL_PROVIDER` (`UNCONFIGURED` \| `SMTP` \| `RESEND`), `SMTP_HOST`, `SMTP_PORT` (`587`), `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`, `RESEND_API_KEY` | `UNCONFIGURED` | **Honest Status:** `status.ts` reports `NOT_IMPLEMENTED` for `SMTP`/`RESEND`; `queueNotification()` inserts `dbo.Notifications` rows with status `UNCONFIGURED` / `QUEUED`. |
| **WhatsApp** | `WHATSAPP_PROVIDER` (`UNCONFIGURED` \| `META_CLOUD`), `WHATSAPP_API_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN` | `UNCONFIGURED` | **Honest Status:** `status.ts` reports `NOT_IMPLEMENTED`; `queueNotification()` records `UNCONFIGURED` status in `dbo.Notifications`. |
| **Video Calls** | `VIDEO_PROVIDER` (`MANUAL_LINK` \| `DAILY`), `DAILY_API_KEY` | `MANUAL_LINK` | **Manual Link active:** `MANUAL_LINK` is `READY`; `DAILY` reports `NOT_IMPLEMENTED` (`ready: false`) until a Daily.co adapter is wired. |

### 1.6 CLI Bootstrap & Internal Automation Variables

| Variable | Referenced By | Lifetime | Purpose |
|---|---|---|---|
| `ADMIN_BOOTSTRAP_EMAIL` | `.env.example`, `seed-admin.ts` | One-time setup | Email for first/owner Super Admin (`EMP-OWNER-001`). Clear after setup. |
| `ADMIN_BOOTSTRAP_PASSWORD` | `.env.example`, `seed-admin.ts` | **One-time secret** (`min 12 chars`) | Initial password for `EMP-OWNER-001` (prefer temporary process `$env:` over `.env.local`). |
| `ADMIN_BOOTSTRAP_NAME` | `seed-admin.ts` | One-time setup | Display name for `EMP-OWNER-001` (defaults `"Boutique Super Admin"`). |
| `BOUTIQUE_PROBE_ROOT` | `scripts/check-database.ps1` | Ephemeral script var | Internal child-node workspace root passed by PowerShell SQL readiness probe. |
| `BOUTIQUE_PROBE_ENV_FILE` | `scripts/check-database.ps1` | Ephemeral script var | Internal env file path passed by PowerShell SQL readiness probe. |

---

## 2. Current Masked Status of `.env.local` (Verified Snapshot)

| Key Group | Exact Current `.env.local` Status (Secrets Never Exposed) |
|---|---|
| **App & Brand** | `NODE_ENV`: `SET` (`development`) · `APP_URL`: `SET` (`http://localhost:3000`) · `APP_TIMEZONE`: `SET` (`Asia/Kolkata`) · `DEFAULT_LOCALE`: `SET` (`en`) · `BRAND_NAME_PLACEHOLDER`: `SET` · `BRAND_CITY_PLACEHOLDER`: `SET` |
| **SQL Server** | `DB_SERVER`: `SET` (`localhost`) · `DB_PORT`: `SET` (`1433`) · `DB_INSTANCE`: `EMPTY` · `DB_NAME`: `SET` (`BoutiqueStudioDB`) · `DB_USER`: `SET` (`boutique_app`) · `DB_PASSWORD`: `SET_MASKED(len=30)` · `DB_ENCRYPT`: `SET` (`true`) · `DB_TRUST_SERVER_CERT`: `SET` (`true`) · `DB_POOL_MAX`: `SET` (`15`) · `DB_POOL_MIN`: `SET` (`2`) · `DB_REQUEST_TIMEOUT_MS`: `SET` (`15000`) |
| **Crypto & Security** | `SESSION_SIGNING_SECRET`: `SET_MASKED(len=64)` · `OTP_HMAC_SECRET`: `SET_MASKED(len=64)` · `MFA_ENCRYPTION_KEY`: `SET_MASKED(len=64)` · `ALLOW_DEV_OTP_CONSOLE`: `SET` (`true`) · `REQUIRE_PRIVILEGED_MFA`: `UNSET` (defaults `false`) |
| **Providers & Keys** | `MEDIA_PROVIDER`: `SET` (`LOCAL_DISK`) · `OTP_PROVIDER`: `SET` (`UNCONFIGURED`) · `EMAIL_PROVIDER`: `SET` (`UNCONFIGURED`) · `WHATSAPP_PROVIDER`: `SET` (`UNCONFIGURED`) · `VIDEO_PROVIDER`: `SET` (`MANUAL_LINK`) |
| **Razorpay & Cloud** | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `PUBLIC_MEDIA_CDN_URL`, `S3_*`, `CLOUDINARY_*`, `MSG91_*`, `TWILIO_*`, `SMTP_*`, `RESEND_API_KEY`, `WHATSAPP_*`, `DAILY_API_KEY`, `NEXT_ALLOWED_DEV_ORIGINS`, `ADMIN_BOOTSTRAP_*`, `MIGRATION_DB_*`: **All `UNSET` / omitted in `.env.local`** |

---

## 3. Where Secrets Must Live: Development vs. Production

| Environment | Approved Secret Storage | Rules |
|---|---|---|
| **Local Windows Development** | `D:\GovindUncle\.env.local` *(Git-ignored via `.gitignore` line 3: `.env*`, `!.env.example`)* | Loaded natively by Next.js and `process.loadEnvFile(".env.local")` in `migrate.ts` / `seed-admin.ts`. Never track in Git (`verify-deployment.ps1` enforces `git ls-files` check). |
| **Production Hosting (VPS / Windows Server / Cloud / Containers)** | Host Secret Manager / Vault / Protected Runtime Environment (Azure Key Vault, AWS Secrets Manager, cloud platform encrypted env vars, or restricted OS-ACL service environment file outside webroot) | Inject environment variables into the Node.js runtime process (`npm run start`). Keep `ALLOW_DEV_OTP_CONSOLE=false`, `NODE_ENV=production`, `DB_TRUST_SERVER_CERT=false`, and `REQUIRE_PRIVILEGED_MFA=true`. |

---

## 4. Critical Runtime Guards & Validation Rules

- **`src/backend/config/env.ts` Failure Modes in `NODE_ENV=production`:**
  1. Throws `"Production secrets must be configured via environment variables."` if `SESSION_SIGNING_SECRET`, `OTP_HMAC_SECRET`, or `MFA_ENCRYPTION_KEY` starts with `dev-only-` (i.e., fell back to Zod's dev placeholder).
  2. Throws `"DB_TRUST_SERVER_CERT must be false for non-local SQL Server in production."` if `DB_SERVER` is not `localhost` / `127.0.0.1` / `::1` / `.` and `DB_TRUST_SERVER_CERT=true`.
  3. Throws `"ALLOW_DEV_OTP_CONSOLE must not be enabled in production."` if `ALLOW_DEV_OTP_CONSOLE` evaluates to `true` when `NODE_ENV === "production"`.
- **`src/database/connection/pool.ts`:** Refuses to connect (`DB_PASSWORD is not configured in environment.`) if `DB_PASSWORD` is empty.
- **Public vs. Server Boundary:** In Next.js, **only** variables prefixed with `NEXT_PUBLIC_` are bundled into client-side JavaScript (`NEXT_PUBLIC_RAZORPAY_KEY_ID`). Never prefix `KEY_SECRET`, `WEBHOOK_SECRET`, `DB_PASSWORD`, or crypto keys with `NEXT_PUBLIC_`.

---

## 5. Safe Secret Generation & Rotation Commands

### Generate Cryptographically Strong `64`-Char Hex Keys (PowerShell / Node.js)

```powershell
node -e "for (const k of ['SESSION_SIGNING_SECRET','OTP_HMAC_SECRET','MFA_ENCRYPTION_KEY']) console.log(k + '=' + require('crypto').randomBytes(32).toString('hex'))"
```

### Key Rotation Impact Matrix

| Secret Rotated | Operational Impact | Safe Procedure |
|---|---|---|
| `DB_PASSWORD` | All pooled SQL connections fail until app restarts with new password. | Update SQL login `[boutique_app]` in SSMS/maintenance window, update host secret store, restart Node service. |
| `SESSION_SIGNING_SECRET` | Existing sessions use opaque SHA-256 `TokenHash` in DB; safe with standard rollout. | Replace value in secret manager and reload runtime. |
| `OTP_HMAC_SECRET` | Any unverified 5-minute OTP challenge in `dbo.AuthChallenges` fails verification. | Rotate during low traffic; users simply request a new OTP (`60s` cooldown). |
| `MFA_ENCRYPTION_KEY` | **Breaks decryption of all existing `StaffProfiles.MfaSecretEncrypted` rows!** | **Do NOT rotate blindly.** Before/during rotation, either decrypt & re-encrypt `MfaSecretEncrypted` offline, or schedule a planned MFA re-enrollment (`DELETE /api/admin/auth/mfa`) for enrolled staff while a backup Super Admin keeps console access. |
| `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` | Signature/webhook verification fails (`401`) if dashboard and `.env` are out of sync. | Update Razorpay Dashboard webhook secret & Node runtime env simultaneously during low traffic. |
