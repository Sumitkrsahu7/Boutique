# Inventory Concurrency Report (`audit/INVENTORY_CONCURRENCY_REPORT.md`)

**Date:** 2026-11-30  
**Target Modules:** [`commerce.repository.ts`](file:///d:/GovindUncle/src/database/repositories/commerce.repository.ts), [`admin.repository.ts`](file:///d:/GovindUncle/src/database/repositories/admin.repository.ts), [`006_backend_reliability_hardening.sql`](file:///d:/GovindUncle/database/migrations/006_backend_reliability_hardening.sql)

---

## 1. Inventory Model & Invariants Enforced

| Table / Column | Invariant Enforced | Mechanism |
|---|---|---|
| `dbo.InventoryVariants` | `OnHandQuantity >= 0`, `ReservedQuantity >= 0`, `OnHandQuantity >= ReservedQuantity`, computed `AvailableQuantity = OnHandQuantity - ReservedQuantity` (`PERSISTED`) | SQL `CHECK` constraints (`CK_InvVar_OnHand`, `CK_InvVar_Reserved`, `CK_InventoryVariants_NoNegativeAvailable`) |
| `dbo.MaterialReservations` | At most one `RESERVED` row per `(OrderId, InventoryVariantId, OrderItemId)` when `OrderItemId IS NOT NULL` | Unique filtered index `UX_MaterialReservations_ActiveItem` |
| `dbo.StockMovements` | Immutable audit ledger (`RESERVE`, `RELEASE`, `SALE_DEDUCT`, `ADJUSTMENT`) | Append-only grants; `DENY UPDATE, DELETE` for `boutique_app` |

---

## 2. Stored Procedure & Checkout Hardening

### A. `dbo.sp_ReserveInventoryForOrder` ([`006_backend_reliability_hardening.sql`](file:///d:/GovindUncle/database/migrations/006_backend_reliability_hardening.sql#L256))
- **Global Lock Order:** Always locks `dbo.InventoryVariants iv WITH (UPDLOCK, HOLDLOCK)` *before* checking/inserting `dbo.MaterialReservations`.
- Validates `AvailableQuantity >= @Quantity` (throws SQL error `50001` -> `AppDatabaseError("INSUFFICIENT_STOCK")`).
- Preserves idempotency when `@OrderItemId IS NOT NULL` (`EXISTS (... Status = 'RESERVED')`) while permitting order-level multi-reservation stress contracts (`@OrderItemId IS NULL`).

### B. `checkoutCartAtomic` Pre-Locking & Range-Lock Removal ([`commerce.repository.ts`](file:///d:/GovindUncle/src/database/repositories/commerce.repository.ts#L533))
- **Root Cause Fixed:** Under 20-way simultaneous load against a single SKU, `SERIALIZABLE` `SELECT` queries on `dbo.Payments` and `dbo.InventoryVariants` without `UPDLOCK` caused `S -> X` conversion deadlocks (`RangeS-S` / `S` locks held across multiple callers upgrading to `X`).
- **Fix Applied:**
  - Read-only / unique idempotency checks (`dbo.Payments` / `dbo.Orders`, `dbo.ProductVariants`, `dbo.Products`, `dbo.BusinessSettings`) use `WITH (READCOMMITTED)`.
  - Customer `dbo.Carts` / `dbo.CartItems` and optional `dbo.Coupons` are locked with `(UPDLOCK, HOLDLOCK)`.
  - Distinct `InventoryVariantId` rows are sorted ascending and explicitly locked with `(UPDLOCK, HOLDLOCK)` *before* inserting `Orders`, `OrderItems`, or calling `sp_ReserveInventoryForOrder`.

### C. `dbo.sp_ConsumeInventoryForOrder` ([`006_backend_reliability_hardening.sql`](file:///d:/GovindUncle/database/migrations/006_backend_reliability_hardening.sql#L397))
- Atomically locks `InventoryVariants` ascending, updates `OnHandQuantity -= Qty` and `ReservedQuantity -= Qty` guarded by `OnHandQuantity >= Qty AND ReservedQuantity >= Qty`, sets `MaterialReservations.Status = 'CONSUMED'`, and records `SALE_DEDUCT` movements.
- Replaces manual reservation consumption loops inside `verifyAndConfirmPickup`.

### D. `dbo.sp_ExpireStaleReservations` (`@SkipIfLocked`, Grace Window, `@ProcessedCount OUTPUT`)
- Serialized via `sp_getapplock` (`@Resource = N'Boutique_ExpireStaleReservations'`, `LockTimeout = 0` when `@SkipIfLocked = 1` for lazy path, `5000ms` for scheduled maintenance).
- Skips any order with:
  - `Orders.Status <> 'AWAITING_ADVANCE'` or `Orders.PaidAmount > 0`
  - `Payments.Status IN ('CAPTURED', 'PARTIALLY_REFUNDED')`
  - `Payments.Status = 'PENDING' AND Payments.UpdatedAtUtc >= DATEADD(MINUTE, -5, @NowUtc)`
  - `PaymentTransactions.GatewayOrderId IS NOT NULL AND CreatedAtUtc >= DATEADD(MINUTE, -5, @NowUtc)`
- Follows canonical lock order: `Orders ASC -> InventoryVariants ASC -> MaterialReservations ASC -> Coupons`.

---

## 3. Verified SQL Concurrency Scenarios (`BoutiqueStudioDB_Test`)

| Scenario | Test Execution & Verified Outcome |
|---|---|
| 20 concurrent buyers for 10 units (`checkoutCartAtomic`) | **PASS (`1877ms`):** Exactly `10` succeeded, `10` failed with `INSUFFICIENT_STOCK`; `OnHand=10`, `Reserved=10`, `Available=0`. |
| In-flight `PENDING` payment inside 5-min grace window during expiry | **PASS (`487ms`):** Reservation kept (`ReservedQuantity = 2`); expired once moved past grace window (`2 -> 0`, `Order = CANCELLED`). |
| Parallel `expireStaleReservationsBestEffort({ skipIfLocked: true })` | **PASS:** Combined expired count >= `1`, `ReservedQuantity = 0`, zero negative-stock errors. |
| Duplicate customer cancellation (`requestCustomerCancellation`) | **PASS (`301ms`):** Exactly `1` ok, `1` conflict; stock released once (`Reserved = 0`, `Available = 3`). |
| Admin negative stock adjustment below `ReservedQuantity` | **PASS (`419ms`):** Rejected cleanly without violating `CK_InventoryVariants_NoNegativeAvailable`. |
| Double execution of `sp_ConsumeInventoryForOrder` | **PASS (`419ms`):** Idempotent second call performs zero additional deduction (`OnHand: 4 -> 2`, `Reserved: 2 -> 0`). |
| 5 concurrent buyers on `MaxTotalUses = 1` coupon | **PASS (`581ms`):** Exactly `1` checkout applied coupon, `4` failed with `INVALID_COUPON`, `UsedCount = 1`. |
