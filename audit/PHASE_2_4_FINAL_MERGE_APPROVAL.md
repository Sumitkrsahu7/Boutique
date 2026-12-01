# BOUTIQUE STUDIO PLATFORM — PHASE 2.4 FINAL MERGE APPROVAL REVIEW

**Repository:** `D:\GovindUncle` (`Sumitkrsahu7/Boutique`)
**Base Branch:** `main` (`8849c1d9c2c0aed3b306150cabd46ffe4584330d` / `8849c1d`)
**Feature Branch:** `feature/backend-reliability-hardening` (`697e0ae3e702f1bbb9c87bf37cf42a9d142e7092` / `697e0ae`)
**Review Scope:** Read-only audit of all changes between `main` (`8849c1d`) and `feature/backend-reliability-hardening` (`697e0ae` plus reviewed uncommitted Phase 2.2/2.3 working-tree updates in `tests/integration/db-concurrency.test.ts` and `audit/`)

---

## 1. Executive Verdict

**VERDICT: `APPROVED TO MERGE`**

All five merge-readiness criteria are satisfied:

1. **Zero Critical or High defects remain open** across database permissions, concurrency locks, payment capture/reconciliation, refund retry leases, Razorpay webhooks, SSR URL safety, RBAC, and fail-closed production configuration.
2. **Every Phase 1, Phase 2, Phase 2.1, Phase 2.2, and Phase 2.3 blocker is resolved**, including atomic refund lease/fencing, fail-closed reconciliations, `SP` lock ordering, and SQL error `229` cleanup verification in `tests/integration/db-concurrency.test.ts`.
3. **All uncommitted working-tree changes are accounted for and reviewed** (`tests/integration/db-concurrency.test.ts`, `audit/*.md`, and a `0`-line CRLF/LF stat mismatch on `src/database/repositories/commerce.repository.ts`). No unexplained modifications exist.
4. **Full local + SQL Server verification passed** on commit `697e0ae` + reviewed working-tree edits against local SQL Server `BoutiqueStudioDB_Test` (`localhost:1433`, least-privilege `boutique_app`), including back-to-back repeated integration runs and simultaneous `db-concurrency.test.ts` execution.
5. **Remaining observations are Medium/Low non-blocking hardening opportunities** plus standard external-sandbox/operational deployment prerequisites before promoting to Render + MonsterASP production.

> **Required Pre-Merge Hygiene Action:** Because the reviewed Phase 2.2/2.3 repeatability fixes in `tests/integration/db-concurrency.test.ts` and the `audit/` review documents currently reside in the uncommitted working tree on `feature/backend-reliability-hardening`, stage and commit those reviewed files onto `feature/backend-reliability-hardening` (and re-normalize CRLF/LF stat state on `src/database/repositories/commerce.repository.ts`) **before** merging `feature/backend-reliability-hardening` into `main`.

---

## 2. Git Branch & Commit Verification

Verified read-only without modifying `main`, commits, or working tree:

- **Current branch:** `feature/backend-reliability-hardening`
- **Local `HEAD`:** `697e0ae3e702f1bbb9c87bf37cf42a9d142e7092` (`697e0ae`)
- **Remote `origin/feature/backend-reliability-hardening`:** `697e0ae3e702f1bbb9c87bf37cf42a9d142e7092` (`697e0ae`) — synchronized with local `HEAD`
- **`main` and `origin/main`:** `8849c1d9c2c0aed3b306150cabd46ffe4584330d` (`8849c1d`) — untouched
- **Commit chain above `main`:** `aeb0a47` -> `2382112` -> `4c0030b` -> `697e0ae`
- **Working-tree status observed prior to creating this report:**
  - `M audit/MASTER_FINDINGS_REGISTER.md` (reviewed Phase 2.1/2.2/2.3 finding register updates)
  - `M audit/PHASE_2_1_REMEDIATION_REPORT.md` (reviewed remediation report updates)
  - `M audit/PHASE_2_FINAL_MERGE_REVIEW.md` (reviewed review note updates)
  - `M src/database/repositories/commerce.repository.ts` (`0`-line content diff vs `697e0ae`; CRLF->LF stat mismatch only after Prettier formatting on Windows `core.autocrlf`)
  - `M tests/integration/db-concurrency.test.ts` (reviewed Phase 2.2/2.3 cleanup error-handling & concurrent run isolation fixes)
  - `?? audit/FINAL_PRE_MERGE_VERIFICATION.md`
  - `?? audit/PHASE_2_2_FINAL_VERIFICATION.md`
  - `?? audit/PHASE_2_3_CLEANUP_REVIEW.md`
  - `?? audit/PHASE_2_4_FINAL_MERGE_APPROVAL.md` (this report)
- **Whitespace / patch hygiene:** `git diff --check` exited `0` (CRLF/LF notices only; no whitespace errors).

---

## 3. Complete Branch Diff Summary

Across `main..HEAD` (`8849c1d..697e0ae`):

- **Application, database, and tests (`src/`, `database/`, `tests/`):** `47 files changed, 6671 insertions(+), 1343 deletions(-)`
- **Total branch diff including docs/root:** `80 files changed, 7406 insertions(+), 4076 deletions(-)` (with 18 files under `docs/` untracked in `4c0030b`, and `IMAGE_LICENSES.md` preserved/moved to repository root)

Major functional areas changed on this branch:

1. **Database Schema, Stored Procedures & Least-Privilege Permissions:**
   - `database/migrations/005_security_integrity_remediation.sql` (lines 1–626)
   - `database/migrations/006_backend_reliability_hardening.sql` (lines 1–775)
   - `database/rollbacks/006_rollback_backend_reliability_hardening.sql` (lines 1–83)
2. **Transactional Commerce, Inventory & Refund Engine:**
   - `src/database/connection/tx.ts` (deadlock/lock-timeout `1205`/`1222` unwrapping, exponential jitter backoff retries, `retrySafe: false` support, `DB_BUSY` error mapping)
   - `src/database/repositories/commerce.repository.ts` (`checkoutCartAtomic`, `captureVerifiedGatewayPaymentTx`, `finalizeRefundSettlementTx`, `executeRefundReconciliationWorkflow`)
   - `src/database/repositories/admin.repository.ts` (atomic `Coupons.UsedCount` decrement prior to `sp_ReleaseInventoryForOrder`)
3. **Payment Gateway, Webhooks, Health & Internal Jobs:**
   - `src/backend/integrations/razorpay.ts`
   - `src/app/api/webhooks/razorpay/route.ts`
   - `src/app/api/v1/checkout/cart/route.ts`, `src/app/api/v1/payments/create-order/route.ts`, `src/app/api/v1/payments/verify/route.ts`, `src/app/api/v1/orders/[id]/cancel/route.ts`
   - `src/app/api/admin/refunds/route.ts`, `src/app/api/admin/reconciliations/route.ts`, `src/app/api/admin/orders/[id]/status/route.ts`
   - `src/app/api/internal/jobs/maintenance/route.ts`
   - `src/app/api/health/route.ts`
4. **Configuration, Correlation, Auth Guards & Upload Safety:**
   - `src/backend/config/env.ts`, `src/database/connection/env-loader.ts`, `src/proxy.ts`
   - `src/backend/auth/guards.ts`, `src/backend/integrations/storage.ts`
5. **Storefront SSR Metadata & Browser Checkout:**
   - `src/frontend/lib/storefront-data.ts` (`getSafeAppUrl()`), `src/app/layout.tsx`, `src/app/robots.ts`, `src/app/sitemap.ts`, `src/frontend/lib/razorpay-browser.ts`
6. **Automated Test Suite:**
   - Unit and security test suites (`39` unit tests, `19` security tests)
   - Integration tests against SQL Server (`tests/integration/db-concurrency.test.ts` plus 2 companion integration suites totaling `25` tests)

---

## 4. Findings Resolved (Phase 1 -> Phase 2 -> Phase 2.1 -> Phase 2.2 -> Phase 2.3)

| Phase | Defect / Risk | Verification of Fix | Status |
| :--- | :--- | :--- | :--- |
| **Phase 1 / 005** | Over-privileged `boutique_app` (`db_datawriter`), missing DB checks/uniques, weak TOTP replay guard | `005` drops `db_datawriter`, denies `UPDATE`/`DELETE` on 8 append-only audit/financial tables, denies `DELETE` on 9 core commerce/user tables, denies writes on RBAC/migration tables; adds `CK_Ord_PaidMax`, `CK_Pay_PaidMax`, `CK_Coupons_PercentMax`, `CK_OI_NonNeg`, `CK_Quo_Bounds`, `UX_Payments_OrderIdempotency`, `UQ_MeasurementConfirmations_ProfileVersion`, `LastUsedTotpStep` | **Resolved** |
| **Phase 2 / 006** | Deadlock-prone lock order between `InventoryVariants` and `MaterialReservations`; expired reservation cleanup vs in-flight payment creation; missing durable reconciliation & job logs | `006` enforces ascending `InventoryVariants` lock BEFORE `MaterialReservations` in `sp_ReserveInventoryForOrder` and `sp_ReleaseInventoryForOrder`, adds `sp_ConsumeInventoryForOrder`, adds `sp_getapplock` (`Boutique_ExpireStaleReservations`) + 5-min active payment grace window in `sp_ExpireStaleReservations`, creates `PaymentReconciliations` & `ScheduledJobRuns`, adds duplicate-guarded unique indexes (`UX_Refunds_GatewayRefundId`, `UX_PaymentTx_OneOrderPerPayment`, `UX_MaterialReservations_ActiveItem`) | **Resolved** |
| **Phase 2.1** | Concurrent refund retry race (`PATCH /api/admin/refunds`), stale worker fencing (`finalizeRefundSettlementTx`), fail-open reconciliation lookup, malformed SSR `APP_URL`, unauthenticated `/api/health` details, missing correlation propagation | `executeRefundReconciliationWorkflow` uses a `120s` DB claim lease + `expectedClaimUpdatedAtUtc` stale-worker fence; fail-closed gateway lookup handles `429`/`504`/`400`; `razorpay` webhook (`refund.failed` etc.) caps body at `256 KiB`, redacts PII in `PayloadJson`, enforces HMAC & dedup/retry on `FAILED`; `getSafeAppUrl()` validates `APP_URL` across `layout.tsx`/`robots.ts`/`sitemap.ts`; `proxy.ts` propagates `x-correlation-id`; `/api/health` is liveness-safe | **Resolved** |
| **Phase 2.2** | Uncommitted formatting/regression drift in `commerce.repository.ts`; non-idempotent fixture cleanup in `tests/integration/db-concurrency.test.ts` | `commerce.repository.ts` matches `697e0ae` with `0`-line content diff (`format:check` + `typecheck` + `lint` + `build` green); test fixtures isolated cleanly across consecutive runs | **Resolved** |
| **Phase 2.3** | Silent SQL error `229` permission suppression in `db-concurrency.test.ts` `cleanupStep()`, unverified fallback `UPDATE` row counts, shared `SlotDate` collisions under parallel runs | `cleanupStep()` verifies affected rows or verified absence, handles `229` only for approved immutability policies with verified fallback state/row checks (failing visibly on unapproved `229`, unexpected SQL errors, or unexpected `0`-row updates), without expanding `boutique_app` permissions; unique slot dates isolate parallel `db-concurrency.test.ts` runs | **Resolved** |

---

## 5. Findings Still Open

### Code / Architecture Observations (All Medium/Low — Non-Blocking)

1. **App vs DB clock skew on `120s` refund claim lease (`Medium` / edge-case):**
   In `src/database/repositories/commerce.repository.ts:2151`, lease age is computed in Node (`Date.now() - new Date(ref.UpdatedAtUtc).getTime()`), whereas `UpdatedAtUtc` is stamped by SQL Server `SYSUTCDATETIME()`. If an app host clock drifts `>= 120s` ahead of SQL Server, the lease window would expire prematurely. Using SQL `DATEDIFF` would remove cross-host clock assumptions.
2. **Partial-refund amount fallback tie-breaker (`Low`):**
   In `src/database/repositories/commerce.repository.ts:2230-2231`, `matchByAmt` fallback matches unlinked gateway refunds by amount without excluding sibling `GatewayRefundId`s already linked on other partial refunds for the same payment. SQL unique index `UX_Refunds_GatewayRefundId` blocks silent corruption (throwing unique conflict `2601` instead of duplicating).
3. **`POST /api/admin/refunds` Step 3 missing `expectedClaimUpdatedAtUtc` (`Low`):**
   In `src/app/api/admin/refunds/route.ts:409`, `finalizeRefundSettlementTx` is called without passing `expectedClaimUpdatedAtUtc` from Step 1 (mitigated by `12s` gateway HTTP timeout `<< 120s` lease duration, unlike `RETRY_GATEWAY` which already passes the fence).
4. **Coupon lock ordering in `sp_ExpireStaleReservations` (`Low`):**
   `database/migrations/006_backend_reliability_hardening.sql` updates `Coupons` at lines `745-748` without acquiring an upfront `Coupons WITH (UPDLOCK, HOLDLOCK)` lock in step 2 (minor relative to `checkoutCartAtomic`, since expiry only affects already-cancelled unpaid expired orders).

### Verification / Test Coverage Boundaries (Transparent Disclosure)

- HTTP route wrappers `/api/admin/refunds`, `/api/admin/reconciliations`, and `/api/internal/jobs/maintenance` are covered via repository/unit tests rather than dedicated `NextRequest` route-handler integration specs.
- `DUPLICATE_OR_EXCESS_CAPTURE` auto-refund + `PaymentReconciliations` + `ON_HOLD` path in `captureVerifiedGatewayPaymentTx` was verified by direct code inspection rather than a dedicated integration spec.
- Live external Razorpay API calls, live webhook deliveries, live SMS/OTP, email, and remote S3/media uploads were **not** executed in this offline local verification environment (Razorpay gateway calls in integration specs used spied/stubbed SDK methods).

---

## 6. Critical / High / Medium / Low Findings Table

| Severity | Count | Area | Summary | Merge Blocker? |
| :--- | :---: | :--- | :--- | :---: |
| **Critical** | 0 | All | None open | No |
| **High** | 0 | All | None open | No |
| **Medium** | 1 | `commerce.repository.ts:2151` | Node `Date.now()` vs SQL `SYSUTCDATETIME()` comparison for `120s` refund lease expiry | No |
| **Low** | 3 | `commerce.repository.ts:2230-2231`, `refunds/route.ts:409`, `006_backend_reliability_hardening.sql:745-748` | Partial-refund `matchByAmt` filter, `POST` finalize fence omission (`12s << 120s`), and `sp_ExpireStaleReservations` `Coupons` lock order | No |
| **Info** | 2 | Working tree & external providers | Uncommitted reviewed test/audit files must be committed before `git merge`; live external provider calls unexecuted locally | Pre-merge git hygiene / deploy checklist |

---

## 7. Migration Review (`005`, `006`, and `006` Rollback)

Inspected in full (not executed during review):

- **[database/migrations/005_security_integrity_remediation.sql](file:///d:/GovindUncle/database/migrations/005_security_integrity_remediation.sql) (lines 1–626):**
  - Schema hardening: adds `PendingMfaSecretEncrypted` and `LastUsedTotpStep`; unique constraint `UQ_MeasurementConfirmations_ProfileVersion`; bounds/financial check constraints `CK_Ord_PaidMax`, `CK_Pay_PaidMax`, `CK_Coupons_PercentMax`, `CK_OI_NonNeg`, `CK_Quo_Bounds`; `UX_Payments_OrderIdempotency (OrderId, IdempotencyKey)`; `IX_MaterialReservations_Expiry`.
  - Procedure hardening: `sp_ReserveInventoryForOrder`, `sp_ExpireStaleReservations`, `sp_BookAppointmentSlot`, `usp_ConsumeRateLimit`.
  - Least-privilege RBAC: drops `db_datawriter` from `boutique_app`; denies `UPDATE`/`DELETE` on `AuditLogs`, `OrderStatusHistory`, `StockMovements`, `InventoryAdjustments`, `DesignRequestHistory`, `MeasurementHistory`, `QuotationApprovals`, `CouponUsage`; denies `INSERT, UPDATE, DELETE` on `SchemaMigrations`, `Roles`, `Permissions`, `RolePermissions`; denies `DELETE` on `Orders`, `OrderItems`, `Payments`, `PaymentTransactions`, `PaymentWebhookEvents`, `Refunds`, `Users`, `CustomerProfiles`, `StaffProfiles`.
- **[database/migrations/006_backend_reliability_hardening.sql](file:///d:/GovindUncle/database/migrations/006_backend_reliability_hardening.sql) (lines 1–775):**
  - Webhook & operations tables/columns: adds `5` columns to `PaymentWebhookEvents` + `IX_PaymentWebhookEvents_Status`; creates `dbo.PaymentReconciliations` (`CK_PRec_Type`, `CK_PRec_Status`, `UX_PaymentReconciliations_GwPay`, `UX_PaymentReconciliations_GwRef`) and `dbo.ScheduledJobRuns` (`CK_SJR_Status`, `IX_ScheduledJobRuns_NameStarted`).
  - Duplicate-guarded unique & performance indexes: `IX_Payments_OrderStatusCreated`, `IX_Refunds_PaymentStatus`, `IX_Refunds_StatusCreated`, `UX_Refunds_GatewayRefundId`, `UX_PaymentTx_OneOrderPerPayment`, `UX_MaterialReservations_ActiveItem`.
  - Deadlock-safe stored procedures: locks `InventoryVariants` ascending BEFORE `MaterialReservations` in `sp_ReserveInventoryForOrder` and `sp_ReleaseInventoryForOrder`; adds `sp_ConsumeInventoryForOrder`; serializes `sp_ExpireStaleReservations` via `sp_getapplock` (`Boutique_ExpireStaleReservations`, `@SkipIfLocked`, `@ProcessedCount OUTPUT`) and skips reservations within a 5-minute active payment grace window.
  - Least-privilege grants: grants `SELECT, INSERT, UPDATE` + `DENY DELETE` on `PaymentReconciliations` and `ScheduledJobRuns`, plus `EXECUTE` on `sp_ConsumeInventoryForOrder` for `boutique_app`.
- **[database/rollbacks/006_rollback_backend_reliability_hardening.sql](file:///d:/GovindUncle/database/rollbacks/006_rollback_backend_reliability_hardening.sql) (lines 1–83):**
  - Drops `sp_ConsumeInventoryForOrder`, restores `005` stored procedures, drops `006` indexes/tables/columns cleanly for controlled rollback if needed.
  - Note: Production DB (`db83994` / `BoutiqueStudioDB`) was **not** touched or migrated during this review.

---

## 8. Test Evidence

All checks below were executed cleanly against `697e0ae` + the reviewed uncommitted Phase 2.2/2.3 updates without modifying application source or production DBs:

| Check / Command | Target / Test Mode | Result | Observed Details |
| :--- | :--- | :--- | :--- |
| `npm run format:check` | Codebase formatting | **PASS** (`exit 0`) | Clean across workspace |
| `npm run typecheck` | TypeScript compiler | **PASS** (`exit 0`) | Zero type errors |
| `npm run lint` | ESLint | **PASS** (`exit 0`) | Clean |
| `npm run test:unit` | Mocked DB pool / storefront helpers | **PASS** (`exit 0`) | `39/39` passing across `5` files (mocked DB) |
| `npm run test:security` | Security unit/guard checks | **PASS** (`exit 0`) | `19/19` passing in `1` file |
| `npm run test:integration` (Run 1) | Local SQL Server `BoutiqueStudioDB_Test` (`localhost:1433`, `boutique_app`), Razorpay SDK spied | **PASS** (`exit 0`) | `25/25` passing across `3` files in `19.69s` |
| `npm run test:integration` (Run 2) | Repeated `BoutiqueStudioDB_Test` run, zero manual DB cleanup between runs | **PASS** (`exit 0`) | `25/25` passing across `3` files in `23.02s` |
| Simultaneous `db-concurrency.test.ts` (Job 1 & Job 2) | Two parallel runs started simultaneously (`07:29:33`) against `BoutiqueStudioDB_Test` (`boutique_app`) | **PASS** (`ExitCode 0` / `0`) | `3/3` in `4.02s` & `3/3` in `3.97s` |
| `npm run job:maintenance` | Real local SQL Server `BoutiqueStudioDB_Test` (`boutique_app`) | **PASS** (`exit 0`) | `jobRunId: "27"`, `ok: true`, `240ms` |
| `npm run build` | Production `Next.js 16.4.6` compilation | **PASS** (`exit 0`) | `76/76` routes compiled cleanly |
| `git diff --check` | Working tree vs `HEAD` | **PASS** (`exit 0`) | No whitespace errors |

**Not executed locally:** Live network calls to Razorpay checkout/refund endpoints, external Razorpay webhook delivery, live OTP/Email/WhatsApp gateways, and S3/cloud media storage.

---

## 9. Security & Financial Integrity Assessment

- **Authentication, MFA, Rate Limiting & RBAC:**
  - `src/backend/auth/guards.ts`: bounded shared SQL rate limiter (`dbo.usp_ConsumeRateLimit` with 10,000-key bounded in-memory fallback), privileged MFA role enforcement (`SUPER_ADMIN`, `MANAGER`, `ACCOUNTANT`).
  - `src/app/api/admin/orders/[id]/status/route.ts`: restricts `READY_FOR_PICKUP` transitions (`SUPER_ADMIN`/`MANAGER`/`pickup.verify`/`orders.assign_production`) and enforces `enforceAdvancePaid: true`.
  - `src/app/api/internal/jobs/maintenance/route.ts`: requires timing-safe `Bearer CRON_JOB_SECRET` (`>= 16` chars) or `requireAdmin("settings.manage")`, with audit logging.
  - `src/app/api/v1/orders/[id]/cancel/route.ts`: authenticates customer session (`requireCustomer()`), scopes cancellation strictly by `auth.session.customerProfileId`, requires `acknowledgedNonRefundableAdvance`, and records `CUSTOMER_ORDER_CANCEL_REQUESTED` audit log.
  - `src/backend/config/env.ts`: fails closed in production if secrets are `< 32` chars or dev defaults, if `DB_ENCRYPT !== true`, if remote `DB_TRUST_SERVER_CERT !== false`, if `REQUIRE_PRIVILEGED_MFA === false`, or if `ALLOW_DEV_OTP_CONSOLE !== false`.
- **Upload Validation:**
  - `src/backend/integrations/storage.ts`: validates magic bytes (`JPEG`, `PNG`, `WEBP`, `PDF`), enforces PDF `%%EOF` & rejects `/JavaScript`, `/JS`, `/OpenAction`, `/AA`, `/Launch`, `/EmbeddedFile`, `/RichMedia`, and bounds raster dimensions (`<= 8000x8000 px`, `<= 40,000,000` input pixels via `sharp`).
- **Financial, Inventory & Concurrency Integrity:**
  - `checkoutCartAtomic`: pre-locks `InventoryVariants` in ascending order, uses scoped checkout idempotency keys, computes proportional GST (`computeInclusiveGst` / `computeExclusiveGst`) and discount allocation, and retries `1205` deadlocks cleanly when safe (`tx.ts`).
  - `captureVerifiedGatewayPaymentTx`: canonical lock order `Orders -> Payments -> PaymentTransactions`, verifies amount and currency match, and diverts `nonPayable || wouldExceedTotal` captures to `PENDING_APPROVAL` refund + `PaymentReconciliations` + `ON_HOLD`.
  - `executeRefundReconciliationWorkflow` & `finalizeRefundSettlementTx`: enforce `120s` DB claim lease, `expectedClaimUpdatedAtUtc` stale-worker fence, fail-closed lookup (`429`/`504`/`400`), and contradictory `REFUNDED` + `FAILED` conflict quarantine.
  - `src/app/api/webhooks/razorpay/route.ts`: enforces HMAC verification, `256 KiB` body limit, PII redaction in `PayloadJson`, `PaymentWebhookEvents` dedup with safe retry on `FAILED`, and contradictory refund conflict logging.
- **Least-Privilege DB Posture:** `boutique_app` has no `db_datawriter` role and is blocked from `DELETE` on core/audit/financial/reconciliation tables and all writes on RBAC/migration tables.

---

## 10. Production Deployment Prerequisites

Before deploying `main` to production (Render + MonsterASP `db83994`):

1. **Apply SQL migrations in order** during maintenance window against `db83994` using elevated migration credentials (never `boutique_app`):
   - `database/migrations/005_security_integrity_remediation.sql`
   - `database/migrations/006_backend_reliability_hardening.sql`
   - Verify pre-flight duplicate checks succeed cleanly for `UX_Refunds_GatewayRefundId`, `UX_PaymentTx_OneOrderPerPayment`, `UX_MaterialReservations_ActiveItem`, and `UX_PaymentReconciliations_*`.
2. **Verify Render production environment variables** satisfy `src/backend/config/env.ts` fail-closed rules:
   - `NODE_ENV=production`
   - `APP_URL=https://<canonical-domain>` (valid HTTPS origin for SEO/metadata/redirects)
   - Strong `>= 32` char secrets for `SESSION_SIGNING_SECRET`, `OTP_HMAC_SECRET`, `MFA_ENCRYPTION_KEY`
   - `CRON_JOB_SECRET` (`>= 16` chars) configured for `/api/internal/jobs/maintenance` scheduler
   - `DB_ENCRYPT=true`, `DB_TRUST_SERVER_CERT=false` (remote MonsterASP TLS)
   - `REQUIRE_PRIVILEGED_MFA` enabled (`true`) and `ALLOW_DEV_OTP_CONSOLE` disabled (`false`)
   - Live `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`
3. **Configure Razorpay Dashboard Webhook:** enable webhook secret matching `RAZORPAY_WEBHOOK_SECRET` for `payment.authorized`, `payment.failed`, `payment.captured`, `refund.created`, `refund.processed`, and `refund.failed`.
4. **Configure recurring maintenance trigger** against `POST /api/internal/jobs/maintenance` with `Authorization: Bearer <CRON_JOB_SECRET>`.
5. **Run post-deploy smoke test** (one real Razorpay test-mode checkout + webhook delivery + `/api/health` + `/api/internal/jobs/maintenance` check).

---

## 11. Explicit Merge Recommendation

**Recommendation: `APPROVED TO MERGE` — ready to merge `feature/backend-reliability-hardening` into `main` once the reviewed working-tree changes are committed onto `feature/backend-reliability-hardening`.**

Exact safe merge sequence (for operator execution after reviewing this report):

1. Inspect `git status` and restore/refresh line-ending stat only if needed on `src/database/repositories/commerce.repository.ts` (since it has a `0`-line content diff against `697e0ae`).
2. Stage and commit the reviewed Phase 2.2/2.3 working-tree updates (`tests/integration/db-concurrency.test.ts` and `audit/*.md`) on `feature/backend-reliability-hardening`, and push `origin/feature/backend-reliability-hardening`.
3. Re-run `npm run test:unit`, `npm run test:security`, `npm run test:integration`, and `npm run build` on the clean final commit if extra sign-off is desired (already passed identically on the reviewed working tree).
4. Merge `feature/backend-reliability-hardening` into `main` using a standard merge commit (`--no-ff`) or fast-forward per repository policy without rewriting existing Phase 2 commits, then push `main`.
