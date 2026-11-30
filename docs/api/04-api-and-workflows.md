# Milestone 1 — REST API Contract & Business Workflows

## 1. REST API Structure & Conventions

### Conventions
- **JSON Envelope:** `{ "ok": true, "data": ..., "meta": { "cursor"?, "page"?, "total"? } }` or `{ "ok": false, "error": { "code": "...", "message": "...", "details"?: ... } }`
- **Validation:** Every request body, query param, and route param is validated using `zod` schemas (`src/shared/schemas/`). Unknown fields are stripped.
- **Pagination:** Server-side pagination on all catalogue, order, audit, and inventory lists (`page`/`pageSize` up to max `50`, or cursor pagination for activity/audit streams).
- **Idempotency:** Payment creation, checkout submission, quotation approval, and webhook endpoints enforce idempotency keys and database unique constraints.
- **CSRF & Cookies:** Session cookies use `HttpOnly`, `SameSite=Lax`, `Secure` (in HTTPS production), `__Host-` prefix in production, plus Origin/Referer checks on mutating routes.

### 1.1 Public & Customer API (`/api/v1/*`)
- `GET /api/health` — App & DB health check (masked status; detailed diagnostics restricted to admin).
- **Auth & Sessions**
  - `POST /api/v1/auth/otp/request` — Request Mobile or Email OTP (rate-limited + cooldown).
  - `POST /api/v1/auth/otp/verify` — Verify OTP, issue customer session cookie.
  - `POST /api/v1/auth/register` — Register customer with consent timestamp + verify OTP.
  - `POST /api/v1/auth/login-password` — Email + password login (rate-limited + lockout).
  - `POST /api/v1/auth/recover/request` & `POST /api/v1/auth/recover/confirm`
  - `POST /api/v1/auth/logout` — Revoke current session in `dbo.Sessions`.
- **Catalogue, Services & Content (Public Read-Only, Cacheable)**
  - `GET /api/v1/storefront/config` — Non-sensitive `BusinessSettings` (brand placeholders, pickup info, hours, social links).
  - `GET /api/v1/categories`
  - `GET /api/v1/products` — Server-side search, category, fabric, price range, sort, pagination.
  - `GET /api/v1/products/[slug]` — Full product details, active variants, optimized image URLs, related products.
  - `GET /api/v1/services` — Tailoring/alteration services respecting `FIXED`, `STARTING_FROM`, `CUSTOM_QUOTATION`.
  - `GET /api/v1/reviews` — Approved public testimonials/reviews.
- **Customer Account (`CUSTOMER` Session Required)**
  - `GET/PATCH /api/v1/account/profile` — Profile + notification preferences + privacy export/deletion request.
  - `GET/POST /api/v1/account/measurements` & `GET/PATCH /api/v1/account/measurements/[id]`
  - `POST /api/v1/account/measurements/[id]/confirm` — Customer confirmation of measurement snapshot.
  - `GET/POST /api/v1/account/wishlist` & `DELETE /api/v1/account/wishlist/[productId]`
  - `GET/POST/PATCH/DELETE /api/v1/cart` — Quantity checks (supports decimal fabric meters, integer pieces).
  - `POST /api/v1/cart/coupon` — Validate & preview coupon discount.
  - `GET/POST /api/v1/design-requests` & `GET /api/v1/design-requests/[id]`
  - `POST /api/v1/design-requests/[id]/attachments` — Multipart upload (magic-byte verified, private storage).
  - `POST /api/v1/design-requests/[id]/comments` — Customer Q&A message.
  - `GET /api/v1/quotations/[id]` & `POST /api/v1/quotations/[id]/decision` (`APPROVED` | `REJECTED` | `REVISION_REQUESTED`).
  - `GET /api/v1/appointments/slots` — Available dates & slots (in-store / video).
  - `GET/POST /api/v1/appointments` & `PATCH /api/v1/appointments/[id]` (reschedule/cancel).
  - `POST /api/v1/checkout/cart` — Create pickup order + atomic stock reservation + expected advance/full payment record.
  - `POST /api/v1/payments/create-order` — Create Razorpay Order from server-calculated amount (`ADVANCE` / `FULL_PAYMENT` / `REMAINING_BALANCE`).
  - `POST /api/v1/payments/verify` — Verify Razorpay `payment_id`, `order_id`, and HMAC-SHA256 `signature` server-side.
  - `GET /api/v1/orders` & `GET /api/v1/orders/[id]` — Order details, status timeline, pickup reference, payment history.
  - `POST /api/v1/orders/[id]/cancel` — Customer cancellation request (logs non-refundable advance policy acknowledgement).
  - `GET /api/v1/notifications` & `PATCH /api/v1/notifications/[id]/read`

### 1.2 Webhooks & Private Files
- `POST /api/webhooks/razorpay` — Validates `x-razorpay-signature` against raw body; inserts `PaymentWebhookEvents` with unique `ExternalEventId`; processes `payment.captured`, `payment.failed`, `refund.processed` idempotently.
- `GET /api/files/private/[attachmentId]` — Verifies active session + ownership OR staff permission; streams private image/sketch with `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.

### 1.3 Isolated Admin API (`/api/admin/*`)
Every route requires valid `ADMIN` session + MFA (where enforced) + specific RBAC permission:
- `POST /api/admin/auth/login`, `POST /api/admin/auth/mfa/verify`, `POST /api/admin/auth/logout`
- `GET /api/admin/dashboard` (`dashboard.view`, date filters)
- `GET/PATCH /api/admin/orders`, `POST /api/admin/orders/[id]/status`, `POST /api/admin/orders/[id]/assign`
- `POST /api/admin/pickup/verify` (`pickup.verify` — verifies reference, settles/verifies remaining balance, confirms pickup, issues digital receipt)
- `GET/POST/PATCH /api/admin/customers`, `GET/POST/PATCH /api/admin/measurements`
- `GET/PATCH /api/admin/design-requests`, `POST /api/admin/design-requests/[id]/proposal`
- `GET/POST/PATCH /api/admin/quotations` & `POST /api/admin/quotations/[id]/send`
- `GET/POST/PATCH /api/admin/appointments`, `PUT /api/admin/appointments/schedule` (hours, holidays, staff availability, meeting link)
- `GET/POST/PATCH /api/admin/products`, `GET/POST/PATCH /api/admin/categories`, `GET/POST/PATCH /api/admin/services`
- `GET/POST/PATCH /api/admin/inventory/products`, `GET/POST/PATCH /api/admin/inventory/fabrics`, `POST /api/admin/inventory/adjustments`, `GET/POST/PATCH /api/admin/suppliers`
- `GET /api/admin/payments`, `POST /api/admin/payments/offline`, `GET/POST /api/admin/refunds`, `POST /api/admin/refunds/[id]/decide`
- `GET/POST/PATCH /api/admin/coupons`, `GET/PATCH /api/admin/reviews`, `GET/PUT /api/admin/cms`, `GET/POST/DELETE /api/admin/media`
- `GET/POST/PATCH /api/admin/staff`, `GET/PUT /api/admin/roles`, `GET/PUT /api/admin/settings`
- `GET /api/admin/reports`, `GET /api/admin/audit-logs`

---

## 2. Core End-to-End Business Workflows

### 2.1 Custom Design Studio -> Quotation -> 15% Advance -> Order
1. Customer fills guided Design Studio wizard (garment, style, occasion, fabric, colour, embroidery, budget, event date, instructions) + uploads private sketches/references.
2. System creates `DesignRequests` (`DR-YYYY-NNNNNN`, status `SUBMITTED`) + `DesignRequestHistory` + queues notification to Designer.
3. Designer reviews request (`UNDER_REVIEW`), optionally asks questions (`QUESTIONS_ASKED` via `DesignComments`), and uploads design proposal sketches (`PROPOSAL_SHARED`).
4. Designer creates itemized `Quotations` (`QuotationItems` with fabric, stitching, embroidery, taxes) — server reads `BusinessSettings.DefaultAdvancePercent` (default `15.00%`) and calculates `RequiredAdvanceAmount` in integer paise. Status moves to `SENT` (`QUOTED`).
5. Customer reviews quotation, checks terms acceptance, and chooses:
   - `APPROVED`: Creates `Orders` (`OrderChannel = 'QUOTATION_CUSTOM'`, status `AWAITING_ADVANCE`) + `QuotationApprovals` record.
   - `REVISION_REQUESTED`: Returns to designer for `VersionNumber + 1`.
   - `REJECTED`: Closes quotation without creating an order.
6. Customer pays `RequiredAdvanceAmount` via Razorpay. Server verifies signature/webhook -> `Orders.PaidAmount = Advance`, `Orders.RemainingBalance = Total - Advance`, status transitions `AWAITING_ADVANCE -> PAYMENT_VERIFICATION -> DESIGN_REVIEW` -> Production begins.

### 2.2 17-State Order Workflow & Valid Transitions

```mermaid
stateDiagram-v2
    [*] --> ORDER_RECEIVED
    ORDER_RECEIVED --> AWAITING_APPROVAL
    ORDER_RECEIVED --> AWAITING_ADVANCE
    AWAITING_APPROVAL --> AWAITING_ADVANCE
    AWAITING_ADVANCE --> PAYMENT_VERIFICATION
    PAYMENT_VERIFICATION --> DESIGN_REVIEW
    PAYMENT_VERIFICATION --> MATERIAL_PREPARATION : Ready-made / Fabric
    DESIGN_REVIEW --> DESIGN_APPROVED
    DESIGN_APPROVED --> MATERIAL_PREPARATION
    MATERIAL_PREPARATION --> STITCHING_IN_PROGRESS
    STITCHING_IN_PROGRESS --> QUALITY_CHECK
    QUALITY_CHECK --> READY_FOR_PICKUP
    READY_FOR_PICKUP --> PICKED_UP
    PICKED_UP --> COMPLETED

    DESIGN_REVIEW --> ON_HOLD
    MATERIAL_PREPARATION --> ON_HOLD
    STITCHING_IN_PROGRESS --> ON_HOLD
    ON_HOLD --> MATERIAL_PREPARATION
    ON_HOLD --> STITCHING_IN_PROGRESS

    ORDER_RECEIVED --> CANCELLATION_REQUESTED
    AWAITING_ADVANCE --> CANCELLED
    DESIGN_REVIEW --> CANCELLATION_REQUESTED
    CANCELLATION_REQUESTED --> CANCELLED
    CANCELLED --> REFUND_PENDING : Boutique Cancel / Approved Exception
    REFUND_PENDING --> REFUNDED
```

### 2.3 Cancellation & Refund Policy Enforcement
- **Customer Cancellation:** Advance (`15%` or configured %) is marked non-refundable by default per accepted terms; system records `CancelledByRole = 'CUSTOMER'` and `CancellationReason`, releases unconsumed inventory reservations, and blocks automatic refund unless `SUPER_ADMIN` or `ACCOUNTANT` logs an authorized `LEGAL_EXCEPTION` refund with reason and audit entry.
- **Boutique Cancellation:** Sets `CancelledByRole = 'BOUTIQUE'`, transitions to `REFUND_PENDING`, creates `Refunds` record for full paid amount, requires authorized staff approval to trigger Razorpay refund -> `REFUNDED`.

### 2.4 In-Store Pickup Workflow (No Delivery/Shipping)
1. When order enters `READY_FOR_PICKUP`, system generates `PickupRecords` (`PickupReference` + hashed 6-digit `PickupCode`) and notifies customer with boutique address, hours, and `RemainingBalance` due.
2. Customer visits New Delhi boutique (or sends authorized person recorded in `AuthorizedPersonName`).
3. Staff with `pickup.verify` scans/enters `PickupReference` + verifies `PickupCode`, verifies `RemainingBalance === 0` (either settled online via Razorpay `REMAINING_BALANCE` or recorded via verified in-store payment with `payments.record_offline`).
4. Staff confirms collection -> `Orders.Status = 'PICKED_UP'` (then `COMPLETED`), `VerifiedByStaffId`, `PickedUpAtUtc`, and immutable `DigitalReceiptNumber` generated.

### 2.5 Appointment Double-Booking Prevention
1. Customer requests `POST /api/v1/appointments` with `AvailabilitySlotId`.
2. Repository opens SQL Server transaction (`ISOLATION LEVEL SERIALIZABLE` / `WITH (UPDLOCK, HOLDLOCK)` on `AvailabilitySlots`).
3. Checks `IsBlocked = 0`, `Holidays` clear, `BookedCount < MaxCapacity`.
4. Increments `BookedCount = BookedCount + 1` (guarded by `CHECK (BookedCount <= MaxCapacity)`).
5. Inserts `Appointments` (guarded by filtered unique index `UX_Appointments_StaffSlotActive`).
6. If conflict (`2601`/`2627`/`547`), rolls back cleanly and returns HTTP `409 Conflict` (`SLOT_UNAVAILABLE`) so the UI refreshes live slots.

### 2.6 Atomic Inventory Reservation & Negative-Stock Prevention
1. On cart checkout (or quotation material allocation), `sp_ReserveInventoryForOrder` locks target `InventoryVariants WITH (UPDLOCK, HOLDLOCK)`.
2. Verifies `AvailableQuantity >= RequestedQuantity` (server-side recheck — cached product page availability is never trusted!).
3. Increments `ReservedQuantity`, writes `MaterialReservations (RESERVED)` and `StockMovements (RESERVE)`.
4. On order completion/pickup, `OnHandQuantity` and `ReservedQuantity` both decrement (`SALE_DEDUCT` / `PRODUCTION_CONSUME`).
5. On valid cancellation or abandoned unpaid checkout timeout, `ReservedQuantity` decrements and `MaterialReservations` updates to `RELEASED` (`RELEASE`).
