# Backend Integration & Stress Test Report (`audit/BACKEND_INTEGRATION_TEST_REPORT.md`)

**Date:** 2026-11-30  
**Target Database:** Isolated SQL Server 2022 test DB `BoutiqueStudioDB_Test` (`tcp:localhost,1433`, login `boutique_app`)  
**Suites Executed:** `tests/unit`, `tests/security`, `tests/integration`

---

## 1. Execution Matrix (Run After Final Code Edit)

| Command | Scope | Result | Timing / Notes |
|---|---|---|---|
| `npm run format:check` | Prettier (`src/**/*.{ts,tsx,css}`, `tests/**/*.ts`) | **PASS** (`0` unformatted files) | Verified cleanly |
| `npm run typecheck` | `tsc --noEmit` | **PASS** (`0` errors) | Strict TypeScript |
| `npm run lint` | `eslint .` | **PASS** (`0` warnings/errors) | Next.js + TS rules |
| `npm run test:unit` | `4` test files (`money`, `validation-schemas`, `security-workflows`, `backend-reliability`) | **PASS (`34/34`)** | `3.44s`; `tests/unit/backend-reliability.test.ts` uses mocked SQL pool for unit-level `tx.ts` checks |
| `npm run test:security` | `tests/security/security-controls.test.ts` | **PASS (`19/19`)** | `2.42s` |
| `DB_NAME=BoutiqueStudioDB_Test npm run test:integration` | `3` real SQL Server test files (`db-concurrency`, `end-to-end-workflows`, `backend-reliability`) | **PASS (`19/19`)** | `13.85s` against real SQL Server (`boutique_app` least-privilege user); external Razorpay HTTP client spied in payment concurrency specs |
| `DB_NAME=BoutiqueStudioDB_Test npm run job:maintenance` | `src/database/scripts/run-jobs.ts` | **PASS (`exit 0`)** | Recorded `ScheduledJobRuns` `jobRunId=2`, `Status='SUCCEEDED'` |
| `npm run build` | `next build --webpack` (`Next.js 16.4.6`) | **PASS** | `76/76` pages built cleanly |

---

## 2. Live SQL Concurrency & Integrity Tests Verified ([`backend-reliability.test.ts`](file:///d:/GovindUncle/tests/integration/backend-reliability.test.ts))

1. **20 Concurrent Checkouts for 10 Units (`1877ms`):** `10` fulfilled, `10` rejected with `AppDatabaseError("INSUFFICIENT_STOCK")`; `OnHand=10`, `Reserved=10`, `Available=0`.
2. **Coupon `MaxTotalUses = 1` Under 5-Way Concurrency (`581ms`):** `1` order created with coupon, `4` rejected (`INVALID_COUPON`), `UsedCount = 1`.
3. **5-Minute In-Flight Payment Grace Window & Parallel Expiry (`487ms`):** Expired reservations with recent `PENDING` payment kept `ReservedQuantity = 2`; once pushed past grace window, parallel `expireStaleReservationsBestEffort({ skipIfLocked: true })` runs released stock once and set `Order.Status = 'CANCELLED'`.
4. **Duplicate Customer Cancellation (`301ms`):** `1` ok, `1` conflict; `ReservedQuantity = 0`, `Available = 3`.
5. **Pickup Consumption Idempotency & Admin Negative Adjustment Guard (`419ms`):** Admin stock decrease below `ReservedQuantity` rejected; double `sp_ConsumeInventoryForOrder` deducted `OnHand` (`4 -> 2`) and `Reserved` (`2 -> 0`) once.
6. **Multi-Tab `/create-order` Concurrency & Verify/Webhook Capture Race (`1496ms`):** `3` concurrent tabs with distinct keys invoked mocked `createRazorpayOrder` **once**, returned `1` created + `2` `PAYMENT_CREATION_IN_PROGRESS`; follow-up 4th tab reused same `GatewayOrderId`; parallel verify + webhook captured order `PaidAmount` **once** (`alreadyCaptured` flags `[false, true]`).
7. **Late Capture After Cancellation Reconciliation (`557ms`):** Created `LATE_CAPTURE_AFTER_CANCEL` in `dbo.PaymentReconciliations` + auto `PENDING_APPROVAL` refund without breaching `CK_Ord_PaidMax`; duplicate `finalizeRefundSettlementTx` call did not subtract twice.
8. **Amount Mismatch, Out-of-Order `FAILED -> CAPTURED`, Maintenance Job & Partial Goodwill Refund (`734ms`):** Rejected tampered paise amount with `AMOUNT_MISMATCH`; recovered `FAILED -> CAPTURED` capture cleanly; logged `ScheduledJobRuns` `SUCCEEDED`; partial `QUALITY_REMEDY` refund preserved `MATERIAL_PREPARATION` status.
9. **Genuine SQL Server `1205` Deadlock Cycle Recovery (`3679ms`):** Parallel connections locked `Variant A -> B` and `Variant B -> A` simultaneously; SQL Server killed one victim with error `1205`, `tx.ts` logged `sql_deadlock_retry` and retried, and both workers committed cleanly (`attemptsA + attemptsB >= 3`).

---

## 3. Not Executed / Scope Boundaries

- Live Razorpay sandbox/production HTTPS calls (`api.razorpay.com`), live SMS/WhatsApp/SMTP provider deliveries, and HTTP load testing against a multi-instance Kubernetes/PM2 cluster were **NOT EXECUTED** (no external live credentials or multi-node deployment present locally; tests exercised real SQL Server + repositories with spied Razorpay calls where gateway responses were simulated).
- `BoutiqueStudioDB` (user dev DB) was intentionally **NOT MUTATED** during integration testing.
