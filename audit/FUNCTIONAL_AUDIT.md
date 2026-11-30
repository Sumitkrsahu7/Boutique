# Functional, Business Logic & Data Integrity Audit (`audit/FUNCTIONAL_AUDIT.md`)

**Scope:** End-to-end inspection of customer storefront, customer accounts, Custom Design Studio, appointment booking, cart & checkout, Razorpay & offline payments, all 12 Admin portal modules, and SQL Server consistency across `63` tables, `3` views, and `5` stored procedures.

---

## 1. Customer Storefront (`src/app/(storefront)/[locale]/*`, `src/frontend/*`)

- **Coverage:** All `19` localized pages exist (`/`, `/collections`, `/collections/[slug]`, `/fabrics`, `/products/[slug]`, `/custom-tailoring`, `/custom-design-studio`, `/alterations-repairs`, `/appointments`, `/about-designer`, `/lookbook`, `/reviews`, `/contact`, `/faqs`, `/legal/[pageKey]`, `/auth/login`, `/account`, `/cart`, `/checkout`), enforcing **in-store pickup only** (`FulfillmentMethod = 'IN_STORE_PICKUP'`).
- **Verified Functional Defects:**
  - **Stale Account Tab Navigation (`AUD-036`):** `CustomerAccountClient.tsx:270` initializes `useState(validTab(initialTab))` once; clicking the Header Wishlist link (`/[locale]/account?tab=wishlist`) while already on `/[locale]/account` does not switch tabs.
  - **Silent Network Failures & Missing Boundaries (`AUD-036`):** No `loading.tsx`, `error.tsx`, `global-error.tsx`, or custom `not-found.tsx` exists. `ProductPurchaseBox.tsx` (`handleAddToCart`, `handleWishlist`), `CustomerAccountClient.tsx` (`inspectOrder`, `inspectMeasurement`, `confirmMeasurement`, `cancelAppointment`, `toggleWishlist`, `markNotificationsRead`, `handleDeactivateAccount`, `handleSignOut`) lack `try/catch` blocks or `!res.ok` feedback. Account deactivation (`lines 765-774`) has **no confirmation modal**.
  - **Non-Interactive Product Gallery (`AUD-046`):** Secondary images on `products/[slug]/page.tsx:119-136` are static `<div>` elements with no click handler to switch the primary view.
  - **API Filtering Crash (`AUD-033`):** `GET /api/v1/products` passes unvalidated `Number(...)` query values (`minPrice`, `maxPrice`, `page`, `pageSize`) into `listPublishedProducts`, crashing with 500 if `NaN`.
  - **Localization Mismatches (`AUD-046`):** `DesignStudioClient.tsx:589` compares `mp.Unit === "IN"` instead of `"INCH"`, displaying `"सेमी"`/`"cm"` for inch profiles; `page.tsx:324,392` renders hardcoded `"Bespoke Atelier"` and untranslated `settings.city` in `/hi`; `CustomerAccountClient.tsx` renders raw uppercase enum strings (`AWAITING_ADVANCE`, etc.) in Hindi.

---

## 2. Customer Accounts & Digital Measurement Book

- **Authentication & Privacy:** OTP login (`auth.repository.ts`) and scoped account APIs properly isolate customers except for two critical/high issues:
  - **Unverified Email Pre-Account Takeover (`AUD-005`, HIGH):** Mobile registration accepts an unverified email that can later be logged into by email OTP, merging attacker mobile access with victim email access.
  - **Deactivation TOCTOU & Incomplete Erasure (`AUD-031`, `AUD-050`):** `DELETE /api/v1/account/profile` checks active orders outside a transaction (racing with concurrent checkout) and sets `Status = 'DEACTIVATED'` without anonymizing PII or deleting private attachments.
- **Measurement Book (`src/database/repositories/measurements.repository.ts`):**
  - Versioning (`MeasurementHistory`) and ownership checks (`@CustId`) work for `GET`/`PATCH`/`POST`.
  - **Concurrency & Constraint Gap (`AUD-031`, `AUD-035`):** `confirmMeasurementByCustomer` reads without `UPDLOCK, HOLDLOCK`, allowing duplicate `MeasurementConfirmations` rows (table lacks `UNIQUE (MeasurementProfileId, VersionNumber)`).
  - **Cross-Customer IDOR (`AUD-009`, HIGH):** `measurementProfileId` passed to `createDesignRequest` or `checkoutCartAtomic` is not verified to belong to `auth.session.customerProfileId`.

---

## 3. Custom Design Studio & Quotations (`src/database/repositories/studio.repository.ts`)

- **Workflow Integrity:**
  - `getDesignRequestDetailScoped` correctly strips `IsInternalNote = 1` comments for customers (`line 157`), and customer comments force `IsInternalNote = 0` (`design-requests/[id]/route.ts:59`).
  - **Defects:**
    1. **Duplicate Order Creation via Unsuperseded Quotations (`AUD-029`, MEDIUM):** `createAndSendQuotation` sends new quotation versions (`VersionNumber + 1`) without marking previous `SENT` versions as `SUPERSEDED`/`EXPIRED`, and does not block `CONVERTED_TO_ORDER`/`CANCELLED` requests. `decideQuotationCustomer` only blocks approving the *same* `QuotationId` twice (`UX_Orders_QuotationId`), so a customer with v1 and v2 both in `SENT` can approve both and spawn two `Orders`.
    2. **Pre-Discount & Hardcoded Exclusive GST (`AUD-014`, HIGH):** `createAndSendQuotation` always calls `computeExclusiveGst` (ignoring `BusinessSettings.GstMode`), and subtracts `DiscountAmount` from net subtotal while keeping full pre-discount `TaxAmount`.
    3. **Invalid Calendar Dates (`AUD-033`, MEDIUM):** `DesignRequestCreateSchema` regex `^\d{4}-\d{2}-\d{2}$` passes `"2026-02-31"` into `sql.Date`, causing unhandled 500s.
    4. **Attachment & Storage Gaps (`AUD-017`, `AUD-018`, `AUD-045`):** Raw `%PDF-` handling, unbounded `sharp()`, TOCTOU on 10-file cap, and orphan disk files on DB errors.

---

## 4. Appointment Booking (`appointments.repository.ts`, `sp_BookAppointmentSlot`, `sp_CancelAppointmentSlot`)

- **Concurrency Strength:** `sp_BookAppointmentSlot` locks `AvailabilitySlots WITH (UPDLOCK, HOLDLOCK)` inside `SERIALIZABLE` transactions, enforcing `BookedCount < MaxCapacity` (`CK_AvailabilitySlots_NoOverbook`) and `Holidays.IsFullDayClosed`.
- **Verified Defects:**
  1. **Admin Cancellation Leaks Slot Capacity (`AUD-015`, HIGH):** `PATCH /api/admin/appointments` updates `dbo.Appointments.Status` directly without calling `sp_CancelAppointmentSlot`. Cancelling via Admin never decrements `BookedCount`, and re-activating a cancelled appointment bypasses capacity checks.
  2. **Same-Day Past-Time Slots & Multi-Bookable Pooled Slots (`AUD-032`, MEDIUM):** `listOpenAppointmentSlots` filters `SlotDate >= IST_TODAY` without filtering elapsed `StartTime` on today's date; `sp_BookAppointmentSlot` does not reject past dates/times at all, and pooled slots (`StaffProfileId IS NULL`) allow the same customer to book multiple spots in one slot.
  3. **Invalid Date 500s & Unclearable Meeting URL (`AUD-033`, `AUD-046`):** Unvalidated `fromDate`/`toDate` on `GET ?scope=slots` throws `sql.Date` 500; `COALESCE(@MeetingUrl, MeetingJoinUrl)` prevents clearing an existing meeting link; `meetingJoinUrl` accepts `javascript:`/`data:` (`AUD-016`).

---

## 5. Cart, Checkout & Inventory Integrity (`commerce.repository.ts`, `sp_ReserveInventoryForOrder`, `sp_ReleaseInventoryForOrder`)

- **Verified Business Rules:** Strictly enforces `IN_STORE_PICKUP`, whole-piece `PIECE` quantities, `MinOrderQuantity`, `AvailableQuantity` checks, and integer-paise math.
- **Verified Critical & High Defects:**
  1. **Permanent Inventory Exhaustion (`AUD-002`, CRITICAL):** `checkoutCartAtomic` sets `ExpiresAtUtc = now + 30 min`, **but nothing ever expires or releases timed-out `MaterialReservations`**. Abandoned checkouts permanently lock `ReservedQuantity`.
  2. **Deadlocks & First-Cart Race (`AUD-031`, MEDIUM):** `checkoutCartAtomic` reads `Carts`/`CartItems` without `UPDLOCK` and reserves items in arbitrary order (opposite lock direction from `sp_ReleaseInventoryForOrder`); `getOrCreateCustomerCartId` races on `UX_Carts_Customer`.
  3. **Coupon Integrity Gaps (`AUD-030`, MEDIUM):** `CouponUsage` only constrains `OrderId` (not `(CouponId, CustomerProfileId)`), allowing unlimited per-customer coupon reuse; `Coupons` allows `PERCENT > 100`; invalid coupons at checkout are silently ignored rather than rejected; cancellations never decrement `UsedCount`.
  4. **GST + Discount Math Inconsistency (`AUD-014`, HIGH):** `checkoutCartAtomic` & `getCustomerCartSummary` store post-tax totals in `SubtotalAmount` (in both `INCLUSIVE` and `EXCLUSIVE` modes) and subtract coupon discounts without proportionally reducing `TaxAmount`.
  5. **StepQuantity Ignored (`AUD-043`, LOW):** `upsertCartItem` validates `MinOrderQuantity` and integer `PIECE`, but does not enforce `StepQuantity` (e.g., `0.25 m` fabric increments) on `POST /api/v1/cart`.
  6. **Cancellation Edge Cases (`AUD-034`, MEDIUM):** `POST /api/v1/orders/[id]/cancel` ignores `acknowledgedNonRefundableAdvance`, allows re-cancelling `CANCELLATION_REQUESTED`/`REFUND_PENDING`, and can cancel orders already in `STITCHING_IN_PROGRESS` if `PaidAmount <= 0`.

---

## 6. Payment & Order State Machine Integrity

- **Broken Order State Machine (`AUD-003`, CRITICAL):**
  - `updateOrderStatusAdmin` (`admin.repository.ts:119-160`) and `POST /api/admin/orders/[id]/status` perform **zero transition checks**. Any staff member with `orders.update_status` (including `TAILOR`) can move any order from `AWAITING_ADVANCE` (unpaid) or `CANCELLED`/`REFUNDED`/`COMPLETED` directly to `READY_FOR_PICKUP` (minting pickup codes) or `CANCELLED`.
  - `verifyAndConfirmPickup` never checks `Orders.Status`, allowing a `CANCELLED` or `REFUNDED` order with a `PickupRecord` to be marked `COMPLETED`.
- **Overpayment & Terminal Order Capture (`AUD-004`, CRITICAL):**
  - Concurrent `create-order` requests create multiple `Payments` rows for the same balance; `verify` and `webhook` both run `PaidAmount = PaidAmount + @Amt` with no check against `TotalAmount` (and DB lacks `CHECK (PaidAmount <= TotalAmount)`), producing negative `RemainingBalance`.
  - `create-order` and `verify` fail to block `CANCELLED`, `REFUNDED`, `COMPLETED`, `CANCELLATION_REQUESTED`, and `ON_HOLD` orders.
- **Idempotency & Orphan Payments (`AUD-012`, HIGH):** Checkout inserts an orphaned `CREATED` `Payments` row (`razorpay-browser.ts` uses a new UUID); global `UNIQUE` `IdempotencyKey` causes cross-user `400`/`500` collisions.
- **Broken Refunds (`AUD-011`, HIGH):** No route creates `dbo.Refunds`; `POST /api/admin/refunds` calls `createRazorpayRefund` inside a `SERIALIZABLE` transaction and marks `Orders`/`Payments` `REFUNDED` even on partial refunds without updating `PaidAmount`.

---

## 7. Admin Portal (All 12 Modules)

| # | Admin Tab | Operational Status | Verified Issues |
|---|---|---|---|
| 1 | `overview` | Partial | `dashboard` leaks PII/financials to `TAILOR`/`DESIGNER` (`AUD-008`); invalid date `500` (`AUD-033`); missing `try/catch` (`AUD-036`) |
| 2 | `orders` | **Defective** | Unscoped status transitions (`AUD-003`); **`GET /api/admin/production` crashes 500 (`oi.TitleSnapshotEn`, `AUD-010`)**; no pagination UI (`AUD-037`) |
| 3 | `pickup` | Partial | Missing `Orders.Status` check (`AUD-003`); no rate limit on 6-digit `pickupCode` (`AUD-025`) |
| 4 | `studio` | Partial | `UPDATE_STATUS` lacks state guards (`AUD-029`); quotation versioning & GST flaws (`AUD-014`, `AUD-029`) |
| 5 | `inventory` | Functional (Minor Gaps) | Float arithmetic before DB write; `adjVariantId` `Number("") === 0` UI bug (`AUD-046`); no pagination |
| 6 | `appointments` | **Defective** | Admin cancellation leaks slot capacity (`AUD-015`); `meetingJoinUrl` XSS (`AUD-016`); cannot clear meeting URL (`AUD-046`) |
| 7 | `catalog` | Partial | `catalog-meta` leaks Coupons/CMS (`AUD-008`); `PERCENT > 100` allowed (`AUD-030`); `sharp()` 3x decode & orphan files (`AUD-018`, `AUD-045`); dead `content-pages` cache tag (`AUD-037`) |
| 8 | `customers` | Functional (Minor Gaps) | Unescaped `LIKE` wildcards (`AUD-044`); no pagination (`AUD-037`) |
| 9 | `finance` | **Defective** | No refund creation endpoint & broken refund TX/partial logic (`AUD-011`); GST report overstates discounted orders (`AUD-014`); invalid date 500 (`AUD-033`) |
| 10 | `staff` | Mostly Solid | Self-`RESET_PASSWORD` bypass & MFA rate-limit/overwrite flaws (`AUD-007`, `AUD-026`) |
| 11 | `settings` | Functional | Missing `try/catch` in UI (`AUD-036`) |
| 12 | `audit` | **Security Gap** | `boutique_app` can `DELETE`/`UPDATE` `dbo.AuditLogs` (`AUD-001`); missing audit events (`AUD-042`) |
