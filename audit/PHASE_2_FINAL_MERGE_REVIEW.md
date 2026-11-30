# Phase 2 Final Merge Review (`main` .. `feature/backend-reliability-hardening`)

**Review Date:** 2026-11-30  
**Repository:** `d:\GovindUncle` (`Sumitkrsahu7/Boutique`)  
**Base (`main`):** `8849c1d`  
**Reviewed Branch (`feature/backend-reliability-hardening`):** Phase 2 (`4c0030b`) + Phase 2.1 pre-merge remediation (see [`PHASE_2_1_REMEDIATION_REPORT.md`](file:///d:/GovindUncle/audit/PHASE_2_1_REMEDIATION_REPORT.md))  
**Review Mode:** Initial Read-Only Audit + Post-Phase-2.1 Verification Update

---

## 1. Executive Summary

Across `main` (`8849c1d`) to `feature/backend-reliability-hardening`, Phase 2 delivered core backend reliability, deadlock-prevention, payment/webhook reconciliation, inventory locking, and observability improvements (`db` migration `006`, `tx.ts`, `commerce.repository.ts`, `webhooks/razorpay/route.ts`, `admin/refunds/route.ts`, `admin/reconciliations/route.ts`, `internal/jobs/maintenance/route.ts`), alongside local dev HMR loop fixes (`Start-Local.ps1`), Render SSR fallback (`getSafeAppUrl`), and `docs/` untracking (`4c0030b`).

All seven findings identified during the initial read-only review (`REVIEW-001` through `REVIEW-007`) were resolved in Phase 2.1 and re-verified across `BoutiqueStudioDB_Test` (`25/25` SQL integration tests), `39/39` unit specs, `19/19` security specs, `format:check`, `typecheck`, `lint`, `job:maintenance`, and `next build`.

### **Final Merge Verdict: `READY TO MERGE`**
*(Code, tests, rollback guards, and attribution resolved in Phase 2.1; target runtime DBs `db83994` / `BoutiqueStudioDB` still require pending migrations prior to live traffic.)*

---

## 2. Deleted Documentation Review (`docs/` — 18 Tracked Files Deleted from Git in `4c0030b`)

In commit `4c0030b`, `git rm -r --cached docs` + `.gitignore` removed all 18 files under `docs/` from Git tracking while leaving local copies intact at `D:\GovindUncle\docs\`. **Merging this branch into `main` will delete `docs/` from `main` on GitHub and all fresh clones / deployments.** Note also [`docs/README.md`](file:///d:/GovindUncle/docs/README.md) confirms `src/` and `tests/` have zero runtime or build dependencies on `docs/`.

| Deleted File (Size) | Covered Information | Exists Elsewhere? | Deletion Intentional? | Recommendation |
|---|---|---|---|---|
| `docs/IMAGE_LICENSES.md` (5.6 KB) | Provenance & Pexels commercial license IDs for all 34 WebP editorial/catalog assets (`public/images/*`) | **No** *(not in `audit/`, `.readme`, or `LOCAL_STARTUP_GUIDE.md`)* | Collateral from `docs/` untracking | **Restore / Preserve in Git** (move to root `IMAGE_LICENSES.md` or restore in `docs/`) for IP/license compliance |
| `docs/database/02-database-erd-and-schema.md` (43.1 KB) | Full column-level SQL schema & Mermaid ERDs across 62 baseline tables | **Partial** *(raw DDL in `001`–`006`, but no visual ERD)* | Yes (user requested `docs/` out of Git) | Consolidate ERD or keep untracked locally if repo privacy preferred; note schema `005`/`006` updates aren't reflected in it |
| `docs/ADMIN-PANEL-AND-SUPER-ADMIN-GUIDE.md` (27.3 KB) | Admin portal modules, 5-role x 31-permission RBAC matrix, Super Admin recovery | **Partial** *(code/audit covers RBAC)* | Yes | Keep local or move RBAC/Super Admin recovery summary into `audit/BACKEND_OPERATIONS_AND_RECOVERY_RUNBOOK.md` |
| `docs/SYSTEM-DOCUMENTATION.md` (38.4 KB) | System overview, 47-endpoint API list, workflow summary | **Partial** *(pre-Phase 2; `audit/` & `.readme` supersede metrics)* | Yes | Permanently omit from repo or keep locally only |
| `docs/ENVIRONMENT-AND-CREDENTIALS-REFERENCE.md` (17.5 KB) | Env var inventory, secret rotation guide | **Yes** *(largely covered in `.env.example`, `env.ts`, `LOCAL_STARTUP_GUIDE.md`)* | Yes | Safe to leave untracked |
| `docs/DEVELOPMENT-AND-OPERATIONS-GUIDE.md` (15.2 KB) & `docs/DEVELOPMENT-AND-DEPLOYMENT.md` (9.8 KB) | Local PowerShell & hosting-independent deployment steps | **Partial** *(local steps moved to `LOCAL_STARTUP_GUIDE.md`; `Start-Local.ps1` + `runbook` exist)* | Yes | Note: `LOCAL_STARTUP_GUIDE.md` is also gitignored, leaving fresh GitHub clones with only `.env.example` & `audit/` |
| `docs/SECURITY-AND-BACKUP-GUIDE.md` (14.5 KB) | Auth controls overview, SQL backup/restore guide, incident playbooks | **Partial** *(`database/backup_restore/` scripts exist; Phase 2 runbook focuses on payments/jobs)* | Yes | Fold SQL backup/restore summary into `audit/BACKEND_OPERATIONS_AND_RECOVERY_RUNBOOK.md` or keep locally |
| `docs/api/04-api-and-workflows.md` (11.7 KB) & `08-api-documentation.md` (10.8 KB) | Pre-Phase-1/2 API contract drafts | **Partial / Stale** *(Phase 2 added `/api/admin/reconciliations`, `/api/internal/jobs/maintenance`)* | Yes | Safe to leave untracked (outdated vs codebase) |
| `docs/architecture/01-architecture-and-analysis.md` (14.9 KB) & `06-milestone-plan.md` (7.7 KB) | Original design & milestone breakdown | **Stale** *(historic build notes)* | Yes | Safe to remove from Git |
| `docs/database/07-ssms-and-database-guide.md` (5.7 KB), `docs/deployment/09-...md` (10.4 KB), `docs/security/03-...md` (6.0 KB), `05-...md` (7.8 KB), `docs/user-guides/10-admin-user-guide.md` (5.5 KB), `docs/README.md` (4.4 KB) | Supplemental milestone docs (`10-admin-user-guide.md` even lists obsolete role names `STORE_MANAGER`/`CASHIER`) | **Partial / Stale** | Yes | Safe to omit from Git |

---

## 3. Critical Backend Code Review

### Findings Summary

| ID | Severity | File & Lines | Finding Description | Impact |
|---|---|---|---|---|
| `REVIEW-001` | **HIGH** | [`src/app/api/admin/refunds/route.ts`](file:///d:/GovindUncle/src/app/api/admin/refunds/route.ts#L451-L599) | **`PATCH /api/admin/refunds` lacks concurrency locking & retries blindly if Razorpay lookup fails:** (1) `SELECT` on line 452 acquires no `PROCESSING` lock before `createRazorpayRefund` (line 571), allowing concurrent `RETRY_GATEWAY` requests to issue duplicate refunds. (2) Lines 509–514 swallow gateway read failures with `.catch(() => null)` / `.catch(() => [])`, treating a failed Razorpay check as "no refund exists" and executing `createRazorpayRefund` anyway. (3) Line 571 lacks `try/catch`, returning an unhandled `500` instead of `STUCK_REFUND`/`504` on timeout. | Duplicate Razorpay refund payouts or unhandled `500` during admin recovery. |
| `REVIEW-002` | **HIGH** | [`4c0030b`](file:///d:/GovindUncle/.gitignore#L49-L51) | **Merging `4c0030b` deletes `docs/` on `main`**, removing `docs/IMAGE_LICENSES.md` and `02-database-erd-and-schema.md` from remote repository history going forward. | Loss of tracked asset licensing attribution & ERD on `main`. |
| `REVIEW-003` | **MEDIUM** | [`src/app/api/health/route.ts`](file:///d:/GovindUncle/src/app/api/health/route.ts#L29-L48) | **`/api/health` queries wrong `JobName` & reconciliation `Status`:** Queries `JobName = 'RESERVATION_MAINTENANCE'` whereas [`commerce.repository.ts`](file:///d:/GovindUncle/src/database/repositories/commerce.repository.ts#L99) inserts `'RESERVATION_AND_PAYMENT_MAINTENANCE'`, so `maintenanceJob` always returns `null`. Also counts `Status IN ('OPEN', 'IN_PROGRESS')` instead of `('OPEN', 'UNDER_REVIEW')` (`CK_PRec_Status`). | Broken operational monitoring / false healthy silence on `UNDER_REVIEW` anomalies. |
| `REVIEW-004` | **MEDIUM** | [`src/app/api/admin/refunds/route.ts`](file:///d:/GovindUncle/src/app/api/admin/refunds/route.ts#L398) & [`commerce.repository.ts`](file:///d:/GovindUncle/src/database/repositories/commerce.repository.ts#L1684-L1693) | **`POST /api/admin/refunds` sets `REFUNDED` immediately upon `gwRefundId` return:** If Razorpay later emits `refund.failed` asynchronously, `finalizeRefundSettlementTx` hits `if (row.RefundStatus === "REFUNDED") return alreadyFinalized: true` without flagging `PaymentReconciliations`. | Late async `refund.failed` webhook silently ignored without alerting finance. |
| `REVIEW-005` | **MEDIUM** | [`src/app/(storefront)/[locale]/*/page.tsx`](file:///d:/GovindUncle/src/frontend/lib/storefront-data.ts#L10-L25) | **Partial React `#441` guard:** Only `[locale]/page.tsx` was updated to use `getSafeAppUrl()`; 15 other storefront pages (`collections`, `products/[slug]`, `cart`, `checkout`, etc.) + `robots.ts` + `sitemap.ts` still call `getEnv().APP_URL` directly. | Misconfigured production env throws React `#441` on secondary storefront routes. |
| `REVIEW-006` | **MEDIUM** | [`database/rollbacks/006_rollback_backend_reliability_hardening.sql`](file:///d:/GovindUncle/database/rollbacks/006_rollback_backend_reliability_hardening.sql#L4-L46) | **Rollback drops new tables unconditionally despite comment:** Comment line 4 claims non-empty tables are preserved, yet lines 40–46 run `DROP TABLE`. Also leaves `006` stored procedures (`sp_ReserveInventoryForOrder`, `sp_ReleaseInventoryForOrder`, `sp_ExpireStaleReservations`) and 5 `PaymentWebhookEvents` columns intact. | Accidental reconciliation/job data loss if rollback is executed carelessly. |
| `REVIEW-007` | **MEDIUM** | [`tests/integration/*.test.ts`](file:///d:/GovindUncle/tests/integration/backend-reliability.test.ts#L19-L26) | **Integration env override bug & HTTP route test gap:** Integration suites only preserve `DB_NAME`, overwriting `DB_SERVER`/`DB_USER`/`DB_PASSWORD`/`DB_TRUST_SERVER_CERT` with `.env.local` (currently MonsterASP `db83994`). Additionally, HTTP routes (`/api/webhooks/razorpay`, `/api/admin/refunds`, `/api/admin/reconciliations`, `/api/internal/jobs/maintenance`) and `DUPLICATE_OR_EXCESS_CAPTURE` are not invoked end-to-end via HTTP integration tests. | `npm run test:integration` cannot isolate to `BoutiqueStudioDB_Test` while `.env.local` points to MonsterASP. |

### Detailed Module Assessment
- **`commerce.repository.ts`:**
  - `checkoutCartAtomic`: Moving idempotency & catalog joins to `WITH (READCOMMITTED)` and locking sorted `InventoryVariants` (`WITH (UPDLOCK, HOLDLOCK)`) *before* `INSERT INTO Orders`/`Payments` cleanly fixed the `S -> X` conversion deadlock observed earlier.
  - `createPaymentOrderForCustomer`: Solid 3-step split (`create_payment_intent_prep` -> external `createRazorpayOrder` -> `create_payment_intent_bind`), `<45s` `PENDING` creation mutex, `<25m` open-intent reuse, and clean `'PENDING' -> 'FAILED'` reset on gateway failure.
  - `captureVerifiedGatewayPaymentTx`: Properly enforces canonical `Orders -> Payments -> PaymentTransactions`, prevents double-capture, handles `FAILED -> CAPTURED`, flags `AMOUNT_MISMATCH` / `LATE_CAPTURE_*` / `DUPLICATE_OR_EXCESS_CAPTURE`, creates automatic `PENDING_APPROVAL` refunds, and never breaches `CK_Ord_PaidMax`.
  - `finalizeRefundSettlementTx`: Correctly protects `Coupons.UsedCount` from double-decrement when transitioning `CANCELLED -> REFUNDED` (`OrderStatus !== 'CANCELLED' && OrderStatus !== 'REFUNDED'`), clamps `PaidAmount >= 0`, and preserves active order statuses on partial `QUALITY_REMEDY` refunds.
- **`webhooks/razorpay/route.ts`:** Timing-safe HMAC verification, body size guard (`262,144` bytes), `AttemptCount` + `LastError` retry support on previously `'FAILED'` events, PII-redacted `PayloadJson`, and routing through `captureVerifiedGatewayPaymentTx` & `finalizeRefundSettlementTx`.
- **`tx.ts`:** Properly checks both `err.number` and `err.originalError?.number` for `1205` deadlocks, honors `retrySafe: false`, enforces bounded `deadlineMs` (`20s`) + jitter (`10–600ms`), logs `slow_sql_transaction` (>2.5s), and maps exhausted `1205`/`1222` to `AppDatabaseError("DB_BUSY")` (`503` on checkout).

---

## 4. Inventory, Concurrency, Payment & Refund Protection Matrix

| Scenario | Protection Mechanism | Evidence Type |
|---|---|---|
| Overselling / Negative Stock | `InventoryVariants` sorted `(UPDLOCK, HOLDLOCK)` + `CK_InventoryVariants_NoNegativeAvailable` | **Verified** (`BoutiqueStudioDB_Test`: 20 buyers for 10 units -> 10 ok, 10 `INSUFFICIENT_STOCK`) |
| Duplicate Inventory Release | `sp_ReleaseInventoryForOrder` checks `Status = 'RESERVED'` under `(UPDLOCK, HOLDLOCK)` | **Verified** (`BoutiqueStudioDB_Test`: parallel `requestCustomerCancellation` -> 1 ok, 1 conflict, `Reserved=0`) |
| Reservation Expiry Races | `sp_getapplock` + `@SkipIfLocked` + 5-min grace window (`GatewayOrderId` & recent `PENDING`) | **Verified** (`BoutiqueStudioDB_Test`: guarded inside 5-min window, single release across parallel calls) |
| Pickup Consumption Idempotency | `dbo.sp_ConsumeInventoryForOrder` atomic `OnHand`/`Reserved` deduction | **Verified** (`BoutiqueStudioDB_Test`: double execution deducts once) |
| Concurrent Payment Creation | `<45s` `PENDING` mutex + `<25m` reuse + `UX_PaymentTx_OneOrderPerPayment` | **Verified (SQL + spied Razorpay)** (`3` concurrent tabs -> 1 gateway call, 2x `PAYMENT_CREATION_IN_PROGRESS`) |
| Verify vs Webhook Capture Race | Shared `captureVerifiedGatewayPaymentTx` (`Orders -> Payments -> PaymentTransactions`) | **Verified (SQL)** (parallel `CLIENT_VERIFY` + `WEBHOOK` -> `PaidAmount` incremented once) |
| Duplicate Webhooks | `PaymentWebhookEvents` unique `ExternalEventId` (`UPDLOCK, HOLDLOCK`), short-circuits `PROCESSED` | **Code-verified + `006` index** *(not invoked via HTTP route test)* |
| Out-of-Order Events (`FAILED -> CAPTURED`) | Allows `FAILED -> CAPTURED` when order payable; rejects tampered paise via `AMOUNT_MISMATCH` | **Verified (SQL)** (`BoutiqueStudioDB_Test`: `FAILED` recovered to `CAPTURED` cleanly) |
| Late Payment Capture (`EXPIRY`/`CANCEL`) | Records `PaymentTransactions = CAPTURED`, auto `PENDING_APPROVAL` refund + `PaymentReconciliations` | **Verified (SQL)** (`LATE_CAPTURE_AFTER_CANCEL` created, `Orders.PaidAmount` unchanged) |
| Overpayment (`Paid + Amt > Total`) | `wouldExceedTotal` check in `captureVerifiedGatewayPaymentTx` + SQL `CK_Ord_PaidMax` (`005`) | **Code-verified** *(no dedicated integration spec exercising excess capture branch yet)* |
| Concurrent Partial Refunds | `PUT`/`POST /api/admin/refunds` lock `Orders -> Payments -> Refunds` + sum headroom check | **Partially verified** (`finalizeRefundSettlementTx` verified in SQL; `POST` HTTP concurrency only code-verified; **`PATCH` lacks lock `REVIEW-001`**) |
| Ambiguous Gateway Timeout | `withGatewayTimeout(12s)` + `classifyGatewayError` keeps `'PROCESSING'` & logs `STUCK_REFUND` | **Unit-tested (`classifyGatewayError`) + Code-verified** (`POST` ok; **`PATCH` recovery unsafe per `REVIEW-001`**) |

---

## 5. SQL Migration `006` Safety Review

- **Compatibility & Prerequisites:** `006` safely guards new columns (`COL_LENGTH`), tables (`OBJECT_ID`), and non-unique/filtered unique indexes (`IF NOT EXISTS ... AND NOT EXISTS (GROUP BY ... HAVING COUNT(*) > 1)`). However, `BoutiqueStudioDB` (local dev SQL Server) is currently at `001`–`004` (`005` missing), and MonsterASP `db83994` currently has **`0` tables** — so **`005` and `006` must both be applied in order (`001`..`006`)**. Note that if duplicate active rows existed on an uncleaned pre-`006` DB, the `HAVING COUNT(*) > 1` guard silently skips creating `UX_Refunds_GatewayRefundId`, `UX_PaymentTx_OneOrderPerPayment`, or `UX_MaterialReservations_ActiveItem` (leaving no runtime crash, but missing unique index enforcement).
- **Least-Privilege (`boutique_app`):** Migration `006` grants `SELECT, INSERT, UPDATE` and `DENY DELETE` on `PaymentReconciliations` & `ScheduledJobRuns`, `EXECUTE` on `sp_ConsumeInventoryForOrder`, and ensures `db_datareader` + `EXECUTE ON SCHEMA::dbo`. On MonsterASP shared hosting (`db83994`), [`01_create_app_login.sql`](file:///d:/GovindUncle/database/setup/01_create_app_login.sql) **cannot** run because `USE [master]; CREATE LOGIN` requires `sysadmin`.
- **Idempotency:** Verified previously via double-execution of `006` on `BoutiqueStudioDB_Test` (`exit 0`).

---

## 6. Environment, Security & Deployment Review

- **Secrets Hygiene:** `.env.local` is ignored by `.gitignore` (`^\\.env\\.\\*$`); [`LOCAL_STARTUP_GUIDE.md`](file:///d:/GovindUncle/LOCAL_STARTUP_GUIDE.md) and `docs/` are ignored in `.gitignore`. Secret grep confirms zero live `rzp_live_`, `sk_live_`, or PEM private keys in tracked files.
- **[`.env.example`](file:///d:/GovindUncle/.env.example):** Cleanly documents **Option A (Local SSMS)** vs **Option B (MonsterASP.net)**, `TRUSTED_PROXY_HEADERS`, and `CRON_JOB_SECRET`.
- **[`Start-Local.ps1`](file:///d:/GovindUncle/Start-Local.ps1):** Redirected dev logs moved to OS `%TEMP%\boutique-studio-dev-logs` (confirmed eliminating Turbopack `/en` infinite reload loop on port `3098`). Note: when `.env.local` uses MonsterASP (`db83994`), [`Start-Local.ps1`](file:///d:/GovindUncle/Start-Local.ps1#L101-L107) still calls `scripts\check-database.ps1` which enforces `dbo.SchemaMigrations` unless `-SkipDatabaseCheck` is passed.
- **[`src/backend/config/env.ts`](file:///d:/GovindUncle/src/backend/config/env.ts) & [`src/proxy.ts`](file:///d:/GovindUncle/src/proxy.ts):** Production fail-closed rules (`DB_ENCRYPT=true`, remote `DB_TRUST_SERVER_CERT=false`, `ALLOW_DEV_OTP_CONSOLE=false`, `REQUIRE_PRIVILEGED_MFA=true`, 32+ char secrets) remain intact; CSRF origin/referer/`sec-fetch-site` and CSP headers remain intact.

---

## 7. Test Evidence & Fresh Verification Status

| Check | Status (Pre-2.1 `4c0030b` -> Post-2.1) | Scope & Caveats |
|---|---|---|
| `npm run format:check` | **PASS** *(re-verified post-2.1)* | All matching `src/` and `tests/` files conform |
| `npm run typecheck` | **PASS** *(re-verified post-2.1)* | Strict `tsc --noEmit`, `0` errors |
| `npm run lint` | **PASS** *(re-verified post-2.1)* | `eslint .`, `0` errors/warnings |
| `npm run test:unit` | **PASS (`39/39`)** *(re-verified post-2.1)* | Mocked DB/storefront dependencies (`+5` specs covering `/api/health`, `getSafeAppUrl`, `env-loader`, `classifyGatewayError`) |
| `npm run test:security` | **PASS (`19/19`)** *(re-verified post-2.1)* | Static/unit security checks (no live DB) |
| `npm run build` | **PASS (`76/76` routes)** *(re-verified post-2.1)* | `next build --webpack` (`Next.js 16.4.6`) |
| `npm run test:integration` | **PASS (`25/25`)** *(re-verified post-2.1)* | Real local SQL Server `BoutiqueStudioDB_Test` (`001`–`006`, user `boutique_app`), Razorpay API spied |
| `npm run job:maintenance` | **PASS (`jobRunId: "9"`, `ok: true`)** *(re-verified post-2.1)* | Real local SQL Server `BoutiqueStudioDB_Test` (`111ms`) |
| Live Razorpay HTTPS API / Multi-Node | **NOT EXECUTED** | `createRazorpayOrder`/`createRazorpayRefund` spied in tests; no live `api.razorpay.com` network round-trips |

---

## 8. Regression Risks & Missing Operational Requirements

1. **Duplicate Refund Regression Risk (`REVIEW-001`):** Concurrent or timeout-affected `PATCH /api/admin/refunds` calls can double-refund or crash `500`.
2. **Health Telemetry Blind Spot (`REVIEW-003`):** `/api/health` never surfaces `maintenanceJob` or `UNDER_REVIEW` reconciliation counts.
3. **Unmigrated Databases (`REVIEW-007`):**
   - Remote Render `https://boutique-nit4.onrender.com/api/health` currently returns `503 {"ok":false,"status":"degraded","database":"unavailable"}` because MonsterASP `db83994` has `0` tables (`npm run db:migrate` & `npm run db:seed` pending) and/or Render environment variables need alignment.
   - Local `BoutiqueStudioDB` still needs `005` + `006` + `01_create_app_login.sql`.
4. **Render Ephemeral Filesystem & Unwired External Providers:** `MEDIA_PROVIDER=LOCAL_DISK` loses uploads on Render redeploy unless a Render Persistent Disk or cloud adapter (`S3`/`CLOUDINARY`) is attached; `OTP_PROVIDER` / `EMAIL_PROVIDER` / `WHATSAPP_PROVIDER` remain `UNCONFIGURED` (`ALLOW_DEV_OTP_CONSOLE` is disabled in prod); external cron (`POST /api/internal/jobs/maintenance` with `CRON_JOB_SECRET`) must be scheduled every 2–5 minutes.

---

## 9. Pre-Merge Remediation Status (Resolved in Phase 2.1)

1. **`REVIEW-001` (`PATCH /api/admin/refunds`) — Resolved:** Atomic `SERIALIZABLE` `'PROCESSING'` lease claim, fail-closed Razorpay lookup error handling (`502` + `STUCK_REFUND`), `createRazorpayRefund` `try/catch`, `expectedClaimUpdatedAtUtc` stale-worker fence, and crash lease reclaim implemented and tested (`BoutiqueStudioDB_Test`).
2. **`REVIEW-002` (`IMAGE_LICENSES.md`) — Resolved:** Root [`IMAGE_LICENSES.md`](file:///d:/GovindUncle/IMAGE_LICENSES.md) tracked in Git while keeping `docs/` untracked per user preference.
3. **`REVIEW-003` (`GET /api/health`) — Resolved:** Fixed `JobName = 'RESERVATION_AND_PAYMENT_MAINTENANCE'` and `Status IN ('OPEN', 'UNDER_REVIEW')`.
4. **`REVIEW-004` (`refund.failed` post-`REFUNDED`) — Resolved:** Recorded idempotent `OTHER` reconciliation + `OrderStatusHistory` entry preserving settled financials without auto-reversing or silent discard.
5. **`REVIEW-005` (`APP_URL` SSR consistency) — Resolved:** Standardized remaining 15 storefront pages, `layout.tsx`, `robots.ts`, and `sitemap.ts` onto `getSafeAppUrl()` + `formatPageMetadataAlternates()`.
6. **`REVIEW-006` (`006` rollback guards) — Resolved:** Added `:on error exit` + `THROW 50010`/`50011` non-empty table guards and accurate recovery comments.
7. **`REVIEW-007` (Test DB isolation) — Resolved:** Added `env-loader.ts` enforcing `BoutiqueStudioDB_Test` + localhost and re-ran `25/25` integration tests and `job:maintenance`.
