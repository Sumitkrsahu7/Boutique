# Database Deadlock & Transaction Report (`audit/DATABASE_DEADLOCK_AND_TRANSACTION_REPORT.md`)

**Date:** 2026-11-30  
**Target Modules:** [`tx.ts`](file:///d:/GovindUncle/src/database/connection/tx.ts), [`pool.ts`](file:///d:/GovindUncle/src/database/connection/pool.ts), [`commerce.repository.ts`](file:///d:/GovindUncle/src/database/repositories/commerce.repository.ts), [`admin.repository.ts`](file:///d:/GovindUncle/src/database/repositories/admin.repository.ts), [`006_backend_reliability_hardening.sql`](file:///d:/GovindUncle/database/migrations/006_backend_reliability_hardening.sql)

---

## 1. Global Canonical Lock Hierarchy

To eliminate cross-procedure ABBA lock cycles under `SERIALIZABLE` and `UPDLOCK, HOLDLOCK`, all transactional repositories and stored procedures follow this strict acquisition hierarchy:

1. `dbo.Carts` & `dbo.CartItems` *(customer-scoped)*
2. `dbo.Orders` *(ascending `OrderId` for batches)*
3. `dbo.Coupons` *(ascending `CouponId`)*
4. `dbo.Payments` -> `dbo.PaymentTransactions` -> `dbo.Refunds`
5. `dbo.InventoryVariants` *(ascending `InventoryVariantId`)*
6. `dbo.MaterialReservations` *(ascending `MaterialReservationId`)*

*(Append-only `INSERT` targets such as `OrderStatusHistory`, `StockMovements`, `PaymentReconciliations`, and `AuditLogs` are written last or post-commit.)*

---

## 2. Specific Deadlock & Contention Patterns Eliminated

1. **Checkout `S -> X` Upgrade Deadlock (Discovered via Live SQL Stress Test):**
   - *Before:* `checkoutCartAtomic` scanned `dbo.Payments` and `dbo.InventoryVariants` with plain `SELECT` under `SERIALIZABLE`, acquiring `RangeS-S` / `S` locks across concurrent callers before attempting `X` upgrades (`INSERT INTO Payments` and `UPDATE InventoryVariants` in `sp_ReserveInventoryForOrder`), failing `18/20` requests in 20-way burst stress testing.
   - *After:* Pre-insert reads use `WITH (READCOMMITTED)`, and `InventoryVariants` rows are locked upfront with `WITH (UPDLOCK, HOLDLOCK)` sorted by `InventoryVariantId ASC` prior to inserting `Orders` / `Payments`.
   - *Verified Result:* `20/20` concurrent checkouts completed in `1.88s` (`10` committed orders, `10` deterministic `INSUFFICIENT_STOCK` rejections, zero retry exhaustion).

2. **`sp_ReserveInventoryForOrder` vs Release/Expiry Lock Inversion:**
   - *Before:* `sp_ReserveInventoryForOrder` checked `MaterialReservations` *before* locking `InventoryVariants`; release/expiry did the reverse.
   - *After:* All stored procedures in `006_backend_reliability_hardening.sql` lock `InventoryVariants ASC` before `MaterialReservations ASC`.

3. **Order Cancellation Coupon Lock Ordering (`updateOrderStatusAdmin` & `finalizeRefundSettlementTx`):**
   - Moved `dbo.Coupons` `UsedCount` decrement *before* `dbo.sp_ReleaseInventoryForOrder` so `Orders -> Coupons -> InventoryVariants -> MaterialReservations` is preserved identically across expiry, customer cancellation, admin cancellation, and refund finalization.

4. **Lazy Reservation Expiry Storm:**
   - `sp_ExpireStaleReservations` acquires transaction-scoped `sp_getapplock` (`@Resource = N'Boutique_ExpireStaleReservations'`). Lazy callers pass `@SkipIfLocked = 1` (`0ms` wait timeout) so concurrent checkouts never pile up waiting behind cleanup batches.

---

## 3. Bounded Deadlock Retry Engine ([`tx.ts`](file:///d:/GovindUncle/src/database/connection/tx.ts))

- `isRetryableDeadlockError` checks both top-level `err.number === 1205` and Tedious nested `err.originalError?.number === 1205`.
- `withTransaction` supports `TransactionOptions` (`isolation`, `maxRetries` default `4`, `deadlineMs` default `20_000`, `retrySafe`, `operationName`).
- Exponential jittered backoff: `computeJitteredBackoffMs` bounded `[10ms .. 600ms]`.
- `retrySafe: false` disables retries for non-idempotent side effects; transactions > `2500ms` emit structured `slow_sql_transaction` warnings.
- Exhausted lock waits / deadlocks (`1205`, `1222`) unwrap `originalError?.number` cleanly in `mapSqlError` and raise structured `AppDatabaseError("DB_BUSY")` (mapped to HTTP `503` retryable response in `/api/v1/checkout/cart`).
- **Real SQL Verification:** Multi-connection `deadlock_cycle_A` / `deadlock_cycle_B` integration test intentionally provoked SQL Server `1205` across `InventoryVariants` rows in `BoutiqueStudioDB_Test`; `withTransaction` detected `1205`, rolled back the victim cleanly, logged `sql_deadlock_retry`, and committed both transactions (`attemptsA + attemptsB >= 3`).
