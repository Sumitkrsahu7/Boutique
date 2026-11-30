# Comprehensive Security Audit (`audit/SECURITY_AUDIT.md`)

**Methodology:** OWASP Top 10 (2021), OWASP ASVS v4.0, OWASP API Security Top 10 (2023).  
**Scope:** Customer & Admin authentication, session management, 5-role × 31-permission RBAC, all `47` API route handlers, SQL Server security, Razorpay payment security, file uploads & private storage, CSRF/CORS/headers, and secrets/environment management.

---

## 1. Authentication & Session Management Assessment

### 1.1 Customer Passwordless OTP (`src/app/api/v1/auth/*`, `src/database/repositories/auth.repository.ts`)
- **Cryptographic Strength (Positive):** `generateNumericOtp(6)` (`crypto.ts:12-16`) uses `crypto.randomInt`, and `hmacOtpCode` (`crypto.ts:18-24`) hashes `purpose:identifier:code` with `OTP_HMAC_SECRET`. Verification (`verifyOtpChallenge`, `auth.repository.ts:73-128`) runs in a `SERIALIZABLE` transaction with `UPDLOCK, HOLDLOCK`, checks `ConsumedAtUtc`, `ExpiresAtUtc` (5 min), and `Attempts >= MaxAttempts` (5), and uses `constantTimeEqualHex`.
- **Defects Identified:**
  1. **Pre-Account Takeover & Email Enumeration (`AUD-005`, HIGH):** `findOrCreateCustomerAccount` (`auth.repository.ts:141-181`) accepts an optional unverified `email` during `MOBILE` registration (`EmailVerified = 0`), then later matches `u.MobileE164 = @Identifier OR u.Email = @Identifier` without checking `EmailVerified = 1`. An attacker registering by mobile with a victim's email retains mobile OTP access to the account after the victim later signs in with Email OTP. Furthermore, collisions against `UX_Users_Email` leak existence via raw `(err as Error).message` at `otp/verify/route.ts:99`.
  2. **OTP Cooldown Race & Purpose Confusion (`AUD-024`, MEDIUM):** `requestOtpChallenge` (`auth.repository.ts:22-61`) checks `ResendCooldownUntilUtc` with an unlocked `SELECT` before `INSERT`, allowing parallel requests to bypass the 60s cooldown, and keys cooldown per `(Identifier, Purpose)` rather than `Identifier`. In `otp/verify/route.ts`, all 4 `purpose` values (`LOGIN_OTP`, `REGISTER_OTP`, `EMAIL_VERIFY`, `ACCOUNT_RECOVERY`) execute `findOrCreateCustomerAccount` and mint a full session.
  3. **Missing Per-Identifier Verify Rate Limit (`AUD-025`, MEDIUM):** `POST /api/v1/auth/otp/verify` only rate-limits by IP (`otp-verify:${ip}`), though per-challenge `MaxAttempts = 5` limits guessing on a single challenge.

### 1.2 Admin Password + TOTP MFA (`src/app/api/admin/auth/*`, `src/backend/auth/*`)
- **Cryptographic Strength (Positive):** Staff passwords use `crypto.scryptSync` (`N=16384, r=8, p=1`, 16-byte random salt). TOTP secrets (`crypto.ts:57-133`) use 20-byte random Base32 secrets encrypted at rest with AES-256-GCM (`iv.tag.ciphertext`). `getAdminSession()` (`session.ts:196-198`) rejects sessions where `MfaEnabled && !MfaVerified`.
- **Defects Identified:**
  1. **Unthrottled TOTP Verification & Immediate Secret Overwrite (`AUD-007`, HIGH):** `PUT /api/admin/auth/mfa` (`mfa/route.ts:80-130`) has zero rate limiting or attempt counter against 6-digit TOTP guessing, and `POST /api/admin/auth/mfa` (`mfa/route.ts:43-59`) immediately overwrites `MfaSecretEncrypted` without verifying password or existing TOTP—even when `MfaEnabled = 1`.
  2. **TOTP Replay Within 90s Window (`AUD-022`, MEDIUM):** `verifyTotpCode` (`crypto.ts:97-112`) accepts `windowSteps = 1` (-30s, 0, +30s) without storing the last consumed step.
  3. **Timing Oracle, Lockout Race & Pre-Password Enumeration (`AUD-021`, MEDIUM):** `authenticateStaffLogin` (`auth.repository.ts:258-308`) skips `scrypt` for missing/inactive accounts (timing difference), reads `FailedLoginAttempts` outside a transaction (parallel failures overwrite each other), and returns `423 ACCOUNT_LOCKED` or `401 MFA_REQUIRED` before validating credentials/MFA uniformly.
  4. **`REQUIRE_PRIVILEGED_MFA` Defaults `"false"` (`AUD-019`, HIGH):** Production validation in `env.ts:56-73` does not require `REQUIRE_PRIVILEGED_MFA="true"`, and `DESIGNER`/`TAILOR` (who view customer measurements and private design sketches) are excluded from `PRIVILEGED_MFA_ROLES` (`guards.ts:17`).
  5. **Customer Elevation via `seed-admin.ts` (`AUD-020`, HIGH):** `seed-admin.ts:39-75` queries `Users` by `Email` without `UserType = 'STAFF'`, capable of granting `SUPER_ADMIN` to an existing customer account.

### 1.3 Session Management (`src/backend/auth/session.ts`)
- Opaque 32-byte tokens stored as SHA-256 digests (`dbo.Sessions`), checked against `RevokedAtUtc IS NULL` and `ExpiresAtUtc > SYSUTCDATETIME()`. Customer (14 days) and Admin (12 hours) use separate `SessionScope` values and separate cookies.
- **Gaps (`AUD-023`, MEDIUM):** Cookies lack the `__Host-` prefix; neither login revokes pre-existing session cookies or enforces concurrent session caps; `rotateOwnStaffPasswordAdmin` (`admin.repository.ts:716-723`) revokes *other* sessions without rotating the active session's `TokenHash`.

---

## 2. Authorization & RBAC Assessment

### 2.1 Seeded Roles (`database/seeds/001_seed_core_data.sql`)
1. `SUPER_ADMIN` (all `31` permissions)
2. `MANAGER` (`25` permissions — excludes `measurements.verify`, `refunds.approve`, `staff.manage`, `roles.manage`, `settings.manage`, `audit_logs.read`)
3. `DESIGNER` (`16` permissions — orders, production assign, customers read, measurements r/w/verify, design studio, quotations, appointments, products/inventory read)
4. `TAILOR` (`6` permissions — `dashboard.view`, `orders.read`, `orders.update_status`, `measurements.read`, `design_requests.read`, `inventory.read`)
5. `ACCOUNTANT` (`13` permissions — dashboard, orders read/update_status, customers read, quotations read, products/inventory read, payments read/record_offline, refunds request/approve, reports read, audit_logs read)

### 2.2 Role vs. Permission Enforcement Matrix & Gaps

| Capability Area | `SUPER_ADMIN` | `MANAGER` | `DESIGNER` | `TAILOR` | `ACCOUNTANT` | Audit Status |
|---|---|---|---|---|---|---|
| **Dashboard KPIs & Widgets** | Full | Full | Leaks Payments/Customers | Leaks Payments/Customers/Apts | Full | **FAIL (`AUD-008`)** |
| **Orders List** | All | All | All | Scoped to assigned | All | OK |
| **Order Status Transitions** | Any -> Any | Any -> Any | Any -> Any (unscoped) | **Unscoped: can cancel/refund/pickup ANY order** | **Can cancel/pickup ANY order** | **FAIL (`AUD-003`)** |
| **Production Assignments** | Full | Full | Full | Own status update only | Own status update only | Runtime 500 on GET (`AUD-010`) |
| **Pickup Verification & Offline Pay** | Yes | Yes | No | No | No | Missing order status guard & rate limit (`AUD-003`, `AUD-025`) |
| **Catalog & Meta (`coupons`, `cms`)** | Full | Full | `GET catalog-meta` leaks Coupons/CMS | No | `GET catalog-meta` leaks Coupons/CMS | **FAIL (`AUD-008`)** |
| **Refunds Approval** | Yes | View only | No | No | Yes | Broken TX/partial logic (`AUD-011`) |
| **Staff Governance & MFA Reset** | Full (self-demote & last-SA protected) | Blocked from `staff.manage` | No | No | No | Self-`RESET_PASSWORD` & `ACCOUNTANT` edge case (`AUD-026`) |
| **Private Attachments (`/api/files/private/[id]`)** | Yes | Yes | Yes | Yes (all requests) | No | Allows `PENDING` scan (`AUD-045`) |

### 2.3 IDOR / BOLA Testing Results
- **Confirmed IDOR (`AUD-009`, HIGH):** `createDesignRequest` (`studio.repository.ts:41`) and `checkoutCartAtomic` (`commerce.repository.ts:464`) accept `measurementProfileId` from the customer payload and persist it on `dbo.DesignRequests` / `dbo.OrderItems` **without verifying `CustomerProfileId` ownership**.
- **Confirmed Staff-Tier IDOR (`AUD-003`, CRITICAL):** `POST /api/admin/orders/[id]/status` does not verify `ProductionAssignments` for `TAILOR`, letting any `TAILOR` mutate any customer order ID.
- **Confirmed Securely Scoped:** `GET/POST /api/v1/orders/[id]`, `/api/v1/orders/[id]/cancel`, `/api/v1/design-requests/[id]`, `/api/v1/design-requests/[id]/attachments`, `/api/v1/account/measurements/[id]`, `/api/v1/quotations/[id]/decision`, `/api/v1/payments/create-order`, `/api/v1/payments/verify`, and `/api/files/private/[id]` all scope queries by `auth.session.customerProfileId` or owner/staff checks.

---

## 3. API Security & Rate Limiting Assessment

Complete 47-route audit details are maintained in Section 3 of `MASTER_FINDINGS_REGISTER.md` (`AUD-003`–`AUD-045`). Systemic API weaknesses:
1. **Global IP Rate-Limit Collapse / Spoofing (`AUD-006`, HIGH):** `resolveClientIp` (`guards.ts:116-165`) reads `req.ip` (always `null` on Next.js 16 Node server), collapsing all clients to `127.0.0.1` when `TRUSTED_PROXY_HEADERS="false"` or blindly trusting `X-Forwarded-For` when `"true"`.
2. **Sparse Rate Limiting (`AUD-025`, MEDIUM):** Only `admin/auth/login`, `admin/auth/password`, `v1/auth/otp/request`, `v1/auth/otp/verify`, and `v1/design-requests/[id]/attachments` invoke `enforceSharedRateLimit`. `pickup/verify`, `admin/auth/mfa`, `checkout/cart`, `payments/create-order`, and public endpoints lack rate limits.
3. **Unvalidated Query / Body Parameters (`AUD-033`, MEDIUM):** `Number(param)` without `Number.isInteger` causes unhandled `500` errors on `/api/v1/products`, `/api/admin/orders`, `/api/admin/design-requests`, `/api/v1/notifications` (`PATCH`), and date inputs on `/api/admin/reports`, `/api/v1/appointments`, `/api/v1/design-requests`, `/api/admin/production`.
4. **Raw Error Exposure (`AUD-033`, MEDIUM):** `(err as Error).message` returned directly to clients in `otp/verify/route.ts:99`, `attachments/route.ts:78`, and `admin/products/route.ts:448`.

---

## 4. SQL Server Security

- **SQL Injection:** **None detected.** All queries across all 47 routes and 7 repositories use parameterized `mssql` `.input(...)` bindings; `listPublishedProducts` whitelists `ORDER BY` via strict ternary (`storefront.repository.ts:195-202`).
- **Immutability Failure (`AUD-001`, CRITICAL):** `01_create_app_login.sql:48-51` grants `db_datareader` and `db_datawriter` globally to `boutique_app` without `DENY UPDATE, DELETE` on append-only tables (`dbo.AuditLogs`, `dbo.OrderStatusHistory`, `dbo.StockMovements`, `dbo.PaymentWebhookEvents`, `dbo.SchemaMigrations`). Also grants `VIEW DEFINITION` unnecessarily.
- **TLS Gaps (`AUD-019`, HIGH):** `env.ts:64-69` blocks `DB_TRUST_SERVER_CERT="true"` on remote hosts in production, **but does not enforce `DB_ENCRYPT="true"`**. `src/database/scripts/migrate.ts:46-47` defaults `DB_TRUST_SERVER_CERT` to `"true"` even in production.

---

## 5. Razorpay Payment Security

- **Signature & Paise Primitives (Strong):** `src/backend/integrations/razorpay.ts` uses `crypto.timingSafeEqual` for both payment (`40-57`) and webhook (`89-101`) HMAC-SHA256 verification, and `validateRazorpayCapturedPayment` (`59-87`) validates positive integer paise and `"INR"` currency. Server recalculates payable totals from DB prices.
- **Workflow & Concurrency Flaws:**
  - **Overpayment & Negative Balance (`AUD-004`, CRITICAL):** Multiple open `Payments` rows can be created and captured concurrently (`PaidAmount = PaidAmount + @Amt` has no upper-bound check in SQL or DB `CHECK` constraint), driving `RemainingBalance` negative.
  - **Terminal Order Payments (`AUD-004`, CRITICAL):** `createPaymentOrderForCustomer` and `verifyAndCaptureRazorpayPayment` never reject `CANCELLED`, `REFUNDED`, `COMPLETED`, or `ON_HOLD` orders.
  - **Broken Refund Execution (`AUD-011`, HIGH):** No refund-creation API; `createRazorpayRefund` runs inside `SERIALIZABLE` DB tx; partial refunds mark entire order `REFUNDED` without updating `PaidAmount`.
  - **Idempotency & Orphaned Rows (`AUD-012`, HIGH):** Global `UNIQUE` `IdempotencyKey`, orphaned checkout `Payments` rows, and unchecked row reuse.
  - **Webhook Gaps (`AUD-013`, HIGH):** Ignores `payment.failed` & `refund.*`; allows capture during `CANCELLATION_REQUESTED`/`REFUND_PENDING`; misses `OrderStatusHistory`; marks missing-order events `PROCESSED`; stores unredacted PII payload JSON.
  - **External HTTP in TX (`AUD-028`, MEDIUM):** `createRazorpayOrder` executes inside `SERIALIZABLE` tx holding `UPDLOCK, HOLDLOCK` on `dbo.Orders`.

---

## 6. File Upload & Private Storage Security

- **Positive Controls:** Raster uploads (`JPEG`, `PNG`, `WEBP`) are verified by magic bytes (`storage.ts:10-43`), re-encoded via `sharp` to WebP (stripping EXIF/GPS and neutralizing polyglots), stored outside `public/` under UUID filenames (`storage/private/`), and protected against path traversal (`path.resolve` prefix check + regex on `storageKey`).
- **Defects:**
  - **Raw PDF Storage & `inline` Serving (`AUD-017`, HIGH):** PDF check only inspects the 5-byte `%PDF-` header, writes raw bytes to disk without checking `%%EOF` or active PDF tags (`/JavaScript`, `/OpenAction`, `/Launch`), and streams with `Content-Disposition: inline`.
  - **Decompression Bomb & Memory Buffering (`AUD-018`, HIGH):** `sharp()` lacks strict `limitInputPixels` / `animated: false`, `savePublicProductImageVariants` decodes the image 3 times, and `req.formData()` buffers unbounded bodies before checking `file.size`.
  - **Orphan Files & Pending Scans (`AUD-045`, LOW):** Disk writes precede DB inserts; `files/private/[id]` allows `ScanStatus = 'PENDING'`.

---

## 7. CSRF, CORS, Security Headers & Secrets

- **Headers (`src/proxy.ts:71-110`):** Sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, and production `Strict-Transport-Security`. No wildcard CORS headers are emitted.
- **Gaps (`AUD-027`, MEDIUM):**
  1. `isCrossSiteApiMutation` (`proxy.ts:14-55`) skips validation when `Origin` is omitted and `Sec-Fetch-Site !== "cross-site"`, and trusts `x-forwarded-host`/`host` without checking `TRUSTED_PROXY_IPS`.
  2. CSP (`proxy.ts:85-96`) includes `'unsafe-inline'` in `script-src`, wildcards `*.amazonaws.com`, omits `object-src 'none'`, and may block custom `PUBLIC_MEDIA_CDN_URL`.
  3. `PRIVATE_NOINDEX_PREFIXES` (`proxy.ts:57-69`) omits `/api/v1/auth`, `/api/v1/quotations`, `/api/v1/reviews`, and `/api/health`, leaving customer PII in `GET /api/v1/auth/me` without `Cache-Control: private, no-store, max-age=0`.
  4. `BOUTIQUE_LOCALE` cookie (`proxy.ts:137-141`) omits `secure: true` in production.
- **Secrets (`AUD-019`, `AUD-051`):** No hardcoded production secrets or `NEXT_PUBLIC_*` secret leaks found (`logger.ts` redacts sensitive keys cleanly). However, `env.ts` accepts any 1-character non-`dev-only-` secret in production, leaves `SESSION_SIGNING_SECRET` and `NEXT_PUBLIC_RAZORPAY_KEY_ID` unused, and fails to enforce `DB_ENCRYPT=true` or `REQUIRE_PRIVILEGED_MFA=true` in production.

---

## 8. OWASP Top 10 (2021) Mapping

| OWASP Category | Audit Status | Mapped Findings |
|---|---|---|
| **A01 Broken Access Control** | **FAIL** | `AUD-003`, `AUD-008`, `AUD-009`, `AUD-026`, `AUD-027` |
| **A02 Cryptographic Failures** | **PARTIAL** | `AUD-019`, `AUD-051` (DB TLS/secret length gaps; primitives strong) |
| **A03 Injection** | **PASS / MINOR** | Zero SQLi; Stored XSS via `meetingJoinUrl` (`AUD-016`); `LIKE` wildcards (`AUD-044`) |
| **A04 Insecure Design** | **FAIL** | `AUD-002`, `AUD-004`, `AUD-005`, `AUD-011`, `AUD-012`, `AUD-013`, `AUD-014`, `AUD-029` |
| **A05 Security Misconfiguration** | **FAIL** | `AUD-001`, `AUD-006`, `AUD-019`, `AUD-027`, `AUD-040` |
| **A06 Vulnerable & Outdated Components** | **NOT ASSESSED** | `npm audit` requires network access (sandboxed offline) |
| **A07 Identification & Authentication Failures** | **FAIL** | `AUD-005`, `AUD-007`, `AUD-020`, `AUD-021`, `AUD-022`, `AUD-023`, `AUD-024`, `AUD-025` |
| **A08 Software & Data Integrity Failures** | **FAIL** | `AUD-001`, `AUD-013`, `AUD-017` |
| **A09 Security Logging & Monitoring Failures** | **PARTIAL** | `AUD-001`, `AUD-042` (strong redaction in `logger.ts`, missing audit events & DB immutability) |
| **A10 SSRF** | **PASS** | No user-controlled server-side URL fetching (`razorpay` SDK targets fixed Razorpay API) |
