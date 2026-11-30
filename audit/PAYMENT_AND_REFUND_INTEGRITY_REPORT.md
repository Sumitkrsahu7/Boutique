# Payment & Refund Integrity Report (`audit/PAYMENT_AND_REFUND_INTEGRITY_REPORT.md`)

**Date:** 2026-11-30  
**Target Modules:** [`commerce.repository.ts`](file:///d:/GovindUncle/src/database/repositories/commerce.repository.ts), [`razorpay.ts`](file:///d:/GovindUncle/src/backend/integrations/razorpay.ts), [`create-order/route.ts`](file:///d:/GovindUncle/src/app/api/v1/payments/create-order/route.ts), [`verify/route.ts`](file:///d:/GovindUncle/src/app/api/v1/payments/verify/route.ts), [`webhooks/razorpay/route.ts`](file:///d:/GovindUncle/src/app/api/webhooks/razorpay/route.ts), [`admin/refunds/route.ts`](file:///d:/GovindUncle/src/app/api/admin/refunds/route.ts), [`admin/reconciliations/route.ts`](file:///d:/GovindUncle/src/app/api/admin/reconciliations/route.ts)

---

## 1. Payment Creation & Multi-Tab Concurrency

### Problem Fixed (`createPaymentOrderForCustomer`)
Previously, launching checkout in multiple browser tabs generated distinct UUID `idempotencyKey`s and voided or duplicated open Razorpay orders, risking orphaned gateway orders and Tab A failures.

### Hardened 3-Step Architecture
1. **Lock Prep (`create_payment_intent_prep`, `SERIALIZABLE`):** Locks `Orders -> Payments -> PaymentTransactions`.
   - Reuses same-key idempotency replays (`ALREADY_CAPTURED` / existing `GatewayOrderId`).
   - Reuses an existing active `GatewayOrderId` created within the last **25 minutes** when `PaymentPurpose` and `ExpectedAmount` match (so Tab B shares Tab A's live Razorpay order without calling Razorpay again).
   - Rejects with `PAYMENT_CREATION_IN_PROGRESS` (`HTTP 409`, `Retry-After: 2`) if another tab currently holds a fresh (`<45s`) `PENDING` row without a `GatewayOrderId`.
   - Transitions claimed/new `Payments` row to `'PENDING'` inside SQL before releasing locks.
2. **External Gateway Call Outside DB Transaction (`withGatewayTimeout`, `12_000ms`):** Calls `razorpay.orders.create`. On failure, reverts `Payments.Status` from `'PENDING'` to `'FAILED'` and returns `GATEWAY_UNAVAILABLE` (`502`).
3. **Atomic Attach (`create_payment_intent_bind`):** Inserts `dbo.PaymentTransactions (PaymentId, GatewayOrderId, Amount, Status = 'CREATED')` (enforced unique per active payment via `UX_PaymentTx_OneOrderPerPayment` and `UX_PaymentTransactions_GatewayOrderId`) and sets `Payments.Status = 'CREATED'`.

---

## 2. Unified Capture & Anomaly Reconciliation (`captureVerifiedGatewayPaymentTx`)

Both [`verifyAndCaptureRazorpayPayment`](file:///d:/GovindUncle/src/database/repositories/commerce.repository.ts) (client HMAC verification) and [`POST /api/webhooks/razorpay`](file:///d:/GovindUncle/src/app/api/webhooks/razorpay/route.ts) (`payment.captured`) now share one canonical transactional path (`Orders -> Payments -> PaymentTransactions`):

1. **Duplicate Gateway Payment / Idempotency:** Unique index + `(UPDLOCK, HOLDLOCK)` lookup on `GatewayPaymentId` guarantees simultaneous verify + webhook calls capture `Orders.PaidAmount` **at most once** (`alreadyCaptured: true` on the loser).
2. **Already Refunded Payment Protection:** Rejects capture (`409 PAYMENT_ALREADY_REFUNDED`) if `Payments.Status` is `REFUNDED` or `PARTIALLY_REFUNDED`.
3. **Amount & Currency Tamper/Mismatch Detection:** Validates `gatewayCurrency === "INR"` and exact paise match; mismatches write `IssueType = 'AMOUNT_MISMATCH'` to `dbo.PaymentReconciliations` and fail client (`409`) or return `422` (`ProcessingStatus = 'FAILED'`).
4. **Out-of-Order Recovery (`FAILED -> CAPTURED`):** If `payment.failed` arrives prior to delayed `payment.captured` (`Payment.Status = 'FAILED'` while order remains payable), capture succeeds cleanly and restores order progression (`MATERIAL_PREPARATION` / `DESIGN_REVIEW`).
5. **Late Capture & Excess Capture Protection (`LATE_CAPTURE_AFTER_EXPIRY`, `LATE_CAPTURE_AFTER_CANCEL`, `DUPLICATE_OR_EXCESS_CAPTURE`):**
   - Never breaches `CK_Ord_PaidMax` (`Orders.PaidAmount <= Orders.TotalAmount`).
   - Still preserves gateway proof (`PaymentTransactions.Status = 'CAPTURED'`, `Payments.Status = 'CAPTURED'`).
   - Inserts an automatic `PENDING_APPROVAL` row in `dbo.Refunds` AND an `'OPEN'` row in `dbo.PaymentReconciliations` (moving payable-at-risk orders like `CANCELLATION_REQUESTED` / `AWAITING_ADVANCE` to `'ON_HOLD'` if appropriate).

---

## 3. Webhook Hardening ([`src/app/api/webhooks/razorpay/route.ts`](file:///d:/GovindUncle/src/app/api/webhooks/razorpay/route.ts))

- Timing-safe HMAC-SHA256 verification of `x-razorpay-signature` over raw request body.
- `dbo.PaymentWebhookEvents` tracks `ProcessingStatus` (`RECEIVED | PROCESSED | FAILED | IGNORED`), `AttemptCount`, `LastError`, `GatewayOrderId`, `GatewayPaymentId`, and `GatewayRefundId` (`UX_PaymentWebhookEvents_ExternalId`).
- Prior `'PROCESSED'` events short-circuit (`200 { ok: true, duplicate: true }`). Prior `'FAILED'` events increment `AttemptCount` and safely retry.
- PII-redacted webhook payloads (`sanitizeWebhookPayloadForStorage`) preserved.
- Supports `payment.captured`, `payment.authorized`, `payment.failed`, `refund.created`, `refund.processed`, and `refund.failed`.

---

## 4. Refund Safety & Gateway Timeout Recovery

- **Admin Initiation (`POST /api/admin/refunds`):**
  - Serializes concurrent admin refund approvals on `(Orders -> Payments -> Refunds)` (`Status` guard prevents double-refund).
  - Moves `Refunds.Status = 'PROCESSING'` before invoking Razorpay outside DB locks.
  - **4xx Definitive Rejection:** Reverts `Refunds` -> `'FAILED'`.
  - **Timeout / 5xx / Network Ambiguity (`classifyGatewayError().isAmbiguous`):** Leaves `Refunds.Status = 'PROCESSING'` and creates a `STUCK_REFUND` entry in `dbo.PaymentReconciliations`.
- **Reconciliation (`PATCH /api/admin/refunds`):** `SYNC_GATEWAY` and `RETRY_GATEWAY` query Razorpay (`fetchRazorpayRefund` / `fetchRazorpayPaymentRefunds`) first to confirm whether the refund actually exists on Razorpay before allowing retry, preventing double refunds!
- **Shared Atomic Settlement (`finalizeRefundSettlementTx`):**
  - Partial `QUALITY_REMEDY` goodwill refunds keep active order status (e.g., `MATERIAL_PREPARATION`) intact while subtracting `RefundAmount` from `Orders.PaidAmount` once.
  - Full cancellation refunds transition order -> `'REFUNDED'`, release reservations via `sp_ReleaseInventoryForOrder`, and decrement `Coupons.UsedCount` **only** if the order had not already transitioned to `'CANCELLED'` or `'REFUNDED'`.
