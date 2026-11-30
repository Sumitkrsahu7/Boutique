# Database Migration `006` Report (`audit/DATABASE_MIGRATION_006_REPORT.md`)

**Date:** 2026-11-30  
**Migration Script:** [`database/migrations/006_backend_reliability_hardening.sql`](file:///d:/GovindUncle/database/migrations/006_backend_reliability_hardening.sql)  
**Rollback Script:** [`database/rollbacks/006_rollback_backend_reliability_hardening.sql`](file:///d:/GovindUncle/database/rollbacks/006_rollback_backend_reliability_hardening.sql)  
**Login Setup Sync:** [`database/setup/01_create_app_login.sql`](file:///d:/GovindUncle/database/setup/01_create_app_login.sql)

---

## 1. Schema, Index, and Procedure Changes in Migration `006`

| Category | Object Name | Purpose |
|---|---|---|
| Table Alteration | `dbo.PaymentWebhookEvents` | Added `AttemptCount` (`INT NOT NULL DEFAULT 1`), `LastError`, `GatewayOrderId`, `GatewayPaymentId`, `GatewayRefundId` + index `IX_PaymentWebhookEvents_Status` |
| New Table | `dbo.PaymentReconciliations` | Financial & gateway discrepancy tracking (`ISSUE_TYPE`: `LATE_CAPTURE_AFTER_EXPIRY`, `LATE_CAPTURE_AFTER_CANCEL`, `DUPLICATE_OR_EXCESS_CAPTURE`, `AMOUNT_MISMATCH`, `STUCK_REFUND`, etc.) + filtered unique indexes `UX_PaymentReconciliations_GwPay` / `UX_PaymentReconciliations_GwRef` + `IX_PaymentReconciliations_Open` |
| New Table | `dbo.ScheduledJobRuns` | Durable execution telemetry for maintenance jobs (`JobName`, `TriggerSource`, `InstanceId`, `Status`, `ProcessedCount`, `DetailsJson`, `StartedAtUtc`, `FinishedAtUtc`, `ErrorMessage`) + `IX_ScheduledJobRuns_NameStarted` |
| Reliability Indexes | `IX_Payments_OrderStatusCreated`, `IX_Refunds_PaymentStatus`, `IX_Refunds_StatusCreated`, `UX_Refunds_GatewayRefundId`, `UX_PaymentTx_OneOrderPerPayment`, `UX_MaterialReservations_ActiveItem` | Speeds open-intent queries, enforces 1:1 active `GatewayOrderId` per `PaymentId`, prevents duplicate `GatewayRefundId`, and enforces 1 active reservation per `(OrderId, InventoryVariantId, OrderItemId)` *(safe conflict-checked before creation)* |
| Stored Proc Update | `dbo.sp_ReserveInventoryForOrder` | Enforces `InventoryVariants` lock *before* `MaterialReservations` duplicate check |
| Stored Proc Update | `dbo.sp_ReleaseInventoryForOrder` | Enforces `InventoryVariants` ASC lock *before* `MaterialReservations` update and `RELEASE` ledger |
| New Stored Proc | `dbo.sp_ConsumeInventoryForOrder` | Atomic idempotent deduction of `OnHandQuantity` & `ReservedQuantity` + `'CONSUMED'` transition + `SALE_DEDUCT` ledger |
| Stored Proc Update | `dbo.sp_ExpireStaleReservations` | Added `sp_getapplock`, `@SkipIfLocked BIT`, `@ProcessedCount INT OUTPUT`, 5-minute active gateway & `PENDING` payment grace window, and canonical lock sequence (`Orders -> InventoryVariants -> MaterialReservations -> Coupons`) |
| Permissions | `boutique_app` | Granted `SELECT, INSERT, UPDATE` and `DENY DELETE` on `PaymentReconciliations` & `ScheduledJobRuns`, `GRANT EXECUTE ON dbo.sp_ConsumeInventoryForOrder`, and idempotently ensured `db_datareader` + `EXECUTE ON SCHEMA::[dbo]` |

---

## 2. Execution & Idempotency Verification on `BoutiqueStudioDB_Test`

- **Provisioning Check (`tcp:localhost,1433`, SQL Server `Sumit_Kumar\MSSQLSERVER01`):**
  - Applied `001` through `006` + `seeds/001` & `002` cleanly to isolated `BoutiqueStudioDB_Test` (`exit code 0`).
  - Re-applied `006_backend_reliability_hardening.sql` a second time cleanly (`exit code 0`), proving full idempotency.
  - Verified live SQL metadata:
    - `dbo.PaymentReconciliations`, `dbo.ScheduledJobRuns`, and `dbo.sp_ConsumeInventoryForOrder` exist (`OBJECT_ID IS NOT NULL`).
    - `WebhookHardeningCols = 5`.
    - `IS_ROLEMEMBER('db_datawriter', 'boutique_app') = 0`.
    - `EXECUTE AS USER = 'boutique_app'; DELETE FROM dbo.AuditLogs WHERE 1 = 0;` fails with **SQL Error `229`** (`DeleteAuditLogsBlocked = 1`).
- **Rollback Script Check:** `006_rollback_backend_reliability_hardening.sql` is present and drops only `006` additions while restoring `005` procedure signatures *(rollback execution itself was NOT run against `BoutiqueStudioDB_Test`)*.
- **Existing `BoutiqueStudioDB`:** Untouched (`005` and `006` have not been applied to `BoutiqueStudioDB`; DBA/user must run migrations before production deployment).
