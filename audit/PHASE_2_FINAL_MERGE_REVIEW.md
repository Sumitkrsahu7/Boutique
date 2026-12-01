# Phase 2 Final Merge Review (`main` .. `feature/backend-reliability-hardening`)

- **Review Date:** 2026-12-01 *(originally 2026-11-30; updated after Phase 2.1 `697e0ae` and Phase 2.2 verification)*
- **Repository:** `d:\GovindUncle` (`Sumitkrsahu7/Boutique`)
- **Base (`main`):** `8849c1d`
- **Reviewed Branch (`feature/backend-reliability-hardening`):** `697e0ae` + uncommitted Phase 2.2 test repeatability & audit updates (see [`PHASE_2_2_FINAL_VERIFICATION.md`](file:///d:/GovindUncle/audit/PHASE_2_2_FINAL_VERIFICATION.md))
- **Review Mode:** Independent Verification & Reconciliation (`src/` matches `697e0ae`)

---

## 1. Executive Summary

Across `main` (`8849c1d`) to `feature/backend-reliability-hardening` (`697e0ae` + Phase 2.2 test repair), Phase 2 delivered core backend reliability, deadlock-prevention, payment/webhook reconciliation, inventory locking, and observability improvements (`db` migration `006`, `tx.ts`, `commerce.repository.ts`, `webhooks/razorpay/route.ts`, `admin/refunds/route.ts`, `admin/reconciliations/route.ts`, `internal/jobs/maintenance/route.ts`), alongside local dev HMR loop fixes (`Start-Local.ps1`), SSR URL handling (`getSafeAppUrl()`), and `docs/` untracking (`4c0030b`).

All seven findings identified during the initial read-only review (`REVIEW-001` through `REVIEW-007`) were resolved in `697e0ae`, and the two blockers later discovered on `2026-12-01` (uncommitted `commerce.repository.ts` formatting/bigint drift and non-idempotent `'2099-12-15'` fixture teardown in `tests/integration/db-concurrency.test.ts`) were repaired and verified in Phase 2.2 across two consecutive `BoutiqueStudioDB_Test` integration runs (`25/25` twice), `39/39` unit specs, `19/19` security specs, `format:check`, `typecheck`, `lint`, `job:maintenance`, `next build`, and `git diff --check`. See [`PHASE_2_2_FINAL_VERIFICATION.md`](file:///d:/GovindUncle/audit/PHASE_2_2_FINAL_VERIFICATION.md).

### **Final Verdict: `READY FOR FINAL MERGE REVIEW`**
*(Uncommitted Phase 2.2 changes in `tests/integration/db-concurrency.test.ts` and `audit/` remain to be reviewed and committed on `feature/backend-reliability-hardening`; target runtime DBs `db83994` / `BoutiqueStudioDB` still require pending migrations prior to live traffic.)*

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

### Historical Findings Summary (`REVIEW-001` – `REVIEW-007`)

*Historical findings from `4c0030b` are preserved below alongside their verified Phase 2.1 (`697e0ae`) resolution status.*

| ID | Severity | File & Lines | Historical Finding Description (`4c0030b`) | Impact | Phase 2.1 Status (`697e0ae`) |
|---|---|---|---|---|---|
| `REVIEW-001` | **HIGH** | [`src/app/api/admin/refunds/route.ts`](file:///d:/GovindUncle/src/app/api/admin/refunds/route.ts#L442-L488), [`commerce.repository.ts`](file:///d:/GovindUncle/src/database/repositories/commerce.repository.ts#L2022-L2540) | `PATCH /api/admin/refunds` lacked concurrency locking, swallowed gateway GET errors, and omitted `try/catch` around `createRazorpayRefund`. | Duplicate Razorpay refund payouts or unhandled `500` during recovery. | **Resolved (`697e0ae`)** — Leased `'PROCESSING'` claim in `executeRefundReconciliationWorkflow`, fail-closed lookup, `expectedClaimUpdatedAtUtc` fence, `try/catch` |
| `REVIEW-002` | **HIGH** | [`IMAGE_LICENSES.md`](file:///d:/GovindUncle/IMAGE_LICENSES.md), [`.gitignore`](file:///d:/GovindUncle/.gitignore#L49-L51) | Merging `4c0030b` deleted `docs/` (including `docs/IMAGE_LICENSES.md`) from `main`. | Loss of tracked asset licensing attribution on `main`. | **Resolved (`697e0ae`)** — Root `IMAGE_LICENSES.md` tracked cleanly in Git; `docs/` remains gitignored per user preference |
| `REVIEW-003` | **MEDIUM** | [`src/app/api/health/route.ts`](file:///d:/GovindUncle/src/app/api/health/route.ts#L29-L48) | `/api/health` queried wrong `JobName` (`'RESERVATION_MAINTENANCE'`) and reconciliation status (`'IN_PROGRESS'`). | Broken operational monitoring / blind spot on `UNDER_REVIEW` rows. | **Resolved (`697e0ae`)** — Fixed to `'RESERVATION_AND_PAYMENT_MAINTENANCE'` and `Status IN ('OPEN', 'UNDER_REVIEW')` |
| `REVIEW-004` | **MEDIUM** | [`commerce.repository.ts`](file:///d:/GovindUncle/src/database/repositories/commerce.repository.ts#L1782-L1837), [`webhooks/razorpay/route.ts`](file:///d:/GovindUncle/src/app/api/webhooks/razorpay/route.ts#L370-L387) | Asynchronous `refund.failed` arriving after `'REFUNDED'` settlement was silently ignored without reconciliation alerting. | Late async `refund.failed` ignored without alerting finance. | **Resolved (`697e0ae`)** — Preserves `'REFUNDED'` balances and records idempotent `PaymentReconciliations` (`OTHER`) + `OrderStatusHistory` entry |
| `REVIEW-005` | **MEDIUM** | [`storefront-data.ts`](file:///d:/GovindUncle/src/frontend/lib/storefront-data.ts#L10-L24), [`layout.tsx`](file:///d:/GovindUncle/src/app/layout.tsx), [`robots.ts`](file:///d:/GovindUncle/src/app/robots.ts), [`sitemap.ts`](file:///d:/GovindUncle/src/app/sitemap.ts) | 15 secondary `[locale]` pages + `layout.tsx`/`robots.ts`/`sitemap.ts` called `getEnv().APP_URL` directly instead of `getSafeAppUrl()`. | Misconfigured production env throws React `#441` on secondary routes. | **Resolved (`697e0ae`)** — All 16 storefront pages, `layout.tsx`, `robots.ts`, and `sitemap.ts` standardized on `getSafeAppUrl()` |
| `REVIEW-006` | **MEDIUM** | [`006_rollback_backend_reliability_hardening.sql`](file:///d:/GovindUncle/database/rollbacks/006_rollback_backend_reliability_hardening.sql) | Rollback dropped new tables unconditionally despite header comment claiming non-empty preservation. | Accidental reconciliation/job data loss if rollback run carelessly. | **Resolved (`697e0ae`)** — Added `:on error exit`, `THROW 50010`/`50011` non-empty table guards, and recovery notes *(unexecuted)* |
| `REVIEW-007` | **MEDIUM** | [`env-loader.ts`](file:///d:/GovindUncle/src/database/connection/env-loader.ts), [`tests/integration/*.test.ts`](file:///d:/GovindUncle/tests/integration/backend-reliability.test.ts) | Integration suites allowed `.env.local` (`db83994`) to overwrite `DB_*` test overrides; HTTP webhook/reconciliation coverage incomplete. | `test:integration` could not isolate `BoutiqueStudioDB_Test` when `.env.local` used MonsterASP. | **Resolved (`697e0ae`)** — `loadEnvLocalPreservingOverrides()` + `assertIsolatedTestDatabase()` + added webhook/health/refund SQL tests |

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
| Duplicate Webhooks | `PaymentWebhookEvents` unique `ExternalEventId` (`UPDLOCK, HOLDLOCK`), short-circuits `PROCESSED` | **Verified via HTTP handler (SQL)** (`/api/webhooks/razorpay` handler tested in `BoutiqueStudioDB_Test`) |
| Out-of-Order Events (`FAILED -> CAPTURED`) | Allows `FAILED -> CAPTURED` when order payable; rejects tampered paise via `AMOUNT_MISMATCH` | **Verified (SQL)** (`BoutiqueStudioDB_Test`: `FAILED` recovered to `CAPTURED` cleanly) |
| Late Payment Capture (`EXPIRY`/`CANCEL`) | Records `PaymentTransactions = CAPTURED`, auto `PENDING_APPROVAL` refund + `PaymentReconciliations` | **Verified (SQL)** (`LATE_CAPTURE_AFTER_CANCEL` created, `Orders.PaidAmount` unchanged) |
| Overpayment (`Paid + Amt > Total`) | `wouldExceedTotal` check in `captureVerifiedGatewayPaymentTx` + SQL `CK_Ord_PaidMax` (`005`) | **Code-verified** *(no dedicated integration spec exercising `DUPLICATE_OR_EXCESS_CAPTURE` branch yet)* |
| Concurrent Partial Refunds / Retry Lease | `PUT`/`POST /api/admin/refunds` lock `Orders -> Payments -> Refunds`; `PATCH` delegates to `executeRefundReconciliationWorkflow` leased `'PROCESSING'` claim + `expectedClaimUpdatedAtUtc` fence | **Verified (`697e0ae`, SQL + spied Razorpay)** (`executeRefundReconciliationWorkflow` concurrency & stale fence verified; `/api/admin/refunds` HTTP wrapper itself unmocked) |
| Ambiguous Gateway Timeout | `withGatewayTimeout(12s)` + `classifyGatewayError` keeps `'PROCESSING'`, logs `STUCK_REFUND`, and fails closed on lookup error | **Verified (`697e0ae`, Unit + SQL w/ spied Razorpay)** |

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

## 7. Test Evidence & Verification Status

| Check | Status (Post-Phase 2.3 Verification) | Scope & Caveats |
|---|---|---|
| `npm run format:check` | **PASS** (`exit 0`) | All `src/**/*.{ts,tsx,css}` and `tests/**/*.ts` pass Prettier |
| `npm run typecheck` | **PASS** (`exit 0`) | Strict `tsc --noEmit`, `0` errors |
| `npm run lint` | **PASS** (`exit 0`) | `eslint .`, `0` errors/warnings |
| `npm run test:unit` | **PASS (`39/39`)** (`exit 0`) | Mocked DB/storefront dependencies (`5` unit files) |
| `npm run test:security` | **PASS (`19/19`)** (`exit 0`) | Static/unit security checks (no live DB) |
| `npm run test:integration` (Run 1) | **PASS (`25/25`)** (`exit 0`) | Real local SQL Server `BoutiqueStudioDB_Test` (`boutique_app`), Razorpay SDK spied (`19.69s`) |
| `npm run test:integration` (Run 2) | **PASS (`25/25`)** (`exit 0`) | Immediate back-to-back rerun on `BoutiqueStudioDB_Test` without manual DB cleanup (`23.02s`) |
| Simultaneous `db-concurrency.test.ts` | **PASS (`3/3`, `3/3`)** (`exit 0`/`0`) | Two parallel Vitest jobs against `BoutiqueStudioDB_Test` (`4.02s` / `3.97s`) |
| `npm run job:maintenance` | **PASS (`jobRunId: "27"`, `ok: true`)** (`exit 0`) | Real local SQL Server `BoutiqueStudioDB_Test` (`240ms`) |
| `npm run build` | **PASS (`76/76` routes)** (`exit 0`) | `next build --webpack` (`Next.js 16.4.6`) |
| `git diff --check` | **PASS** (`exit 0`) | Verified clean working-tree whitespace |
| Live Razorpay HTTPS API / Multi-Node | **NOT EXECUTED** | `createRazorpayOrder`/`createRazorpayRefund` spied in tests; no live `api.razorpay.com` network calls |

---

## 8. Remaining Production Deployment Requirements & Operational Risks

*(Resolved code/review defects `REVIEW-001`–`REVIEW-007` and the Phase 2.2 working-tree/test-fixture blockers are excluded from active risks; only operational deployment prerequisites and remaining non-blocking test coverage boundaries appear below.)*

1. **Unmigrated Target Databases (Deployment Prerequisite):**
   - Remote MonsterASP `db83994` (`https://boutique-nit4.onrender.com/api/health` currently returns `503`) requires full schema/seed execution (`001`–`006` migrations + seeds; `01_create_app_login.sql` requires `sysadmin` and cannot run on shared MonsterASP SQL logins).
   - Local development database `BoutiqueStudioDB` requires pending `005` + `006` migrations (`BoutiqueStudioDB_Test` already has `001`–`006`).
2. **Render Ephemeral Filesystem & Unconfigured External Providers:**
   - `MEDIA_PROVIDER=LOCAL_DISK` loses uploaded assets on Render restarts/redeploys unless paired with a Render Persistent Disk or cloud object storage adapter (`S3`/`CLOUDINARY`).
   - `OTP_PROVIDER`, `EMAIL_PROVIDER`, and `WHATSAPP_PROVIDER` remain `UNCONFIGURED` (`ALLOW_DEV_OTP_CONSOLE` is disabled in production).
   - Live Razorpay credentials (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) must be configured cleanly in Render env vars prior to live online payment traffic.
3. **External Maintenance Cron Scheduling:**
   - Render deployments must schedule `POST /api/internal/jobs/maintenance` (`x-cron-secret: <CRON_JOB_SECRET>`) every 2–5 minutes so reservation expiry and reconciliation flags execute reliably.

---

## 9. Pre-Merge Status (`READY FOR FINAL MERGE REVIEW`)

1. **`REVIEW-001`–`REVIEW-007` Resolved (`697e0ae`):** Atomic refund retry lease, fail-closed lookup, `expectedClaimUpdatedAtUtc` fence, root `IMAGE_LICENSES.md`, `/api/health` query fix, contradictory `refund.failed` reconciliation, `getSafeAppUrl()` across SSR/SEO routes, `006` rollback guards, and `env-loader.ts` isolation.
2. **Phase 2.2 & 2.3 Working-Tree & Cleanup Hardening Resolved:** Uncommitted drift in `commerce.repository.ts` restored to `697e0ae` (`git diff` shows `0` content changes vs `697e0ae`; Prettier `format:check` passes, `Number(recId)` intact) and `tests/integration/db-concurrency.test.ts` hardened for `UX_AvailabilitySlots_PoolSlot` concurrency retry, strict SQL `229` fallback/row verification, and verified immutable `StockMovements` retention (see [`PHASE_2_3_CLEANUP_REVIEW.md`](file:///d:/GovindUncle/audit/PHASE_2_3_CLEANUP_REVIEW.md)).
3. **Remaining Step Before Merging Into `main`:** Review and commit the pending Phase 2.2 changes (`tests/integration/db-concurrency.test.ts` and `audit/*.md`) on `feature/backend-reliability-hardening`.
