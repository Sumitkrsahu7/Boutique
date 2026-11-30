# Executive Summary — Boutique Studio Platform Audit

**Audit Date:** 2026-11-30  
**Scope:** Complete read-only technical audit of `boutique-studio-platform` (`d:\GovindUncle`) covering security, authentication/RBAC, all `47` API route handlers, `21` App Router pages, SQL Server (`63` tables, `3` views, `5` stored procedures), Razorpay payment flows, frontend UI/UX, WCAG 2.2 AA accessibility, SEO, performance, testing, and production readiness.  
**Rule Compliance:** Strictly read-only inspection; zero application source files, database objects, environment files, or Git state were modified.

---

## 1. Overall Assessment & Verdict

**Verdict: `NOT READY FOR PRODUCTION`** *(Critical and High-severity security, financial-integrity, concurrency, and operational blockers must be resolved before accepting real customer orders, payments, or personal data.)*

The platform has a **strong architectural foundation**:
- Clean Next.js 16 App Router separation with verified bundle isolation between customer storefront (`src/frontend/`, `src/app/(storefront)/`) and staff admin (`src/admin/`, `src/app/(admin)/`).
- Zero SQL injection vectors across all repositories and API routes (100% parameterized `.input(...)` queries via `mssql`).
- Solid cryptographic primitives (`scrypt` password hashing, AES-256-GCM TOTP secret encryption, HMAC-SHA256 OTP and Razorpay signature checks with `crypto.timingSafeEqual`, and exact integer-paise `bigint` money math in `src/shared/utils/money.ts`).
- Honest integration readiness reporting (`src/backend/integrations/status.ts`).

However, deep execution-path tracing uncovered **4 Critical**, **16 High**, **21 Medium**, **10 Low** findings, and **4 Informational** observations (**55** total register entries). Several critical business workflows—order state transitions, payment concurrency/refunds, inventory reservation expiry, appointment capacity management, OTP account binding, and SQL audit-log immutability—have significant flaws that expose the business to financial loss, unauthorized actions, stock exhaustion, or data leakage.

---

## 2. Verified Architecture Inventory

| Component | Verified Count / Status | Primary Location(s) |
|---|---|---|
| **Files under `src/`** | `125` TypeScript/TSX/CSS/SVG files | `src/` |
| **App Router Pages** | `21` (`19` localized storefront + `2` admin) | `src/app/(storefront)/[locale]/`, `src/app/(admin)/` |
| **API Route Handlers** | `47` (`3` core/webhook/file + `22` `/api/v1/*` + `22` `/api/admin/*`) | `src/app/api/` |
| **SQL Server Migrations & Seeds** | `4` migrations, `2` rollbacks, `2` seeds, `2` setup, `2` backup/restore, `1` query script | `database/` |
| **Database Objects** | `63` tables, `3` views, `5` stored procedures, `34` explicit nonclustered indexes (`133` total w/ constraints), `440` constraints, `0` triggers | `database/migrations/001`–`004` |
| **Automation & Tests** | `8` scripts (`scripts/`), `2` root PS1 runners, `6` Vitest test files | `scripts/`, `tests/` |
| **Static Verification (Run)** | `typecheck` PASS, `lint` PASS, `format:check` PASS, `test:unit` PASS (`20/20`), `test:security` PASS (`16/16`) | Safe non-DB checks |
| **DB Integration Tests** | **NOT EXECUTED** (skips without `DB_PASSWORD`; mutates test records on live SQL Server) | `tests/integration/` |

---

## 3. Critical & High-Priority Risks Summary

### Critical Findings (`4`)
1. **`AUD-001` — Mutable Audit Logs at SQL Permission Layer:** `database/setup/01_create_app_login.sql` grants `db_datawriter` to `boutique_app` with zero `DENY` rules or triggers, allowing any compromised app session or code bug to `UPDATE`/`DELETE` `dbo.AuditLogs`, `OrderStatusHistory`, `StockMovements`, and `PaymentWebhookEvents`.
2. **`AUD-002` — Permanent Stock Lockup (No Reservation Expiry Release):** `checkoutCartAtomic` sets a 30-minute `ExpiresAtUtc` on `dbo.MaterialReservations`, but nothing in SQL Server or Node.js ever expires or releases abandoned checkouts—permanently exhausting `AvailableQuantity`.
3. **`AUD-003` — Broken Order State Machine & Tailor Privilege Bypass:** `POST /api/admin/orders/[id]/status` and `verifyAndConfirmPickup` perform zero state-transition or payment checks and do not scope `TAILOR` to assigned orders. Any `TAILOR` can mark an unpaid (`AWAITING_ADVANCE`) or `CANCELLED` order as `READY_FOR_PICKUP`, `CANCELLED`, or `REFUNDED`, and generate valid pickup codes.
4. **`AUD-004` — Overpayment & Terminal-Order Payment Capture:** Multiple parallel payment orders can be created and captured for the same order (`PaidAmount > TotalAmount`, driving `RemainingBalance` negative), and `create-order`/`verify` do not block `CANCELLED`, `REFUNDED`, `COMPLETED`, or `ON_HOLD` orders.

### High-Priority Findings (`16` — Top Highlights)
- **Authentication & Rate Limiting (`AUD-005`, `AUD-006`, `AUD-007`, `AUD-020`):**
  - Pre-account takeover and email enumeration in `POST /api/v1/auth/otp/verify` via unverified email binding during `MOBILE` registration.
  - Broken IP extraction (`NextRequest.ip` is `null` in Next.js 16 Node runtime): default `TRUSTED_PROXY_HEADERS="false"` collapses **all global users** onto `127.0.0.1` rate-limit buckets; `"true"` trusts `X-Forwarded-For` unconditionally because `!normalizedRemote` bypasses `TRUSTED_PROXY_IPS`.
  - Unthrottled 6-digit TOTP brute force on `PUT /api/admin/auth/mfa` and passwordless overwrite of `MfaSecretEncrypted` on `POST`.
  - `seed-admin.ts` matches by `Email` without `UserType = 'STAFF'`, risking elevation of a customer account.
- **Authorization & IDOR (`AUD-008`, `AUD-009`):**
  - `GET /api/admin/dashboard` exposes customer PII (`Email`, `MobileE164`), payments, and revenue to `TAILOR`/`DESIGNER`; `GET /api/admin/catalog-meta` exposes `Coupons`, `Reviews`, and `ContentPages` via `products.read`.
  - Cross-customer `measurementProfileId` IDOR in `createDesignRequest` and `checkoutCartAtomic`.
- **Runtime Defect (`AUD-010`):** `GET /api/admin/production` queries non-existent `oi.TitleSnapshotEn` (`dbo.OrderItems.TitleEn`), crashing the Production tab with SQL 500.
- **Payments, Refunds, GST & Appointments (`AUD-011`–`AUD-015`):**
  - Broken refund flow (no refund-creation endpoint, Razorpay API called inside `SERIALIZABLE` DB tx, partial refunds mark full order `REFUNDED` without updating `PaidAmount`).
  - Global `IdempotencyKey` cross-user collisions and orphaned checkout `Payments` rows.
  - Razorpay webhook ignores `payment.failed` and `refund.*`, misses `OrderStatusHistory`, and allows capture on `CANCELLATION_REQUESTED`/`REFUND_PENDING`.
  - GST/discount calculation mismatch across cart vs. studio quotations.
  - Admin appointment cancellation bypasses `sp_CancelAppointmentSlot`, leaking slot capacity.
- **XSS, File Uploads & Prod Config (`AUD-016`–`AUD-019`):**
  - `javascript:`/`data:` URLs accepted in `meetingJoinUrl` and rendered directly in `<a href>`.
  - Weak 5-byte `%PDF-` check with raw `inline` PDF serving, unbounded `sharp()` decompression/3x decoding, `formData()` buffered before size checks, `REQUIRE_PRIVILEGED_MFA` defaulting to `"false"` in production, and `DB_ENCRYPT=false` unblocked in production.

---

## 4. Production Readiness Snapshot by Domain

| Domain | Status | Key Blocker / Summary |
|---|---|---|
| **Security & Auth** | **Blocked** | `AUD-001`, `AUD-003`, `AUD-005`–`AUD-009`, `AUD-016`–`AUD-020` |
| **Payment Reliability** | **Blocked** | `AUD-004`, `AUD-011`–`AUD-014`, `AUD-028` |
| **Functional & Data Integrity** | **Blocked** | `AUD-002`, `AUD-003`, `AUD-010`, `AUD-015`, `AUD-029`–`AUD-035` |
| **Infrastructure & Ops** | **Blocked** | External SMS/Email/WhatsApp/S3 adapters are stubs; Windows-only PS1 scripts; `public/images/uploads` not gitignored; no process supervisor or automated backups (`AUD-040`) |
| **Performance** | **Needs Work** | Forced dynamic rendering on all pages, uncached catalog queries, broken `content-pages` tag, 7-fetch `/account` waterfall (`AUD-037`) |
| **UI/UX & Accessibility** | **Needs Work** | Missing `error.tsx`/`loading.tsx`, swallowed `fetch` errors, contrast failures, unlabeled inputs, mobile drawer focus trap missing (`AUD-036`, `AUD-039`) |
| **SEO** | **Needs Work** | Sitemap truncated at 24 products, inherited homepage canonical on `/account`/`/checkout`, missing page descriptions/OG tags (`AUD-038`) |
| **Automated Testing** | **Insufficient** | Zero HTTP route/proxy/component/E2E/payment-flow tests; DB tests skipped without local SQL password (`AUD-041`) |

---

## 5. Recommended Next Steps

1. **Immediate Halt on Production Launch:** Do not deploy with real customer traffic or live Razorpay keys until **Phase A (Critical)** and **Phase B (High)** items in [`MASTER_FINDINGS_REGISTER.md`](./MASTER_FINDINGS_REGISTER.md) are fixed and verified.
2. **Database & Payment Hardening First:** Enforce `DENY UPDATE, DELETE ON dbo.AuditLogs`, implement order state machine + reservation expiry cleanup, decouple Razorpay HTTP calls from `SERIALIZABLE` transactions, and add overpayment/refund/GST fixes.
3. **Auth, Proxy & RBAC Fixes:** Fix `resolveClientIp` & `proxy.ts` host validation, remove unverified email pre-takeover, throttle MFA verification, and scope `dashboard`, `catalog-meta`, and `orders/[id]/status`.
4. **Operational Readiness:** Implement live OTP/Email providers (since production disables `ALLOW_DEV_OTP_CONSOLE`), add cloud media storage or persistent volume + backup automation, and build HTTP/E2E/concurrency test coverage.
