# Backend Reliability Audit — Phase 2 (`audit/BACKEND_RELIABILITY_AUDIT.md`)

**Date:** 2026-11-30  
**Branch:** `feature/backend-reliability-hardening` (branched from `main` @ `8849c1d`)  
**Scope:** End-to-end backend concurrency, deadlock prevention, payment & refund integrity, inventory reservation lifecycle, SQL Server hardening, scheduled maintenance, and observability.

---

## 1. Executive Assessment

Phase 2 deep-audited the Phase 1 remediation baseline (`8849c1d`) against 15 real-world failure scenarios—simultaneous last-unit checkouts, reservation expiry racing against Razorpay capture, multi-tab payment creation, duplicate/out-of-order/post-cancellation Razorpay webhooks, concurrent admin refunds, gateway timeouts, and SQL Server `1205` deadlocks.

While Phase 1 closed direct authorization and validation vulnerabilities (`AUD-001`–`AUD-051`), Phase 2 testing and code inspection uncovered **12 additional concurrency, lock-ordering, and crash-recovery defects** (`P2-001`–`P2-012` in [`MASTER_FINDINGS_REGISTER.md`](file:///d:/GovindUncle/audit/MASTER_FINDINGS_REGISTER.md)):

1. **Checkout `S -> X` Conversion Deadlock Under 20-Way Load (`P2-001`):** Revealed directly during live SQL Server concurrency stress testing! Inside [`checkoutCartAtomic`](file:///d:/GovindUncle/src/database/repositories/commerce.repository.ts), reading `dbo.Payments` and `dbo.InventoryVariants` without `UPDLOCK`/`READCOMMITTED` hints inside a `SERIALIZABLE` transaction caused multiple concurrent checkouts to take shared (`S` / `RangeS-S`) locks first and then deadlock attempting to upgrade (`S -> X`) inside `sp_ReserveInventoryForOrder` and `INSERT INTO dbo.Payments`. Fixed by using `WITH (READCOMMITTED)` on pre-insert lookups and pre-locking sorted `dbo.InventoryVariants` (`WITH (UPDLOCK, HOLDLOCK)`) before inserting orders/payments.
2. **Global Lock Inversion Across Inventory Procs (`P2-002`):** `sp_ReserveInventoryForOrder` previously locked `MaterialReservations` before `InventoryVariants`, whereas `sp_ReleaseInventoryForOrder` and `sp_ExpireStaleReservations` locked `InventoryVariants` or `Orders` in varying sequences. Standardized in [`006_backend_reliability_hardening.sql`](file:///d:/GovindUncle/database/migrations/006_backend_reliability_hardening.sql).
3. **Unserialized Lazy Reservation Expiry & Missing In-Flight Payment Grace Window (`P2-003`):** Concurrent `expireStaleReservationsBestEffort()` calls could contend in `sp_ExpireStaleReservations` and expire unpaid reservations right while a user was mid-checkout on Razorpay. Fixed via `sp_getapplock` (`@Resource = N'Boutique_ExpireStaleReservations'`, `@SkipIfLocked`) plus a 5-minute grace window covering both active `PaymentTransactions.GatewayOrderId` and in-flight `Payments.Status = 'PENDING'` attempts.
4. **Multi-Tab Gateway Order Thrash (`P2-004`):** `createPaymentOrderForCustomer` failed Tab A's live Razorpay order if Tab B started a second `/create-order` request, or ran parallel gateway `orders.create` calls. Refactored with a `'PENDING'` short-lived mutex (`<45s`), open-intent reuse (`<25m`), and `PAYMENT_CREATION_IN_PROGRESS` (`409` + `Retry-After: 2`).
5. **Non-Transactional Gateway/DB Reconciliation Gaps (`P2-005`, `P2-006`, `P2-007`):** Late captures after expiry/cancellation, duplicate/excess captures (`PaidAmount + Amt > TotalAmount`), ambiguous Razorpay refund timeouts, and `PaymentWebhookEvents` retries were split across client vs webhook logic or lacked durable reconciliation queues. Unified in `captureVerifiedGatewayPaymentTx`, `finalizeRefundSettlementTx`, [`dbo.PaymentReconciliations`](file:///d:/GovindUncle/database/migrations/006_backend_reliability_hardening.sql), and [`/api/admin/reconciliations`](file:///d:/GovindUncle/src/app/api/admin/reconciliations/route.ts).
6. **Manual Inventory Consumption Loop & Coupon/Lock-Order Edge Cases (`P2-008`, `P2-009`):** Replaced manual reservation loop inside `verifyAndConfirmPickup` with atomic [`dbo.sp_ConsumeInventoryForOrder`](file:///d:/GovindUncle/database/migrations/006_backend_reliability_hardening.sql); prevented double-decrementing `Coupons.UsedCount` on late refund of already-cancelled orders (`finalizeRefundSettlementTx`); enforced `Coupons` before `sp_ReleaseInventoryForOrder` in [`updateOrderStatusAdmin`](file:///d:/GovindUncle/src/database/repositories/admin.repository.ts).
7. **Deadlock Exception Unwrapping & Correlation Telemetry (`P2-010`, `P2-011`, `P2-012`):** Updated `mapSqlError` in [`tx.ts`](file:///d:/GovindUncle/src/database/connection/tx.ts) to inspect both `err.number` and `err.originalError?.number`, added jittered retry deadlines + `DB_BUSY` (`503`), added `withGatewayTimeout` (`12s`) + `classifyGatewayError` in [`razorpay.ts`](file:///d:/GovindUncle/src/backend/integrations/razorpay.ts), added `AsyncLocalStorage` correlation IDs ([`request-context.ts`](file:///d:/GovindUncle/src/backend/config/request-context.ts), [`logger.ts`](file:///d:/GovindUncle/src/backend/config/logger.ts), [`proxy.ts`](file:///d:/GovindUncle/src/proxy.ts)), and added scheduled maintenance tracking ([`dbo.ScheduledJobRuns`](file:///d:/GovindUncle/database/migrations/006_backend_reliability_hardening.sql), [`/api/internal/jobs/maintenance`](file:///d:/GovindUncle/src/app/api/internal/jobs/maintenance/route.ts), [`run-jobs.ts`](file:///d:/GovindUncle/src/database/scripts/run-jobs.ts)).

---

## 2. Verification Summary After Final Code Edits

- **TypeScript (`npm run typecheck`):** PASS (`0` errors)
- **ESLint (`npm run lint`):** PASS (`0` warnings/errors)
- **Prettier (`npm run format:check`):** PASS (`All matched files use Prettier code style!`)
- **Unit Tests (`npm run test:unit`):** `4` files, `34/34` PASS (`money`, `validation-schemas`, `security-workflows`, `backend-reliability`)
- **Security Tests (`npm run test:security`):** `1` file, `19/19` PASS (`security-controls`)
- **SQL Server Integration & Stress Suite (`DB_NAME=BoutiqueStudioDB_Test npm run test:integration`):** `3` files, `19/19` PASS on isolated SQL Server 2022 `BoutiqueStudioDB_Test` (`db-concurrency`, `end-to-end-workflows`, `backend-reliability`)
- **CLI Maintenance Job (`DB_NAME=BoutiqueStudioDB_Test npm run job:maintenance`):** PASS (`exit 0`, logged `ScheduledJobRuns` `Status = 'SUCCEEDED'`)
- **Production Build (`npm run build`):** PASS (`next build --webpack`, Next.js `16.4.6`, `76/76` pages generated)
