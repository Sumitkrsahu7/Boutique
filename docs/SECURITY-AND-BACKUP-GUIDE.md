# Security Posture, Gap Analysis, Backup/Restore & Incident Response Guide

> **Scope & Truth Policy:** This manual separates **controls actually implemented and verified in the codebase & SQL schema** from **remaining gaps and operational hardening recommendations** before public launch. Zero unimplemented security claims are presented as finished.

---

## Table of Contents

1. [Implemented Security Controls (Verified)](#1-implemented-security-controls-verified)
2. [Known Security Gaps & Remediation Backlog](#2-known-security-gaps--remediation-backlog)
3. [SQL Server Backup, Restore & Disaster Recovery](#3-sql-server-backup-restore--disaster-recovery)
4. [Incident Response & Account/Key Revocation Playbooks](#4-incident-response--accountkey-revocation-playbooks)
5. [Pre-Launch Security & Operations Checklist](#5-pre-launch-security--operations-checklist)

---

## 1. Implemented Security Controls (Verified)

| Security Area | Exact Implementation in Codebase / Database | Source Reference |
|---|---|---|
| **Session Management** | Dual isolated cookies (`__boutique_cust_sid` `14d` TTL, `__boutique_admin_sid` `12h` TTL): `HttpOnly`, `SameSite=Lax`, `Secure` when `NODE_ENV=production`. Server stores SHA-256 `TokenHash` of 32-byte `randomBytes` in `dbo.Sessions`; DB checks `RevokedAtUtc IS NULL`, `ExpiresAtUtc > SYSUTCDATETIME()`, `Users.Status = 'ACTIVE'`, and `StaffProfiles.IsActive = 1`. | `src/backend/auth/session.ts` |
| **Trusted Proxy & IP Resolution** | `getClientIp()` only honors `x-forwarded-for` / `x-real-ip` when `TRUSTED_PROXY_HEADERS=true` and `remoteAddress` matches `TRUSTED_PROXY_IPS`, walking XFF right-to-left past trusted proxy hops (`src/proxy.ts` similarly gates `x-forwarded-host`). Defaults to `"false"` so spoofing headers is blocked on direct Node exposure. | `src/backend/auth/guards.ts`, `src/backend/config/env.ts`, `src/proxy.ts` |
| **Staff Passwords, TOTP & Lockout** | Per-user 16-byte random salt `scrypt` (`N=16384, r=8, p=1`, 64-byte derived key), timing-safe hex comparison. Per-IP (`10`/300s) + per-email (`8`/300s) login rate limiting; `5` consecutive wrong passwords **or invalid TOTP codes** lock `dbo.Users.LockedUntilUtc` for `15` minutes (`423 ACCOUNT_LOCKED`). Self-service rotation (`/api/admin/auth/password`) revokes other active sessions. | `src/backend/auth/crypto.ts`, `src/database/repositories/auth.repository.ts`, `src/app/api/admin/auth/password/route.ts` |
| **Customer OTP Challenges** | CSPRNG `crypto.randomInt` 6-digit OTPs stored as `HMAC-SHA256(OTP_HMAC_SECRET, purpose:identifier:code)`. `60s` resend cooldown, `5m` expiry, max attempt cap, `SERIALIZABLE` row lock (`UPDLOCK, HOLDLOCK`) preventing OTP replay races. `getEnv()` fails closed in `NODE_ENV=production` if `ALLOW_DEV_OTP_CONSOLE=true`. | `src/backend/auth/crypto.ts`, `src/database/repositories/auth.repository.ts`, `src/backend/config/env.ts` |
| **Staff TOTP MFA & Super Admin Governance** | RFC-6238 6-digit SHA-1 TOTP (`30s` period, `±1` step window), AES-256-GCM encrypted secret (`MFA_ENCRYPTION_KEY`). `REQUIRE_PRIVILEGED_MFA=true` enforces enrollment for `SUPER_ADMIN`, `MANAGER`, `ACCOUNTANT`, including staff attachment downloads (`/api/files/private/[id]`). Staff governance guards protect `SUPER_ADMIN` targets from lower roles, block self-MFA reset, and prevent deactivating/demoting/resetting MFA on the last active `SUPER_ADMIN`. | `src/backend/auth/guards.ts`, `src/database/repositories/admin.repository.ts`, `src/app/api/admin/staff/route.ts`, `src/app/api/admin/auth/mfa/route.ts` |
| **RBAC Authorization** | Server-side permission resolution via `UserRoles -> Roles -> RolePermissions -> Permissions` (`5` roles, `31` permissions). `TAILOR`-only users automatically filtered to assigned orders (`ProductionAssignments`) with customer phone masked. | `src/backend/auth/guards.ts`, `src/app/api/admin/orders/route.ts`, `src/app/api/admin/production/route.ts` |
| **SQL Injection Defense** | Native `mssql` parameterized `.input(...)` queries and stored procedures across all repositories & API routes (zero string interpolation of IDs) + least-privilege runtime DB user `[boutique_app]` (no `db_owner`, no DDL rights). | `database/setup/01_create_app_login.sql`, `src/database/repositories/*` |
| **CSRF & Security Headers** | `src/proxy.ts` blocks cross-site mutations (`POST`/`PUT`/`PATCH`/`DELETE`) on `/api/*` (except HMAC-signed `/api/webhooks/*`) via `Sec-Fetch-Site` and `Origin` vs `Host`/`APP_URL`. Applies CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS (prod), and `no-store` + `noindex` on private routes. | `src/proxy.ts` |
| **Private & Catalog Upload Security** | Binary magic-byte inspection (`JPEG`, `PNG`, `WEBP`, `PDF` max `10 MB`, `file.size` pre-checked, max `10` attachments per design request). Images re-encoded through `sharp` to `.webp` (stripping EXIF/GPS & neutralizing polyglots). Private uploads stored outside `public/` under `storage/private/<uuid>.<ext>` with path traversal containment checks, `CSP: sandbox`, `ScanStatus !== 'QUARANTINED'`, MFA check, and staff audit logs. `assertLocalStorageDriverActive()` blocks misconfigured non-`LOCAL_DISK` storage drivers. | `src/backend/integrations/storage.ts`, `src/app/api/files/private/[id]/route.ts`, `src/app/api/v1/design-requests/[id]/attachments/route.ts` |
| **Payment & Webhook Integrity** | Integer paise currency arithmetic (`BigInt` in `src/shared/utils/money.ts`). Payment verify validates constant-time HMAC-SHA256 (`order_id|payment_id`). Webhook rejects payloads `> 262 KB`, verifies `X-Razorpay-Signature`, deduplicates via `ExternalEventId` or payload SHA-256 digest (`PaymentWebhookEvents`), enforces INR paise match (`422 AMOUNT_MISMATCH`), rejects cancelled/refunded orders, and updates state inside `SERIALIZABLE` tx. | `src/backend/integrations/razorpay.ts`, `src/app/api/webhooks/razorpay/route.ts`, `src/shared/utils/money.ts` |
| **Rate Limiting & Audit Logging** | Shared SQL sliding-window bucket procedure `dbo.usp_ConsumeRateLimit` (with bounded `10,000`-key in-memory fallback) guarding `/api/admin/auth/login`, `/api/v1/auth/otp/request`, `/api/v1/auth/otp/verify`, and file uploads. Immutable `dbo.AuditLogs` records staff actions, logins, settings, refunds, governance changes, and attachment reads. | `src/backend/auth/guards.ts`, `database/migrations/003_shared_rate_limits_and_indexes.sql` |

---

## 2. Known External Provider Stubs & Operational Recommendations

Core application security hardening items from initial review are resolved; keep these **external adapter / infrastructure items** in view before public launch:

1. **CSP Uses `'unsafe-inline'` (`src/proxy.ts`):** Both `script-src` and `style-src` currently permit `'unsafe-inline'`. Tighten with nonces when moving to dynamic per-request CSP nonces.
2. **External Provider Adapters (`src/backend/integrations/{notifications,storage,status}.ts`):**
   - `status.ts` accurately reports `NOT_IMPLEMENTED` / `CONFIGURATION_MISSING` / `DEVELOPMENT_ONLY` instead of false `ready: true`. `OTP_PROVIDER` (`MSG91`/`TWILIO`), `EMAIL_PROVIDER` (`SMTP`/`RESEND`), `WHATSAPP_PROVIDER` (`META_CLOUD`), `MEDIA_PROVIDER` (`S3`/`CLOUDINARY`), and `VIDEO_PROVIDER` (`DAILY`) remain explicit provider extension points until third-party credentials/SDKs are wired.
   - Antivirus scanning (`DesignAttachments.ScanStatus`) retains a SQL state field for future ClamAV/external AV worker integration.
3. **Current Local Workspace State:**
   - `REQUIRE_PRIVILEGED_MFA` defaults to `false` locally, `ALLOW_DEV_OTP_CONSOLE=true` in `.env.local` (automatically rejected if `NODE_ENV=production`), Razorpay keys are unset locally, and scheduled `.bak` SQL backups must be enabled on the production host.

---

## 3. SQL Server Backup, Restore & Disaster Recovery

`BoutiqueStudioDB` is initialized in **`FULL` recovery model** (`database/setup/00_create_database.sql:22`), enabling both full backups and point-in-time transaction log backups.

### Verified Full Backup with Checksum & Integrity Verification

Use [`database/backup_restore/backup_database.sql`](../database/backup_restore/backup_database.sql) (either SSMS SQLCMD Mode or `sqlcmd`):

```powershell
New-Item -ItemType Directory -Path "D:\SQLBackups" -Force | Out-Null
sqlcmd -S tcp:localhost,1433 -E -C -v BACKUP_PATH="D:\SQLBackups\BoutiqueStudioDB_full.bak" -i database\backup_restore\backup_database.sql
```

This runs:
- `BACKUP DATABASE [BoutiqueStudioDB] TO DISK = @BackupFile WITH FORMAT, INIT, COMPRESSION, CHECKSUM, STATS = 10`
- `RESTORE VERIFYONLY FROM DISK = @BackupFile WITH CHECKSUM` *(proves the backup media set is readable and checksum-valid)*

### Recommended Automated Schedule (Production)

- **Daily Full Backup:** Automated SQL Agent job or Task Scheduler running `backup_database.sql` into timestamped filenames (never overwrite your only copy in place), copied off-server to encrypted storage.
- **Frequent Transaction Log Backups:** Every `15–30` minutes (`BACKUP LOG [BoutiqueStudioDB] TO DISK = ... WITH CHECKSUM`) to limit potential data loss (RPO) and keep the transaction log file bounded under `FULL` recovery model.
- **Media Directory Backup (`storage/private/` + `public/images/uploads/`):** Back up on the same cadence as SQL Server (until object storage with versioning is implemented), since DB `DesignAttachments.StorageKey` references files in `storage/private/`.

### Verified Restore & Orphaned Login Repair Drill

Stop the Node application (`npm start` / service) so connections drain, then run [`database/backup_restore/restore_database.sql`](../database/backup_restore/restore_database.sql):

```powershell
sqlcmd -S tcp:localhost,1433 -E -C -v BACKUP_PATH="D:\SQLBackups\BoutiqueStudioDB_full.bak" -i database\backup_restore\restore_database.sql
```

The script automatically:
1. Runs `RESTORE VERIFYONLY ... WITH CHECKSUM` first before touching the database.
2. Switches `[BoutiqueStudioDB]` to `SINGLE_USER WITH ROLLBACK IMMEDIATE` if it exists.
3. Restores with `REPLACE, RECOVERY, CHECKSUM` and restores `MULTI_USER`.
4. Re-links orphaned database user `[boutique_app]` to server login `[boutique_app]` (`ALTER USER [boutique_app] WITH LOGIN = [boutique_app]`) when restoring onto a fresh SQL Server instance.

> **Test your restore periodically** on a staging/local SQL Server instance (`BoutiqueStudioDB`) and confirm row counts + `.\scripts\check-database.ps1` pass cleanly.

---

## 4. Incident Response & Account/Key Revocation Playbooks

### Playbook A: Compromised Staff Account or Laptop

1. **Immediate Session & Access Kill:** Log into `/admin` as `SUPER_ADMIN` → **Staff & Roles** → click **Revoke Sessions** and **Deactivate** for that user (`PATCH /api/admin/staff`). Or in SSMS immediately:
   ```sql
   BEGIN TRANSACTION;
   UPDATE dbo.Users SET Status = 'DEACTIVATED', UpdatedAtUtc = SYSUTCDATETIME() WHERE UserId = @TargetUserId;
   UPDATE dbo.StaffProfiles SET IsActive = 0, UpdatedAtUtc = SYSUTCDATETIME() WHERE UserId = @TargetUserId;
   UPDATE dbo.Sessions SET RevokedAtUtc = SYSUTCDATETIME() WHERE UserId = @TargetUserId AND RevokedAtUtc IS NULL;
   COMMIT TRANSACTION;
   ```
2. **Audit Review:** Query `dbo.AuditLogs` (`ActorUserId = @TargetUserId` or recent `IpAddress`) via **Audit Logs** tab or SSMS to trace every action performed during the exposure window.
3. **Credential Reset:** Reset staff password & wipe/re-enroll MFA (`DELETE /api/admin/auth/mfa`) before re-enabling access.

### Playbook B: Suspected Secret Leak (`.env` / Key Exposure)

1. Identify which keys were exposed (never commit secrets — verify with `git log -S` / `git ls-files .env*`).
2. Rotate secrets immediately by impact scope:
   - `DB_PASSWORD` → update `[boutique_app]` password on SQL Server + restart app.
   - `RAZORPAY_KEY_SECRET` & `RAZORPAY_WEBHOOK_SECRET` → regenerate in Razorpay Dashboard + update server env simultaneously.
   - `SESSION_SIGNING_SECRET`, `OTP_HMAC_SECRET`, `MFA_ENCRYPTION_KEY` → regenerate `64`-char hex keys (`crypto.randomBytes(32).toString('hex')`); force-revoke all active `dbo.Sessions` (`UPDATE dbo.Sessions SET RevokedAtUtc = SYSUTCDATETIME() WHERE RevokedAtUtc IS NULL`) and plan MFA re-enrollment (`MfaEnabled = 0, MfaSecretEncrypted = NULL` if `MFA_ENCRYPTION_KEY` changed).

### Playbook C: Suspect Attachment Uploaded to Design Studio

1. Locate attachment row in `dbo.DesignAttachments`.
2. Immediately set `ScanStatus = 'QUARANTINED'` in SSMS — `/api/files/private/[id]` immediately refuses all downloads with `403 QUARANTINED`.
3. Inspect/remove the corresponding file from `storage/private/<StorageKey>`.

---

## 5. Pre-Launch Security & Operations Checklist

Verify every box below before opening public traffic:

- [ ] `NODE_ENV=production` and `APP_URL=https://<live-domain>` configured in host secret manager.
- [ ] `SESSION_SIGNING_SECRET`, `OTP_HMAC_SECRET`, `MFA_ENCRYPTION_KEY` set to unique `>= 64`-char hex random secrets (no `dev-only-*`).
- [ ] `ALLOW_DEV_OTP_CONSOLE=false` set explicitly.
- [ ] Initial `SUPER_ADMIN` bootstrapped via `npm run db:seed-admin`, `ADMIN_BOOTSTRAP_*` cleared from disk/env, and TOTP MFA enrolled cleanly.
- [ ] `REQUIRE_PRIVILEGED_MFA=true` enabled so `SUPER_ADMIN`, `MANAGER`, and `ACCOUNTANT` accounts enforce TOTP.
- [ ] SQL Server TLS certificate valid and `DB_TRUST_SERVER_CERT=false` configured for remote SQL Server.
- [ ] SQL runtime user uses least-privilege `[boutique_app]` (`01_create_app_login.sql`), never `sa`.
- [ ] Reverse proxy strips/overwrites client-forged `X-Forwarded-For` / `X-Real-IP` headers cleanly before forwarding to Next.js.
- [ ] Razorpay live keys (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) configured and webhook endpoint `POST /api/webhooks/razorpay` verified with Razorpay Dashboard.
- [ ] Real SMS OTP (`dispatchOtpMessage`) and Email/WhatsApp adapters implemented and verified end-to-end (do **not** rely on stubs in production!).
- [ ] Storage strategy verified: either persistent backed-up volumes mounted on `storage/private` + `public/images/uploads`, OR real S3/Cloudinary adapter implemented in `storage.ts`.
- [ ] Daily checksummed SQL full backups (`backup_database.sql`) + transaction log backups + test restore drill completed.
- [ ] `.\Deploy-Production.ps1 -StrictProductionEnv` passes with zero failures (`format:check`, `typecheck`, `lint`, `37` Vitest tests, `next build`, and `verify-deployment.ps1`).
