# Phase 2.1 Pre-Merge Defect Remediation Report

**Report Date:** 2026-11-30  
**Repository:** `d:\GovindUncle` (`Sumitkrsahu7/Boutique`)  
**Branch:** `feature/backend-reliability-hardening` (remediating findings from `4c0030b` vs `main` `8849c1d`)  
**Source Review:** [`PHASE_2_FINAL_MERGE_REVIEW.md`](file:///d:/GovindUncle/audit/PHASE_2_FINAL_MERGE_REVIEW.md)  

---

## 1. Executive Summary of Findings Addressed

Phase 2.1 remediated all seven confirmed pre-merge findings (`REVIEW-001` through `REVIEW-007`) identified during the read-only Phase 2 Final Merge Review without altering existing `001`–`006` migrations, executing rollback scripts, or rewriting verified Phase 2 concurrency primitives:

| Review ID | Severity | Summary of Fix | Verification |
|---|---|---|---|
| `REVIEW-001` | **HIGH** | Rebuilt `PATCH /api/admin/refunds` reconciliation/retry workflow in `executeRefundReconciliationWorkflow` with an exclusive leased `'PROCESSING'` claim under canonical `Orders -> Payments -> Refunds` locks, fail-closed Razorpay lookup error handling, explicit `try/catch` around `createRazorpayRefund`, stale-worker `expectedClaimUpdatedAtUtc` fence, and expired crash-lease recovery | **Verified** (`BoutiqueStudioDB_Test` integration tests w/ spied Razorpay + unit tests) |
| `REVIEW-002` | **HIGH** | Preserved license provenance in Git by adding [`IMAGE_LICENSES.md`](file:///d:/GovindUncle/IMAGE_LICENSES.md) at repository root (copied from `docs/IMAGE_LICENSES.md`) while keeping `docs/` untracked per user preference | **Verified** (`IMAGE_LICENSES.md` tracked cleanly; `docs/` remains gitignored) |
| `REVIEW-003` | **MEDIUM** | Fixed `GET /api/health` to query `JobName = 'RESERVATION_AND_PAYMENT_MAINTENANCE'` and `Status IN ('OPEN', 'UNDER_REVIEW')` | **Verified** (mocked unit tests + real `BoutiqueStudioDB_Test` integration test) |
| `REVIEW-004` | **MEDIUM** | Updated `finalizeRefundSettlementTx` & `webhooks/razorpay` to detect contradictory `refund.failed` arriving after local `REFUNDED` settlement, keeping `REFUNDED` financial balances intact and writing idempotent `PaymentReconciliations` (`IssueType = 'OTHER'`) + `OrderStatusHistory` alerts | **Verified** (`BoutiqueStudioDB_Test` HTTP handler webhook test) |
| `REVIEW-005` | **MEDIUM** | Updated `getSafeAppUrl()` (`production` missing `APP_URL` returns `""` instead of `localhost:3000`, `RENDER_EXTERNAL_URL` supported) and `formatPageMetadataAlternates()`, and replaced direct `getEnv().APP_URL` across `layout.tsx`, `robots.ts`, `sitemap.ts`, and all 15 remaining `[locale]/**/page.tsx` routes | **Verified** (unit tests + `next build --webpack`) |
| `REVIEW-006` | **MEDIUM** | Made [`006_rollback_backend_reliability_hardening.sql`](file:///d:/GovindUncle/database/rollbacks/006_rollback_backend_reliability_hardening.sql) fail closed (`:on error exit`, `THROW 50010` / `50011`) when `PaymentReconciliations` or `ScheduledJobRuns` contains rows, and documented non-dropped columns & manual `005` SP restoration accurately | **Verified** (SQL script inspection; rollback NOT executed) |
| `REVIEW-007` | **MEDIUM** | Added [`src/database/connection/env-loader.ts`](file:///d:/GovindUncle/src/database/connection/env-loader.ts) (`loadEnvLocalPreservingOverrides` + `assertIsolatedTestDatabase` restricting integration suites to local `BoutiqueStudioDB_Test`), wired into all 3 integration test files and `run-jobs.ts`, and fixed static session token pollution in `end-to-end-workflows.test.ts` | **Verified** (`BoutiqueStudioDB_Test` runs safely even with MonsterASP in `.env.local`) |

---

## 2. Root Cause Analysis (`REVIEW-001` – `REVIEW-007`)

1. **`REVIEW-001` (Refund Retry Concurrency & Fail-Closed Handling):** In `4c0030b`, `PATCH /api/admin/refunds` read refund state without an exclusive lock or leased `'PROCESSING'` claim, swallowed Razorpay GET errors with `.catch(() => null)` / `.catch(() => [])`, and called `createRazorpayRefund` without `try/catch`. Two concurrent requests could both pass validation and invoke `createRazorpayRefund`, and any Razorpay GET failure fell through into creating a duplicate refund.
2. **`REVIEW-002` (Attribution Preservation):** Commit `4c0030b` removed `docs/` from Git tracking, which collaterally stripped `docs/IMAGE_LICENSES.md` from `main` on merge even though `src/` and `tests/` have zero dependencies on `docs/`.
3. **`REVIEW-003` (Health Endpoint Drift):** `GET /api/health` filtered `JobName = 'RESERVATION_MAINTENANCE'` instead of `'RESERVATION_AND_PAYMENT_MAINTENANCE'` and `Status IN ('OPEN', 'IN_PROGRESS')` instead of `('OPEN', 'UNDER_REVIEW')`, preventing `maintenanceJob` telemetry and masking `UNDER_REVIEW` reconciliations.
4. **`REVIEW-004` (Contradictory Post-Settlement Webhook):** When `POST /api/admin/refunds` marked a refund `'REFUNDED'` upon Razorpay refund ID issuance, an asynchronous `refund.failed` webhook hit `if (row.RefundStatus === "REFUNDED") return { alreadyFinalized: true }` silently without flagging finance/admin review.
5. **`REVIEW-005` (Incomplete SSR `APP_URL` Guard):** Only `[locale]/page.tsx` called `getSafeAppUrl()`; `layout.tsx`, `robots.ts`, `sitemap.ts`, and 15 remaining `[locale]/**/page.tsx` routes still called `getEnv().APP_URL` directly, risking render/metadata failures or invalid canonicals when `APP_URL` is absent during build/misconfiguration.
6. **`REVIEW-006` (Rollback Data-Loss Risk):** `006_rollback_backend_reliability_hardening.sql` stated non-empty tables were preserved in its header comment while unconditionally running `DROP TABLE dbo.PaymentReconciliations` and `DROP TABLE dbo.ScheduledJobRuns`, and omitted documentation on `PaymentWebhookEvents` columns and `005` stored procedures.
7. **`REVIEW-007` (Env Override Leakage & Test Pollution):** Integration tests previously backed up only `DB_NAME`, allowing `.env.local` values (`DB_SERVER`, `DB_USER`, `DB_PASSWORD`, `DB_TRUST_SERVER_CERT`) for MonsterASP (`db83994`) to overwrite test runner overrides. In addition, `end-to-end-workflows.test.ts` inserted a fixed `REPLICATE('a', 64)` `TokenHash` into `dbo.Sessions` where least-privilege `boutique_app` denies `DELETE`, causing subsequent integration runs to fail on `UQ__Sessions__...`.

---

## 3. Exact Files Modified / Added

### Source & Database Code
- [`src/backend/integrations/razorpay.ts`](file:///d:/GovindUncle/src/backend/integrations/razorpay.ts) — Expanded `classifyGatewayError` (including `isAmbiguousResponse`, `429` rate limit, `"already been refunded"` duplicate hints, network codes, clean `4xx`) and validated `createRazorpayRefund` / `fetchRazorpayRefund` / `fetchRazorpayPaymentRefunds` responses.
- [`src/database/repositories/commerce.repository.ts`](file:///d:/GovindUncle/src/database/repositories/commerce.repository.ts) — Added `executeRefundReconciliationWorkflow` (atomic leased `PROCESSING` claim, fail-closed Razorpay lookup & stale-`GatewayRefundId` secondary payment lookup, explicit `createRazorpayRefund` error handling for `429`/`504`/`400`), stale-worker `expectedClaimUpdatedAtUtc` fence & contradictory `refund.failed` reconciliation in `finalizeRefundSettlementTx`, `RefundId` dedup in `recordPaymentReconciliationTx`, and numeric normalization of returned `ReconciliationId`.
- [`src/app/api/admin/refunds/route.ts`](file:///d:/GovindUncle/src/app/api/admin/refunds/route.ts) — Replaced unsafe inline `PATCH` gateway retry/sync logic with `executeRefundReconciliationWorkflow` (preserving RBAC, CSRF/session checks, `Retry-After` propagation, and `REFUND_RECONCILED_AND_COMPLETED` audit log); mapped `isRateLimited` (`429`) in `POST`.
- [`src/app/api/webhooks/razorpay/route.ts`](file:///d:/GovindUncle/src/app/api/webhooks/razorpay/route.ts) — Handled `settled.contradictionDetected` in `refund.processed`/`refund.failed` and recorded descriptive `LastError` alongside `PROCESSED` marking.
- [`src/app/api/health/route.ts`](file:///d:/GovindUncle/src/app/api/health/route.ts) — Corrected `JobName = 'RESERVATION_AND_PAYMENT_MAINTENANCE'` and `Status IN ('OPEN', 'UNDER_REVIEW')`.
- [`src/frontend/lib/storefront-data.ts`](file:///d:/GovindUncle/src/frontend/lib/storefront-data.ts) — Updated `getSafeAppUrl()` (never emitting `localhost` in `production`, checking `RENDER_EXTERNAL_URL`) and `formatPageMetadataAlternates()`.
- [`src/app/layout.tsx`](file:///d:/GovindUncle/src/app/layout.tsx), [`src/app/robots.ts`](file:///d:/GovindUncle/src/app/robots.ts), [`src/app/sitemap.ts`](file:///d:/GovindUncle/src/app/sitemap.ts), and 15 `[locale]/**/page.tsx` routes (`about-designer`, `alterations-repairs`, `appointments`, `cart`, `collections`, `collections/[slug]`, `contact`, `custom-design-studio`, `custom-tailoring`, `fabrics`, `faqs`, `legal/[pageKey]`, `lookbook`, `products/[slug]`, `reviews`) — Replaced direct `getEnv().APP_URL` calls with `getSafeAppUrl()` / `formatPageMetadataAlternates()`.
- [`src/database/connection/env-loader.ts`](file:///d:/GovindUncle/src/database/connection/env-loader.ts) *(new)* — Pure JS `.env.local` loader preserving explicit process env vars and hard guard `assertIsolatedTestDatabase()`.
- [`src/database/scripts/run-jobs.ts`](file:///d:/GovindUncle/src/database/scripts/run-jobs.ts) — Switched env loading to `loadEnvLocalPreservingOverrides()`.
- [`database/rollbacks/006_rollback_backend_reliability_hardening.sql`](file:///d:/GovindUncle/database/rollbacks/006_rollback_backend_reliability_hardening.sql) — Fail-closed SQL `THROW 50010`/`50011` checks on non-empty tables and accurate manual recovery documentation.
- [`IMAGE_LICENSES.md`](file:///d:/GovindUncle/IMAGE_LICENSES.md) *(new)* — Tracked asset provenance and Pexels license records at repository root.

### Automated Tests & Audit Docs
- [`tests/unit/backend-reliability.test.ts`](file:///d:/GovindUncle/tests/unit/backend-reliability.test.ts) — Added unit assertions for `classifyGatewayError` (`429`, `isAmbiguousResponse`, `"already been refunded"` duplicate hints, clean `4xx`).
- [`tests/unit/health-and-ssr.test.ts`](file:///d:/GovindUncle/tests/unit/health-and-ssr.test.ts) *(new)* — Added mocked `GET /api/health`, `getSafeAppUrl` / `formatPageMetadataAlternates`, and `env-loader` isolation unit tests (`5` specs).
- [`tests/integration/backend-reliability.test.ts`](file:///d:/GovindUncle/tests/integration/backend-reliability.test.ts) — Switched to `env-loader` + added `6` real SQL Server (`BoutiqueStudioDB_Test`) integration specs covering concurrent `RETRY_GATEWAY` lease exclusion, fail-closed lookup recovery, `504` timeout + expired crash-lease reclaim, `expectedClaimUpdatedAtUtc` stale-worker fence, contradictory `refund.failed` webhook (`/api/webhooks/razorpay`), and `/api/health` against real DB tables.
- [`tests/integration/db-concurrency.test.ts`](file:///d:/GovindUncle/tests/integration/db-concurrency.test.ts) — Switched to `env-loader` (`assertIsolatedTestDatabase()`).
- [`tests/integration/end-to-end-workflows.test.ts`](file:///d:/GovindUncle/tests/integration/end-to-end-workflows.test.ts) — Switched to `env-loader` and replaced hardcoded `REPLICATE('a', 64)` `TokenHash` with per-run `crypto.randomBytes(32).toString("hex")`.
- [`audit/PHASE_2_FINAL_MERGE_REVIEW.md`](file:///d:/GovindUncle/audit/PHASE_2_FINAL_MERGE_REVIEW.md) and [`audit/MASTER_FINDINGS_REGISTER.md`](file:///d:/GovindUncle/audit/MASTER_FINDINGS_REGISTER.md) — Updated statuses cleanly.

---

## 4. Database Rollback Changes (`006`)

- Added `:on error exit` and explicit T-SQL guards in [`006_rollback_backend_reliability_hardening.sql`](file:///d:/GovindUncle/database/rollbacks/006_rollback_backend_reliability_hardening.sql):
  - `THROW 50010` if `dbo.PaymentReconciliations` contains any rows.
  - `THROW 50011` if `dbo.ScheduledJobRuns` contains any rows.
- Documented explicitly in the script header that the 5 additive `dbo.PaymentWebhookEvents` columns (`AttemptCount`, `LastError`, `GatewayOrderId`, `GatewayPaymentId`, `GatewayRefundId` + `DF_PWE_Attempts`) are retained cleanly rather than dropped, and that `005` stored procedures (`sp_ReserveInventoryForOrder`, `sp_ReleaseInventoryForOrder`, `sp_ExpireStaleReservations`) remain backward-compatible unless re-applied manually from `005_security_integrity_remediation.sql`.
- **Execution Note:** Consistent with strict pre-merge safety rules, this rollback script was verified by inspection only and **not executed** against any database.

---

## 5. New & Expanded Test Coverage

| Test Suite | File | Scope & Mocking Boundary |
|---|---|---|
| Unit (`+5` specs, total `39/39`) | `tests/unit/health-and-ssr.test.ts`, `tests/unit/backend-reliability.test.ts` | **Mocked** (`@/database/connection/pool`, `storefront.repository`, synthetic temp `.env` file). Covers `/api/health` query strings (`RESERVATION_AND_PAYMENT_MAINTENANCE`, `'OPEN', 'UNDER_REVIEW'`), `503` degradation, `getSafeAppUrl()` production no-`localhost` invariant, `classifyGatewayError`, and `env-loader` safety guards. |
| Security (`19/19`) | `tests/security/security-controls.test.ts` | Static/config security verification (unchanged, zero DB). |
| Integration (`+6` specs, total `25/25`) | `tests/integration/backend-reliability.test.ts`, `db-concurrency.test.ts`, `end-to-end-workflows.test.ts` | **Real local SQL Server `BoutiqueStudioDB_Test`** (`001`–`006` + `01_create_app_login.sql` least-privilege login `boutique_app`), **Razorpay SDK network calls spied/mocked** (`vi.spyOn`). Exercises concurrent `RETRY_GATEWAY` lease exclusion (including real SQL `1205` deadlock recovery during contention), fail-closed GET error recovery, `120s` crash lease expiry reclaim (`DATEADD(SECOND, -180, ...)`), `expectedClaimUpdatedAtUtc` stale-worker fence, `POST /api/webhooks/razorpay` signature + dedup + contradictory `refund.failed` reconciliation, and `GET /api/health` on live tables. |

---

## 6. Verification Results (Latest Executed Run)

Every check below was run **after the final code and test edit**:

| Command | Result | Scope & Environment |
|---|---|---|
| `npm run format:check` | **PASS** | All `src/**/*.{ts,tsx,css}` and `tests/**/*.ts` |
| `npm run typecheck` | **PASS** | `tsc --noEmit` (`0` errors) |
| `npm run lint` | **PASS** | `eslint .` (`0` errors/warnings) |
| `npm run test:unit` | **PASS (`39/39` across `5` files)** | Mocked DB/storefront dependencies |
| `npm run test:security` | **PASS (`19/19` across `1` file)** | Security control unit specs |
| `npm run test:integration` | **PASS (`25/25` across `3` files)** | Real local SQL Server `BoutiqueStudioDB_Test` (`localhost,1433`, user `boutique_app`), Razorpay API spied |
| `npm run job:maintenance` | **PASS (`jobRunId: "9"`, `ok: true`)** | Real local SQL Server `BoutiqueStudioDB_Test` (`111ms`) |
| `npm run build` | **PASS (`76/76` routes)** | `next build --webpack` (`Next.js 16.4.6`), run outside Windows sandbox after `EPERM mkdir` sandbox errors on `.next` |
| Live Razorpay HTTPS API / Multi-Node | **NOT EXECUTED** | No live `api.razorpay.com` network calls made; Gateway SDK functions spied in tests |
| `006_rollback_backend_reliability_hardening.sql` | **NOT EXECUTED** | Reviewed by inspection only |

---

## 7. Remaining Limitations & Operational Requirements

1. **External Integrations (`UNCONFIGURED` / `LOCAL_DISK`):** SMS/Email/WhatsApp OTP & notification adapters and cloud object storage (`S3`/`CLOUDINARY`) remain outside scope and unconfigured for live vendor delivery; `MEDIA_PROVIDER=LOCAL_DISK` requires persistent disk or a cloud media adapter on Render.
2. **Scheduled Maintenance Caller:** Render deployments must configure an external cron calling `POST /api/internal/jobs/maintenance` with `x-cron-secret: <CRON_JOB_SECRET>` every 2–5 minutes.
3. **Database Migration Prerequisite on Target Databases (`db83994` & Local `BoutiqueStudioDB`):**
   - `BoutiqueStudioDB_Test` already has `001`–`006` applied.
   - Local development DB `BoutiqueStudioDB` (when used) and remote MonsterASP `db83994` must have pending migrations (`001`–`006`) + initial seeds applied cleanly before production traffic.
4. **Live Razorpay Key & Webhook Configuration:** Live `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` are still required in deployment environment variables before testing live online payments/refunds against `api.razorpay.com`.

---

## 8. Migration Requirements

- **No new SQL migration files** were added or altered in Phase 2.1 (`001`–`006` remain untouched).
- `BoutiqueStudioDB_Test` requires no further schema changes.
- Target staging/production environments (`db83994` on MonsterASP, and local `BoutiqueStudioDB` when active) must run `npm run db:migrate` (applying `001`–`006`) and `npm run db:seed` as standard deployment prerequisite (noting `01_create_app_login.sql` requires `sysadmin` and cannot run on shared MonsterASP SQL logins).

---

## 9. Security Implications

- **Prevented Financial Double-Refunds & Stale-Worker Clobbering:** Concurrent `RETRY_GATEWAY` requests are mutually excluded via `SERIALIZABLE` `'PROCESSING'` lease timestamps in SQL Server rather than in-memory locks, eliminating multi-tab and multi-worker duplicate refund risks.
- **Fail-Closed Gateway Verification:** Transient network or `5xx` errors while querying Razorpay never fall back to blind `createRazorpayRefund` execution; they fail closed with `STUCK_REFUND` tracking.
- **No Silent Reconciliation Blind Spots:** Contradictory asynchronous `refund.failed` webhooks arriving after `'REFUNDED'` settlement preserve settled balances while creating auditable `PaymentReconciliations` (`OTHER`) and `OrderStatusHistory` records, and `/api/health` surfaces both `'OPEN'` and `'UNDER_REVIEW'` reconciliations.
- **Database Isolation:** Automated integration suites refuse to run unless `DB_NAME === "BoutiqueStudioDB_Test"` and `DB_SERVER` targets localhost, protecting local development and remote MonsterASP production databases from accidental mutation.

---

## 10. Final Merge Readiness Statement

**Verdict: `READY TO MERGE` (Code, Schema & Automated Verification on `feature/backend-reliability-hardening`)**

All seven pre-merge defects (`REVIEW-001` through `REVIEW-007`) identified in `PHASE_2_FINAL_MERGE_REVIEW.md` are resolved and verified against local isolated SQL Server `BoutiqueStudioDB_Test` (`25/25` integration tests), `39/39` unit tests, `19/19` security tests, Prettier, TypeScript, ESLint, `job:maintenance`, and Next.js production build. Branch `feature/backend-reliability-hardening` is safe to merge into `main` when ready (subject to standard environment migration execution on `db83994` / `BoutiqueStudioDB`, external credential setup prior to go-live, and committing the subsequent Phase 2.2 test repeatability & audit reconciliation updates recorded in [`PHASE_2_2_FINAL_VERIFICATION.md`](file:///d:/GovindUncle/audit/PHASE_2_2_FINAL_VERIFICATION.md)).
