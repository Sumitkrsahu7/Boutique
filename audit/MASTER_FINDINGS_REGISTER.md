# Master Findings Register & Remediation Roadmap (`audit/MASTER_FINDINGS_REGISTER.md`)

**Initial Audit Date:** 2026-11-30  
**Latest Phase Update:** 2026-12-01 — Phase 3 / Phase 3.1 / Phase 3.2 (`feature/phase-3-ui-auth-demo`)  
**Target:** `boutique-studio-platform` (`d:\GovindUncle`)  
**Phase 1 Baseline Entries:** `55` (`4` Critical, `16` High, `21` Medium, `10` Low, `4` Informational)  
**Later Phase Additions:** Phase 2 (`P2-001`–`P2-012`), Phase 2.1 (`REVIEW-001`–`REVIEW-007`), Phase 2.2 repair notes, Phase 3 (`P3-SF-01`–`12`, `P3-ADM-01`–`06`, `P3-A11Y-01`–`05`, `P3-AUTH-01`–`04`, `P3-OAUTH-01`–`03`, `P3-DEMO-01`), and Phase 3.1 (`P3.1-CART-01` through `P3.1-VER-01`)  
**Current Merge Verdict:** `APPROVED TO MERGE WITH NON-BLOCKING ISSUES` (see Section 14, [`PHASE_3_1_MERGE_READINESS.md`](file:///d:/GovindUncle/audit/PHASE_3_1_MERGE_READINESS.md), and `PHASE_3_2_GIT_FINALIZATION_AND_MERGE_REPORT.md`)

---

## Classification Legend

- **Type Classification:**
  - `CONFIRMED_VULNERABILITY` — Verified security flaw exploitable via code paths inspected.
  - `CONFIRMED_DEFECT` — Verified functional, data-integrity, runtime, accessibility, or SEO bug.
  - `POTENTIAL_VULNERABILITY` — Security/concurrency weakness conditional on deployment topology or traffic concurrency.
  - `RECOMMENDATION` — Maintainability, hardening, test coverage, or performance improvement.
  - `OBSERVATION` — Verified positive control or architectural baseline (`INFORMATIONAL`).
- **Severity:** `CRITICAL` | `HIGH` | `MEDIUM` | `LOW` | `INFORMATIONAL`

---

## 1. Critical Findings (`AUD-001` – `AUD-004`)

### `AUD-001` — Runtime DB Login Can Modify/Delete Immutable Audit & Financial Logs
- **Severity:** `CRITICAL` | **Category:** Database / Security | **Type:** `CONFIRMED_VULNERABILITY`
- **Affected File:** `database/setup/01_create_app_login.sql` (`lines 48-51`), `database/migrations/001_initial_schema.sql` (`AuditLogs`, `OrderStatusHistory`, `StockMovements`, `PaymentWebhookEvents`)
- **Description & Technical Explanation:** `01_create_app_login.sql` adds the runtime SQL login `boutique_app` to `db_datawriter` globally. Because `db_datawriter` permits `UPDATE` and `DELETE` on every user table in `dbo`, and there are `0` triggers or `DENY UPDATE, DELETE` rules, any compromised application process or developer/buggy query executed by `boutique_app` can alter or erase `dbo.AuditLogs`, `dbo.OrderStatusHistory`, `dbo.StockMovements`, `dbo.PaymentWebhookEvents`, and `dbo.SchemaMigrations`.
- **Steps to Validate:** Inspect `database/setup/01_create_app_login.sql:48-51` and search `database/migrations/*.sql` for `DENY` or `CREATE TRIGGER` (none exist).
- **Potential Impact:** Complete destruction of forensic audit trail and financial tamper evidence.
- **Likelihood:** Medium (High impact upon any app/admin compromise or code defect).
- **Evidence:** `ALTER ROLE [db_datawriter] ADD MEMBER [boutique_app];` (`01_create_app_login.sql:49`).
- **Recommended Solution:** Add a new SQL migration / setup update issuing `DENY UPDATE, DELETE ON dbo.AuditLogs TO [boutique_app];` (and same for `OrderStatusHistory`, `StockMovements`, `PaymentWebhookEvents`, `SchemaMigrations`), optionally backed by `INSTEAD OF UPDATE, DELETE` triggers on `dbo.AuditLogs`. Also revoke unnecessary `GRANT VIEW DEFINITION`.
- **Estimated Remediation Complexity:** Low | **Dependencies:** DBA / SQL migration | **Verification:** Execute `DELETE FROM dbo.AuditLogs` as `boutique_app` in staging and confirm SQL permission error `229`.

### `AUD-002` — Expired Inventory Reservations Never Released (Permanent Stock Lockup DoS)
- **Severity:** `CRITICAL` | **Category:** Business Logic / Database / Availability | **Type:** `CONFIRMED_DEFECT`
- **Affected File:** `src/database/repositories/commerce.repository.ts` (`lines 458, 488-497`), `database/migrations/001_initial_schema.sql` (`lines 723-736`), `database/migrations/002_views_and_procedures.sql` (`lines 112-248`)
- **Description & Technical Explanation:** `checkoutCartAtomic` sets `reserveExpiry = new Date(Date.now() + 30 * 60 * 1000)` and calls `dbo.sp_ReserveInventoryForOrder` (`Status = 'RESERVED'`, `ExpiresAtUtc = @ExpiresAtUtc`). Although `MaterialReservations` defines `'EXPIRED'` in `CK_MR_Status`, zero code paths, stored procedure calls, cron jobs, or webhook handlers (`payment.failed` / `order.expired`) ever query or release expired reservations.
- **Steps to Validate:** Search `src/` and `database/` for `ExpiresAtUtc` and `'EXPIRED'`; only `checkoutCartAtomic` writes `ExpiresAtUtc`, and nothing reads it.
- **Potential Impact:** Any customer (or attacker) checking out without completing Razorpay payment permanently subtracts inventory from `AvailableQuantity`, causing a storewide out-of-stock Denial of Service.
- **Likelihood:** High (happens naturally whenever any user abandons Razorpay checkout).
- **Evidence:** `commerce.repository.ts:458,495-496`; `001_initial_schema.sql:729`.
- **Recommended Solution:** Implement a stored procedure `dbo.sp_ExpireStaleReservations` (locking expired `RESERVED` rows where `ExpiresAtUtc < SYSUTCDATETIME()`, cancelling unpaid `AWAITING_ADVANCE` orders if no capture occurred, decrementing `InventoryVariants.ReservedQuantity`, logging `StockMovements`, and releasing coupons), invoked on a scheduled job AND lazily at the start of `checkoutCartAtomic` / `upsertCartItem`.
- **Estimated Remediation Complexity:** Medium | **Dependencies:** SQL migration + scheduler/lazy hook | **Verification:** Integration test creating an order with past `ExpiresAtUtc` and verifying stock returns to `AvailableQuantity`.

### `AUD-003` — Broken Order State Machine & Unscoped `TAILOR` Status/Pickup Bypass
- **Severity:** `CRITICAL` | **Category:** Authorization / Business Logic / Order Integrity | **Type:** `CONFIRMED_VULNERABILITY`
- **Affected File:** `src/app/api/admin/orders/[id]/status/route.ts` (`lines 27-88`), `src/database/repositories/admin.repository.ts` (`lines 119-160`), `src/database/repositories/commerce.repository.ts` (`lines 912-1149`), `database/seeds/001_seed_core_data.sql` (`lines 90-92`)
- **Description & Technical Explanation:** `POST /api/admin/orders/[id]/status` checks only `requireAdmin("orders.update_status")`, which is seeded to **all 5 roles including `TAILOR`**. Unlike `GET /api/admin/orders`, `POST .../status` does not check `ProductionAssignments` for `TAILOR`, and `updateOrderStatusAdmin` performs zero transition validation. Any `TAILOR` or staff member can transition **any** `orderId` from `AWAITING_ADVANCE` (unpaid), `CANCELLED`, or `REFUNDED` straight to `READY_FOR_PICKUP` (which calls `generatePickupForReadyOrder` without checking `PaidAmount` or `Status` and emails/notifies a 6-digit pickup code), `CANCELLED` (releasing stock), or `REFUNDED`. Additionally, `verifyAndConfirmPickup` (`commerce.repository.ts:1001-1038`) never checks `rec.OrderStatus`, allowing a `CANCELLED`/`REFUNDED` order with a prior `PickupRecord` to become `COMPLETED`.
- **Steps to Validate:** Inspect `status/route.ts:28,48-72`, `admin.repository.ts:119-159`, `commerce.repository.ts:912-987,1001-1038`, and `001_seed_core_data.sql:90-92`.
- **Potential Impact:** Unauthorized order fulfillment without payment, generation of valid pickup codes for unpaid/cancelled orders, stock manipulation, and `TAILOR` lateral IDOR across all customer orders.
- **Likelihood:** High.
- **Evidence:** `updateOrderStatusAdmin` runs `UPDATE dbo.Orders SET Status = @ToStatus` without checking `row.Status` (`admin.repository.ts:138`).
- **Recommended Solution:** Define a strict server-side transition map (`ALLOWED_ORDER_TRANSITIONS`), require `RequiredAdvanceAmount` payment satisfaction before entering production/pickup, restrict `TAILOR` to assigned orders and production statuses only (`STITCHING_IN_PROGRESS`, `QUALITY_CHECK`, etc.), require `pickup.verify` / `refunds.approve` / `MANAGER` for terminal/financial states, and guard `verifyAndConfirmPickup` on `OrderStatus === 'READY_FOR_PICKUP'`.
- **Estimated Remediation Complexity:** Medium | **Dependencies:** None | **Verification:** RBAC + state-machine HTTP/integration tests testing invalid transitions and `TAILOR` scope rejection (`403`/`409`).

### `AUD-004` — Concurrent Payment Overpayment & Terminal-Order Payment Capture
- **Severity:** `CRITICAL` | **Category:** Payments / Data Integrity | **Type:** `CONFIRMED_VULNERABILITY`
- **Affected File:** `src/database/repositories/commerce.repository.ts` (`lines 557-794`), `src/app/api/webhooks/razorpay/route.ts` (`lines 113-177`), `src/frontend/features/commerce/razorpay-browser.ts` (`line 44`), `database/migrations/001_initial_schema.sql` (`lines 619-620`)
- **Description & Technical Explanation:**
  1. `createPaymentOrderForCustomer` (`commerce.repository.ts:557-653`) allows creating multiple open `CREATED` `Payments` rows and Razorpay orders for the same order using different `idempotencyKey`s (`razorpay-browser.ts:44` generates a new UUID per click). When paid, both `verifyAndCaptureRazorpayPayment` (`line 770`) and the webhook (`line 174`) run `SET PaidAmount = PaidAmount + @Amt` without verifying `PaidAmount + @Amt <= TotalAmount`.
  2. Neither `createPaymentOrderForCustomer` nor `verifyAndCaptureRazorpayPayment` rejects orders in `CANCELLED`, `REFUNDED`, `COMPLETED`, `CANCELLATION_REQUESTED`, or `ON_HOLD` status (e.g., paying a cancelled order whose inventory was already released).
  3. `dbo.Orders` lacks `CHECK (PaidAmount <= TotalAmount)`, allowing `RemainingBalance AS (TotalAmount - PaidAmount)` (`001:620`) to become negative.
- **Steps to Validate:** Read `commerce.repository.ts:577-645,679-775`, `webhooks/razorpay/route.ts:113-176`, and `001_initial_schema.sql:619-620`.
- **Potential Impact:** Double-charging customers, negative `RemainingBalance`, and accepting money for cancelled/unfulfilled orders.
- **Likelihood:** High (double-click/multi-tab payment or delayed webhook race).
- **Evidence:** `SET PaidAmount = PaidAmount + @Amt` (`commerce.repository.ts:770`, `webhooks/razorpay/route.ts:174`) with no order-status guard in `createPaymentOrderForCustomer`/`verifyAndCaptureRazorpayPayment`.
- **Recommended Solution:** Reject `create-order`/`verify`/webhook for terminal/held order statuses; cancel/invalidate open `CREATED` `Payments` or enforce a single active online `Payments` row per `(OrderId, Status='CREATED')`; verify `PaidAmount + @Amt <= TotalAmount` atomically before capture; add `CK_Ord_PaidMax CHECK (PaidAmount <= TotalAmount)` in SQL.
- **Estimated Remediation Complexity:** Medium | **Dependencies:** SQL migration | **Verification:** Concurrent payment integration tests verifying second capture fails/triggers refund-review and `RemainingBalance >= 0`.

---

## 2. High Findings (`AUD-005` – `AUD-020`)

### `AUD-005` — Pre-Account Takeover & Email Enumeration via Unverified Email in Customer OTP Registration
- **Severity:** `HIGH` | **Category:** Authentication | **Type:** `CONFIRMED_VULNERABILITY`
- **Affected File:** `src/database/repositories/auth.repository.ts` (`lines 141-188`), `src/app/api/v1/auth/otp/verify/route.ts` (`lines 60-99`)
- **Description & Technical Explanation:** During `MOBILE` OTP registration, `OtpVerifySchema` optionally accepts `email`. `findOrCreateCustomerAccount` inserts that email into `dbo.Users.Email` with `EmailVerified = 0`. However, login lookup (`lines 146-147`) checks `WHERE u.UserType = 'CUSTOMER' AND (u.MobileE164 = @Identifier OR u.Email = @Identifier)` without requiring `EmailVerified = 1`. If an attacker registers via mobile using a victim's email, and the victim later logs in via `EMAIL` OTP, the victim is logged into the attacker-controlled account (which the attacker can still access via their mobile OTP). Additionally, if the supplied email already exists on any `CUSTOMER` or `STAFF` row, `UX_Users_Email` fails and `otp/verify/route.ts:99` returns raw `(err as Error).message`.
- **Potential Impact:** Account pre-hijacking / cross-channel takeover and email registration enumeration.
- **Likelihood:** Medium.
- **Recommended Solution:** Do not bind an unverified `email` to `dbo.Users.Email` during `MOBILE` registration (require separate `EMAIL_VERIFY` OTP challenge before setting `Email`), match login strictly on verified fields (`(@IsMobile = 1 AND MobileE164 = @Identifier AND MobileVerified = 1) OR (@IsMobile = 0 AND Email = @Identifier AND EmailVerified = 1)`), and return sanitized errors on `otp/verify`.
- **Estimated Remediation Complexity:** Medium | **Verification:** Integration test confirming attacker cannot pre-bind victim email and victim email OTP creates an isolated account.

### `AUD-006` — Broken Client IP Resolution Causes Global Rate-Limit DoS or Proxy Spoofing Bypass
- **Severity:** `HIGH` | **Category:** Security / Configuration | **Type:** `CONFIRMED_VULNERABILITY`
- **Affected File:** `src/backend/auth/guards.ts` (`lines 116-165`), `src/backend/config/env.ts` (`lines 44-45`), `src/proxy.ts` (`lines 35-46`)
- **Description & Technical Explanation:** `getClientIp` reads `(req as NextRequest & { ip?: string }).ip ?? null`, which is `null` in Next.js 16 Node runtime. When `TRUSTED_PROXY_HEADERS === "false"` (default), `resolveClientIp` falls back to `"127.0.0.1"` for **every user**, causing all users globally to share one rate-limit bucket (`otp:ip:127.0.0.1`, `admin-login:127.0.0.1`). When `TRUSTED_PROXY_HEADERS === "true"`, `const remoteIsTrusted = !normalizedRemote || trustedSet.has(normalizedRemote)` treats `null` as trusted, bypassing `TRUSTED_PROXY_IPS` validation (`proxy.ts:35-46` similarly trusts `x-forwarded-host` without checking `TRUSTED_PROXY_IPS`).
- **Potential Impact:** Global authentication/OTP denial-of-service with 10–12 requests (default config) or trivial `X-Forwarded-For` rate-limit bypass if upstream proxy doesn't sanitize headers.
- **Likelihood:** High.
- **Recommended Solution:** Require trusted reverse proxy (`X-Real-IP` / overwritten `X-Forwarded-For`) in production, enforce `TRUSTED_PROXY_HEADERS=true` only when ingress is strictly firewalled behind the proxy, remove the `!normalizedRemote` bypass, and validate `Host`/`X-Forwarded-Host` against `APP_URL` in `proxy.ts`.
- **Estimated Remediation Complexity:** Medium | **Verification:** Unit tests on `resolveClientIp` + reverse-proxy integration test.

### `AUD-007` — MFA Enrollment/Rotation Allows Passwordless Secret Overwrite & Unthrottled 6-Digit TOTP Brute Force
- **Severity:** `HIGH` | **Category:** Authentication / MFA | **Type:** `CONFIRMED_VULNERABILITY`
- **Affected File:** `src/app/api/admin/auth/mfa/route.ts` (`lines 43-130`)
- **Description & Technical Explanation:** `PUT /api/admin/auth/mfa` accepts 6-digit `totpCode` with **zero rate limiting or attempt counter** (window `±1` step = 3 valid codes per 30s). `POST /api/admin/auth/mfa` immediately overwrites `dbo.StaffProfiles.MfaSecretEncrypted` without verifying password or current TOTP—even if `MfaEnabled = 1`—and `PUT` does not revoke other active `ADMIN` sessions.
- **Potential Impact:** TOTP brute-forcing on unenrolled/rotating sessions, instant admin lockout via single `POST`, or silent MFA takeover from an unattended unlocked session.
- **Likelihood:** Medium.
- **Recommended Solution:** Add `enforceSharedRateLimit` (`5/300s` per `userId` & IP) + failure counter on `PUT`; require `currentPassword` (and current `totpCode` when `MfaEnabled = 1`) on `POST`; store pending secret separately until confirmed; revoke other `ADMIN` sessions on `PUT`.
- **Estimated Remediation Complexity:** Medium | **Verification:** Route test verifying rate limit `429` and password/TOTP gate on rotation.

### `AUD-008` — RBAC Data Leakage on `GET /api/admin/dashboard` & `GET /api/admin/catalog-meta`
- **Severity:** `HIGH` | **Category:** Authorization / RBAC | **Type:** `CONFIRMED_VULNERABILITY`
- **Affected File:** `src/app/api/admin/dashboard/route.ts` (`lines 6-19`), `src/database/repositories/admin.repository.ts` (`lines 6-75`), `src/app/api/admin/catalog-meta/route.ts` (`lines 28-59`), `database/seeds/001_seed_core_data.sql` (`lines 76-97`)
- **Description & Technical Explanation:**
  1. `GET /api/admin/dashboard` checks only `dashboard.view` (held by all 5 roles, including `TAILOR` and `DESIGNER`), yet unconditionally returns `recentCustomers` (`u.Email`, `u.MobileE164`), `recentPayments`, `FilteredRevenue`, `upcomingAppointments`, and `lowStock` (`SupplierPhone`). `TAILOR` lacks `customers.read`, `payments.read`, `appointments.read`, and `reports.read`.
  2. `GET /api/admin/catalog-meta` checks only `products.read` (held by `DESIGNER` and `ACCOUNTANT`), yet unconditionally returns `dbo.Coupons` (`coupons.manage`), `dbo.Reviews` with customer names/unmoderated reviews (`cms.manage`), and `dbo.ContentPages` (`cms.manage`).
- **Potential Impact:** Unauthorized exposure of customer PII (`Email`, `MobileE164`), supplier contacts, and financial/marketing records to lower-privileged staff roles.
- **Likelihood:** High.
- **Recommended Solution:** Gate each sub-query and response field on `auth.session.permissions` (`customers.read`, `payments.read`, `appointments.read`, `reports.read`, `coupons.manage`, `cms.manage`).
- **Estimated Remediation Complexity:** Low | **Verification:** RBAC HTTP tests as `TAILOR`, `DESIGNER`, and `ACCOUNTANT`.

### `AUD-009` — Cross-Customer `measurementProfileId` IDOR in Design Requests & Cart Checkout
- **Severity:** `HIGH` | **Category:** Authorization / IDOR | **Type:** `CONFIRMED_VULNERABILITY`
- **Affected File:** `src/database/repositories/studio.repository.ts` (`line 41`), `src/database/repositories/commerce.repository.ts` (`line 464`)
- **Description & Technical Explanation:** Both `createDesignRequest` and `checkoutCartAtomic` accept `measurementProfileId` from the customer request and insert it into `dbo.DesignRequests.MeasurementProfileId` / `dbo.OrderItems.MeasurementProfileId` without verifying that the profile belongs to `params.customerProfileId` and `IsArchived = 0`.
- **Potential Impact:** Customers can link another patron's private `MeasurementProfileId` onto their own design briefs and orders.
- **Likelihood:** Medium.
- **Recommended Solution:** Query `dbo.MeasurementProfiles WHERE MeasurementProfileId = @MeasId AND CustomerProfileId = @CustId AND IsArchived = 0` inside both transactions and reject with `403`/`404` if missing.
- **Estimated Remediation Complexity:** Low | **Verification:** Integration test attempting to attach Customer B's `MeasurementProfileId` as Customer A.

### `AUD-010` — Runtime SQL 500 Crash in `GET /api/admin/production` (`oi.TitleSnapshotEn`)
- **Severity:** `HIGH` | **Category:** API / Database | **Type:** `CONFIRMED_DEFECT`
- **Affected File:** `src/app/api/admin/production/route.ts` (`line 64`), `database/migrations/001_initial_schema.sql` (`line 641`)
- **Description & Technical Explanation:** `GET /api/admin/production` selects `oi.TitleSnapshotEn AS ItemTitle` from `dbo.OrderItems oi`. Per `001_initial_schema.sql:641`, the column on `dbo.OrderItems` is `TitleEn`, not `TitleSnapshotEn`.
- **Potential Impact:** Every call to `GET /api/admin/production` (loading the Admin Orders & Production Assignments workspace) fails at runtime with SQL Server error `Invalid column name 'TitleSnapshotEn'` (HTTP 500).
- **Likelihood:** High (100% deterministic when SQL Server executes the query).
- **Recommended Solution:** Replace `oi.TitleSnapshotEn` with `oi.TitleEn`.
- **Estimated Remediation Complexity:** Low | **Verification:** Integration test invoking `GET /api/admin/production` against SQL Server.

### `AUD-011` — Broken Refund Workflow (Missing Creation API, Gateway Call in `SERIALIZABLE` TX, Partial Refund Bug)
- **Severity:** `HIGH` | **Category:** Payments / Database / Business Logic | **Type:** `CONFIRMED_DEFECT`
- **Affected File:** `src/app/api/admin/refunds/route.ts` (`lines 39-100`), `database/seeds/001_seed_core_data.sql` (`line 55`)
- **Description & Technical Explanation:** (1) No endpoint in `src/app/api/**` ever inserts rows into `dbo.Refunds` (`refunds.request` permission is unused). (2) `POST /api/admin/refunds` executes `await createRazorpayRefund(...)` *inside* `withTransaction(..., "SERIALIZABLE")`; if DB update/commit fails after Razorpay succeeds, retrying issues a duplicate refund. (3) Unconditionally sets `Orders.Status = 'REFUNDED'` and `Payments.Status = 'REFUNDED'` without checking partial refunds (`RefundAmount < PaidAmount`), never updates `Orders.PaidAmount`, never releases stock (`sp_ReleaseInventoryForOrder`), never inserts `OrderStatusHistory`, and leaves `IN_STORE` refunds in `'APPROVED'` with `Orders.Status` unchanged.
- **Potential Impact:** Duplicate gateway refunds, corrupted financial/order statuses, and unserviceable refund requests.
- **Likelihood:** High once refunds are used.
- **Recommended Solution:** Add `POST /api/admin/refunds` / request endpoint (`refunds.request`) validating refundable cap (`SUM(previous approved/refunded) + amount <= PaidAmount`), transition `Refunds` to `PROCESSING` in DB before calling Razorpay outside the DB transaction, then finalize `PARTIALLY_REFUNDED` vs `REFUNDED`, adjust `PaidAmount` (or track net captured), log `OrderStatusHistory`, and release inventory on full cancellation/refund.
- **Estimated Remediation Complexity:** High | **Verification:** Refund unit/integration tests with mocked Razorpay + partial/full refund scenarios.

### `AUD-012` — Payment `IdempotencyKey` Cross-User Collisions, Orphaned Rows & Purpose Drift
- **Severity:** `HIGH` | **Category:** Payments / Database | **Type:** `CONFIRMED_DEFECT`
- **Affected File:** `database/migrations/001_initial_schema.sql` (`line 761`), `src/database/repositories/commerce.repository.ts` (`lines 297-318,520-528,592-629`), `src/frontend/features/commerce/razorpay-browser.ts` (`line 44`)
- **Description & Technical Explanation:** `dbo.Payments.IdempotencyKey` is globally `UNIQUE` across all customers (`001:761`). In `checkoutCartAtomic`, lookup filters `AND o.CustomerProfileId = @CustId`—so if Customer B sends a key already used by Customer A, insert hits SQL 2627 (`CHECKOUT_FAILED`). Furthermore, `checkoutCartAtomic` inserts a `CREATED` `Payments` row with the checkout key while `razorpay-browser.ts:44` calls `/create-order` with a *fresh* `crypto.randomUUID()`, leaving the checkout `Payments` row orphaned forever. Conversely, if `/create-order` reuses a `Payments` row with `GatewayOrderId IS NULL`, it never checks `params.purpose` or `ExpectedAmount`.
- **Potential Impact:** Cross-user checkout failures, orphaned `CREATED` payment rows, and potential payment-purpose/amount mismatch on key reuse.
- **Likelihood:** Medium.
- **Recommended Solution:** Scope idempotency keys per customer/order (`UNIQUE (OrderId, IdempotencyKey)` or `(CustomerProfileId, IdempotencyKey)`), stop inserting an empty `Payments` row during `checkoutCartAtomic` (let `createPaymentOrderForCustomer` create it once), and validate `PaymentPurpose` + `ExpectedAmount` when reusing any row.
- **Estimated Remediation Complexity:** Medium | **Verification:** Integration tests covering cross-user keys and retry idempotency.

### `AUD-013` — Razorpay Webhook Ignores `payment.failed` / `refund.*`, Misses History & Stores Unredacted PII
- **Severity:** `HIGH` | **Category:** Payments / Webhooks / Privacy | **Type:** `CONFIRMED_DEFECT`
- **Affected File:** `src/app/api/webhooks/razorpay/route.ts` (`lines 76-185`)
- **Description & Technical Explanation:** Webhook handler only acts on `eventType === "payment.captured"`: `payment.failed`, `refund.created`, `refund.processed`, and `refund.failed` are marked `PROCESSED` with no DB state updates. On `payment.captured`, it allows capturing orders in `CANCELLATION_REQUESTED` or `REFUND_PENDING`, omits inserting `dbo.OrderStatusHistory`, marks unknown-order events `PROCESSED`, and persists raw unredacted Razorpay JSON (customer email/contact) in `PaymentWebhookEvents.PayloadJson`.
- **Potential Impact:** Failed payments and async refund updates never reconcile, cancelled-pending orders get captured, audit history is incomplete, and raw PII sits in webhook logs.
- **Likelihood:** High in production webhook traffic.
- **Recommended Solution:** Handle `payment.failed` and `refund.processed`/`refund.failed`, reject capture on `CANCELLATION_REQUESTED`/`REFUND_PENDING` (flag for refund), insert `OrderStatusHistory`, return non-`PROCESSED` status when order/payment row is missing, and redact customer PII before storing `PayloadJson`.
- **Estimated Remediation Complexity:** Medium | **Verification:** Webhook payload unit/integration tests for all event types.

### `AUD-014` — GST & Discount Calculation Inconsistency Across Storefront Cart and Studio Quotations
- **Severity:** `HIGH` | **Category:** Payments / Financial Integrity / Business Logic | **Type:** `CONFIRMED_DEFECT`
- **Affected File:** `src/database/repositories/commerce.repository.ts` (`lines 110-188,366-423`), `src/database/repositories/studio.repository.ts` (`lines 266-286`)
- **Description & Technical Explanation:**
  1. In `commerce.repository.ts`, `subtotalPaise` accumulates `gst.totalPaise` (post-tax gross in *both* `INCLUSIVE` and `EXCLUSIVE` modes), then subtracts coupon `discountPaise` without proportionally recalculating `taxPaise`. Thus `SubtotalAmount` includes tax, `TaxAmount` reflects pre-discount tax, and `Subtotal - Discount + Tax !== Total` in `EXCLUSIVE` mode.
  2. In `studio.repository.ts:272`, quotations always call `computeExclusiveGst` (ignoring `BusinessSettings.GstMode`), store pre-tax net in `SubtotalAmount`, and subtract `DiscountAmount` without reducing `totalTaxPaise`.
  3. `/api/admin/reports` sums `Orders.TaxAmount`, overstating GST liability on discounted orders.
- **Potential Impact:** Inaccurate GST reporting (`GSTR-1`/accounting), inconsistent invoice math between channels, and customer confusion.
- **Likelihood:** High on any discounted or `EXCLUSIVE`-mode order.
- **Recommended Solution:** Standardize `SubtotalAmount` as pre-tax or consistently documented net/gross, apply discounts proportionally across tax slabs before finalizing `TaxAmount` and `TotalAmount`, and honor `BusinessSettings.GstMode` consistently (or document custom quotes as explicitly tax-exclusive).
- **Estimated Remediation Complexity:** Medium | **Verification:** Unit tests verifying `Subtotal - Discount + Tax == Total` across mixed-GST carts and discounted quotations.

### `AUD-015` — Admin Appointment Cancellation Leaks Slot Capacity (`sp_CancelAppointmentSlot` Bypassed)
- **Severity:** `HIGH` | **Category:** Business Logic / Database | **Type:** `CONFIRMED_DEFECT`
- **Affected File:** `src/app/api/admin/appointments/route.ts` (`lines 40-53`), `database/migrations/002_views_and_procedures.sql` (`lines 346-394`)
- **Description & Technical Explanation:** `PATCH /api/admin/appointments` directly runs `UPDATE dbo.Appointments SET Status = @Status ...` without calling `dbo.sp_CancelAppointmentSlot` or locking `AvailabilitySlots`. Cancelling an appointment via Admin never decrements `BookedCount` (permanently leaking slot capacity), and changing a `CANCELLED` appointment back to `CONFIRMED` never increments `BookedCount` or checks `MaxCapacity`.
- **Potential Impact:** Slots remain falsely full after admin cancellations or become overbooked beyond `MaxCapacity`.
- **Likelihood:** High.
- **Recommended Solution:** Route admin `CANCELLED` transitions through `sp_CancelAppointmentSlot` (or a unified transactional procedure handling `CANCELLED`/`NO_SHOW` vs active states with `UPDLOCK, HOLDLOCK` on `AvailabilitySlots`).
- **Estimated Remediation Complexity:** Low | **Verification:** Integration test confirming admin cancellation decrements `BookedCount` and reactivation checks capacity.

### `AUD-016` — Stored XSS Vector via `meetingJoinUrl` (`javascript:` / `data:` Schemes)
- **Severity:** `HIGH` | **Category:** Security / XSS | **Type:** `CONFIRMED_VULNERABILITY`
- **Affected File:** `src/app/api/admin/appointments/route.ts` (`line 10`), `src/frontend/features/account/CustomerAccountClient.tsx` (`lines 1558-1566`)
- **Description & Technical Explanation:** `UpdateAppointmentSchema` validates `meetingJoinUrl` with `z.string().url()`, which in Zod accepts any syntactically valid URI including `javascript:alert(1)` or `data:text/html,...`. `CustomerAccountClient.tsx:1560` renders `<a href={apt.MeetingJoinUrl} target="_blank" rel="noreferrer">` directly (note also missing `noopener`).
- **Potential Impact:** A malicious or compromised staff account (`DESIGNER`/`MANAGER`) can inject a `javascript:` link that executes in the customer's browser on click.
- **Likelihood:** Low-Medium.
- **Recommended Solution:** Validate `meetingJoinUrl` server-side with `new URL(val)` enforcing `protocol === "https:"` (plus optional `http:` for local dev), and sanitize with a safe-URL helper before rendering `<a href>` with `rel="noopener noreferrer"`.
- **Estimated Remediation Complexity:** Low | **Verification:** Unit test rejecting `javascript:`/`data:` URLs in `UpdateAppointmentSchema` and frontend helper.

### `AUD-017` — Weak 5-Byte PDF Validation, Raw Storage & `inline` Serving
- **Severity:** `HIGH` | **Category:** Security / File Uploads | **Type:** `CONFIRMED_VULNERABILITY`
- **Affected File:** `src/backend/integrations/storage.ts` (`lines 38-40,91-95`), `src/app/api/files/private/[id]/route.ts` (`lines 85-91`)
- **Description & Technical Explanation:** `detectVerifiedMimeType` accepts any file beginning with the 5 bytes `%PDF-` (`length >= 12`), writes the raw buffer untouched to disk, and `GET /api/files/private/[id]` serves it with `"Content-Disposition": inline` and `"Content-Security-Policy": "sandbox"`. Browser native PDF viewers vary in enforcing `sandbox` CSP on embedded PDFs containing `/JavaScript`, `/OpenAction`, `/Launch`, or phishing links.
- **Potential Impact:** Malicious polyglot or active-content PDFs served inline to staff/designers or customers.
- **Likelihood:** Medium.
- **Recommended Solution:** Validate full PDF structure (`%PDF-1.` header + `%%EOF` trailer), reject PDFs containing `/JavaScript`, `/JS`, `/OpenAction`, `/AA`, `/Launch`, `/EmbeddedFile`, `/RichMedia`, and serve `application/pdf` strictly with `Content-Disposition: attachment` (never `inline`).
- **Estimated Remediation Complexity:** Medium | **Verification:** Upload security tests with active-tag PDFs and polyglot payloads, plus header check verifying `attachment`.

### `AUD-018` — Unbounded `sharp()` Image Decompression & Pre-Validation Multipart Buffering (DoS)
- **Severity:** `HIGH` | **Category:** Security / Availability / Performance | **Type:** `CONFIRMED_VULNERABILITY`
- **Affected File:** `src/backend/integrations/storage.ts` (`lines 93,156-170`), `src/app/api/v1/design-requests/[id]/attachments/route.ts` (`lines 32,60`), `src/app/api/admin/products/route.ts` (`lines 374,407`)
- **Description & Technical Explanation:**
  1. `sharp(params.buffer)` uses default pixel limits (~268 MP) and default `animated` settings without upfront dimension checks—a `<10 MB` crafted PNG/WEBP decompression bomb can allocate >1 GB RAM.
  2. `savePublicProductImageVariants` calls `sharp(params.buffer)` **three separate times** instead of `.clone()`, tripling memory/CPU cost.
  3. Both upload routes call `await req.formData()` *before* inspecting `Content-Length`, buffering arbitrarily large multipart requests in Node memory prior to checking `file.size`.
- **Potential Impact:** Out-of-memory server crash / Denial of Service.
- **Likelihood:** Medium.
- **Recommended Solution:** Check `Content-Length` header against `MAX_PRIVATE_UPLOAD_BYTES` + multipart overhead before `req.formData()`; configure `sharp(buf, { limitInputPixels: 40_000_000, animated: false, failOn: "error" })` and check `.metadata()` width/height <= `8000`; decode once and `.clone()` in `savePublicProductImageVariants`.
- **Estimated Remediation Complexity:** Low | **Verification:** Unit tests verifying oversized pixel dimensions and oversized `Content-Length` are rejected cleanly.

### `AUD-019` — Production Config Fails to Enforce `REQUIRE_PRIVILEGED_MFA`, `DB_ENCRYPT=true` & Migration TLS
- **Severity:** `HIGH` | **Category:** Configuration / Security | **Type:** `CONFIRMED_VULNERABILITY`
- **Affected File:** `src/backend/config/env.ts` (`lines 18,30,56-73`), `src/database/scripts/migrate.ts` (`lines 46-47`)
- **Description & Technical Explanation:** In `NODE_ENV === "production"`, `env.ts` validates secret prefixes and non-local `DB_TRUST_SERVER_CERT`, **but** allows `REQUIRE_PRIVILEGED_MFA="false"` (its default) and `DB_ENCRYPT="false"`. Meanwhile, `src/database/scripts/migrate.ts:47` defaults `DB_TRUST_SERVER_CERT` to `"true"` with no production remote-host check.
- **Potential Impact:** Silent disabling of mandatory MFA for `SUPER_ADMIN`/`MANAGER`/`ACCOUNTANT` and unencrypted/MITM-vulnerable SQL Server connections in production.
- **Likelihood:** Medium-High on misconfigured deployments.
- **Recommended Solution:** In `env.ts` production checks, require `DB_ENCRYPT === "true"`, require `REQUIRE_PRIVILEGED_MFA === "true"` (or explicit conscious override), enforce `>= 32` char secret length, and apply the same TLS guard inside `migrate.ts`.
- **Estimated Remediation Complexity:** Low | **Verification:** Security unit tests in `tests/security/security-controls.test.ts`.

### `AUD-020` — `seed-admin.ts` Can Elevate Existing Customer Accounts to `SUPER_ADMIN`
- **Severity:** `HIGH` | **Category:** Authentication / Authorization | **Type:** `POTENTIAL_VULNERABILITY`
- **Affected File:** `src/database/scripts/seed-admin.ts` (`lines 39-75`)
- **Description & Technical Explanation:** `seed-admin.ts` queries `SELECT UserId FROM dbo.Users WHERE Email = @Email` without `AND UserType = 'STAFF'`. If a customer account already exists with `ADMIN_BOOTSTRAP_EMAIL`, the script sets `PasswordHash`, sets `Status = 'ACTIVE'`, and assigns `SUPER_ADMIN` role to that customer user (while leaving `UserType = 'CUSTOMER'` and no `StaffProfiles` row, breaking staff profile assumptions).
- **Potential Impact:** Unexpected privilege elevation or corrupted `STAFF` account state during bootstrap.
- **Likelihood:** Low (operational/bootstrap edge case).
- **Recommended Solution:** Scope lookup to `UserType = 'STAFF'`, fail explicitly if a `CUSTOMER` already owns that email, and ensure a `StaffProfiles` row exists.
- **Estimated Remediation Complexity:** Low | **Verification:** Code inspection / dry-run test.

---

## 3. Medium Findings (`AUD-021` – `AUD-041`)

| ID | Title | Category | Affected File(s) & Lines | Description & Recommended Solution | Complexity |
|---|---|---|---|---|---|
| `AUD-021` | Staff login timing oracle, lockout race & pre-password status leaks | Authentication | `src/database/repositories/auth.repository.ts:212-227,258-296` | Skips `scrypt` for missing/inactive staff (timing leak); non-atomic `FailedLoginAttempts` increment race bypasses 5-attempt lockout; returns `423 ACCOUNT_LOCKED`/`401 MFA_REQUIRED` revealing email existence. Fix: constant dummy `scrypt`, atomic SQL increment, generic `401` on locked/invalid, async `scrypt`. | Medium |
| `AUD-022` | TOTP replay allowed within 90-second validity window | Authentication | `src/backend/auth/crypto.ts:97-112`, `src/database/repositories/auth.repository.ts:306-316` | `verifyTotpCode` allows `windowSteps = 1` without persisting `LastUsedTotpStep` on `StaffProfiles`. Replay within 90s succeeds. Fix: store and reject `step <= LastUsedTotpStep`. | Low |
| `AUD-023` | Session cookie prefix, session rotation & concurrent session gaps | Authentication | `src/backend/auth/session.ts:6-7,35-80`, `src/database/repositories/admin.repository.ts:716-723` | Use `__Host-` cookie prefix in prod, revoke prior cookie on re-login, cap concurrent sessions per user, and rotate active session `TokenHash` on own-password change. | Low |
| `AUD-024` | OTP cooldown race condition & unvalidated `purpose` handling | Authentication | `src/database/repositories/auth.repository.ts:22-63`, `src/app/api/v1/auth/otp/verify/route.ts:49-67` | Wrap `requestOtpChallenge` check+insert in `SERIALIZABLE` tx with `UPDLOCK, HOLDLOCK` keyed on `Identifier` (not per `Purpose`); restrict `otp/verify` login/registration to `LOGIN_OTP`/`REGISTER_OTP`. | Medium |
| `AUD-025` | Missing rate limits (`pickup/verify`, `mfa`, `staff`, `files`) & fixed-window collision | Security / API | `src/app/api/admin/pickup/verify/route.ts`, `database/migrations/003_shared_rate_limits_and_indexes.sql:57-88` | Add rate limits on 6-digit `pickupCode` verification, `DELETE /api/admin/auth/mfa`, `POST /api/admin/staff`, `GET /api/files/private/[id]`, and `otp/verify` per-identifier; hash long keys before 180-char slice; handle PK collision in `usp_ConsumeRateLimit`. | Medium |
| `AUD-026` | Staff governance self-`RESET_PASSWORD` & `ACCOUNTANT` delegation edge case | Authorization | `src/database/repositories/admin.repository.ts:450-498` | Block `target.userId === actorUserId` on `RESET_PASSWORD` (force `/api/admin/auth/password` with `currentPassword`), and protect `ACCOUNTANT` (privileged MFA role) like `MANAGER`. | Low |
| `AUD-027` | `proxy.ts` CSRF omitted-`Origin`, `X-Forwarded-Host` trust, `'unsafe-inline'` CSP & missing `no-store` | Security / Headers | `src/proxy.ts:14-108,137-141` | Validate `Referer` or synchronizer token when `Origin` is absent; validate `Host`/`X-Forwarded-Host` against `APP_URL`/`TRUSTED_PROXY_IPS`; move to nonce CSP + `object-src 'none'`; add `/api/v1/auth`, `/api/v1/quotations`, `/api/v1/reviews`, `/api/health` to `no-store`; set `Secure` on `BOUTIQUE_LOCALE` in prod. | Medium |
| `AUD-028` | External `createRazorpayOrder` HTTP call inside `SERIALIZABLE` DB tx | Payments / Concurrency | `src/database/repositories/commerce.repository.ts:557-653` | Calling Razorpay network API while holding `UPDLOCK, HOLDLOCK` on `dbo.Orders` risks lock contention/orphan gateway orders. Fix: insert pending `Payments` row, call Razorpay outside tx, then attach `GatewayOrderId`. | Medium |
| `AUD-029` | Unsuperseded `SENT` quotations allow duplicate orders; missing DesignRequest state guards | Business Logic | `src/database/repositories/studio.repository.ts:226-390`, `src/app/api/admin/design-requests/route.ts:122-170` | `createAndSendQuotation` should expire prior `SENT` versions and block `CONVERTED_TO_ORDER`/`CANCELLED` requests; `admin/design-requests` needs a valid state-transition map. | Medium |
| `AUD-030` | Coupon per-customer reuse, `PERCENT > 100`, silent invalid ignore & paise truncation | Business Logic / Money | `src/database/repositories/commerce.repository.ts:165-182,405-420`, `src/shared/utils/money.ts:18-26`, `src/app/api/admin/catalog-meta/route.ts:19-26` | Enforce per-customer `CouponUsage` check, cap `PERCENT <= 100` in schema + DB check, reject invalid coupons at checkout, decrement `UsedCount` on cancellation, and round (or reject >2 decimals) in `parseInrToPaise`. | Medium |
| `AUD-031` | Concurrency races & deadlock risks (`checkout`, `cart`, `wishlist`, `measurements`, `profile DELETE`) | Database / Concurrency | `commerce.repository.ts:28-43,320-346,460-498`, `measurements.repository.ts:259-299`, `wishlist/route.ts:36-41`, `profile/route.ts:90-116` | Sort `CartItems` by `InventoryVariantId` + lock `Carts` before `DELETE`; use `MERGE`/catch 2627 in `Carts` & `Wishlists`; add `UPDLOCK, HOLDLOCK` in `confirmMeasurementByCustomer`; wrap `DELETE /api/v1/account/profile` in `SERIALIZABLE` tx; add deadlock retry helper in `tx.ts`. | Medium |
| `AUD-032` | Same-day past-time appointment slots & multi-booking on pooled slots | Business Logic / Database | `database/migrations/002_views_and_procedures.sql:280-330`, `src/database/repositories/appointments.repository.ts:34-40` | Filter `StartTime > IST_NOW` when `SlotDate = IST_TODAY` in both `listOpenAppointmentSlots` and `sp_BookAppointmentSlot`; enforce unique active customer booking per pooled slot. | Low |
| `AUD-033` | Unvalidated query/date inputs (`500` crashes) & raw `(err as Error).message` leaks | API / Error Handling | `v1/products/route.ts:18-22`, `v1/notifications/route.ts:28`, `admin/orders/route.ts:18-19`, `admin/design-requests/route.ts:41`, `admin/reports/route.ts:9-10`, `v1/appointments/route.ts:19-20`, `v1/design-requests/route.ts`, `admin/production/route.ts`, `v1/reviews/route.ts`, `v1/auth/otp/verify/route.ts:99`, `attachments/route.ts:78`, `admin/products/route.ts:448` | Validate all query ints (`z.coerce.number().int().positive()`), calendar dates (`!isNaN(Date.parse(...))` + round-trip check), `notificationId`, and `productId` existence; replace raw `err.message` responses with sanitized error codes. | Medium |
| `AUD-034` | Cancellation ignores `acknowledgedNonRefundableAdvance`, allows re-cancel & notifies pickup code pre-commit | Business Logic | `src/app/api/v1/orders/[id]/cancel/route.ts:33-38`, `src/database/repositories/commerce.repository.ts:869-878,973-986` | Enforce `acknowledgedNonRefundableAdvance === true` when `PaidAmount > 0`, block `CANCELLATION_REQUESTED`/`REFUND_PENDING`/`STITCHING_IN_PROGRESS` self-cancellation, and move `queueNotification` outside `withTransaction` post-commit. | Low |
| `AUD-035` | Missing DB `CHECK` and `UNIQUE` constraints on financial & confirmation tables | Database | `database/migrations/001_initial_schema.sql:189-199,455-460,613-651,758-760` | Add `CHECK (PaidAmount <= TotalAmount)` on `Orders`, `CHECK (PaidAmount <= ExpectedAmount)` on `Payments`, non-negative checks on `OrderItems`, `Quotations` bounds, `Coupons` `PERCENT <= 100`, and `UNIQUE (MeasurementProfileId, VersionNumber)` on `MeasurementConfirmations`. | Medium |
| `AUD-036` | Missing Next.js error/loading boundaries, swallowed `fetch` errors, unconfirmed deactivation & stale `?tab` | Frontend / UI/UX | `src/app/`, `ProductPurchaseBox.tsx:93-167`, `CustomerAccountClient.tsx:270,301-379,542-569,664-780`, `AdminPortalClient.tsx:270-511`, `CatalogCmsSection.tsx`, `OrdersProductionSection.tsx`, `StaffSecuritySection.tsx`, `StudioDesignerSection.tsx` | Add `error.tsx`/`loading.tsx`/`not-found.tsx`; add `try/catch` + `!res.ok` error banners across all client mutations/loads; add loading skeleton on `/account`; add confirmation modal before account deactivation; sync `tab` with `initialTab`. | Medium |
| `AUD-037` | Forced dynamic SSR, uncached queries, dead `content-pages` tag, 7-fetch `/account` waterfall & missing pagination | Performance | `src/app/layout.tsx:35`, `[locale]/layout.tsx:13`, `storefront.repository.ts:179-560`, `admin/cms/route.ts:107`, `CustomerAccountClient.tsx:301-373`, `AdminPortalClient.tsx:279` | Cache `listPublishedProducts`/`getPublishedProductBySlug`/`getPublishedContentPage`/`listApprovedReviews` with matching tags; parallelize product detail queries; lazy-load `/account` tabs; add UI pagination to Admin & Customer orders. | Medium |
| `AUD-038` | `sitemap.ts` 24-product limit, inherited homepage canonical on `/account`/`/checkout`/`/auth`, missing descriptions/OG & `robots.ts` `/auth` | SEO | `src/app/sitemap.ts:35-65`, `src/app/(storefront)/[locale]/layout.tsx:41`, `src/app/robots.ts:13-22`, `src/proxy.ts:99-105`, storefront pages | Paginate/remove 24-item cap in `sitemap.ts` + add `alternates.languages`/`lastModified`; remove homepage `alternates` from `[locale]/layout.tsx` (put on `[locale]/page.tsx`); add `metadataBase`, per-page `description`, `openGraph`, and disallow `/[locale]/auth`. | Medium |
| `AUD-039` | WCAG 2.2 AA contrast failures, unlabeled inputs, mobile drawer focus trap & table/tab semantics | Accessibility | `page.tsx:376`, `ProductCard.tsx:81`, `ProductPurchaseBox.tsx:178`, `CatalogBrowser.tsx:97-103`, `StorefrontHeaderClient.tsx:152-206`, `CustomerAccountClient.tsx:795-816,1120-1158`, `AdminPortalClient.tsx`, `OrdersProductionSection.tsx` | Darken gold/muted text for >= 4.5:1 contrast; add `<label>`/`aria-label`, `aria-describedby`, `aria-current="page"`, `role="tablist"`/`tab`, table `<caption>`/`scope="col"`, and focus trap/restore on mobile drawer. | Medium |
| `AUD-040` | Windows-only scripts, unimplemented SMS/Email/WhatsApp/S3 stubs, ephemeral `public/images/uploads` not gitignored & no supervisor/backup automation | Infrastructure / DevOps | `Start-Local.ps1`, `Deploy-Production.ps1`, `scripts/*.ps1`, `.gitignore`, `src/backend/integrations/*`, `database/backup_restore/backup_database.sql` | Wire live SMS/Email OTP + S3/Cloudinary adapters; add `public/images/uploads/` to `.gitignore`; add cross-platform Node/Docker scripts (`output: "standalone"`), process supervisor, log rotation, and scheduled encrypted DB + media backups. | High/Medium (Blocker) |
| `AUD-041` | Zero HTTP route, proxy, component, E2E, SEO or payment-webhook tests; silent DB test skip | Testing | `tests/**`, `vitest.config.ts` | Add HTTP/RBAC/CSRF/payment/webhook integration tests, upload security tests, SEO metadata/sitemap tests, Playwright + axe-core E2E suite, and fail CI if DB integration tests skip unintentionally. | Medium |

---

## 4. Low Findings (`AUD-042` – `AUD-051`)

| ID | Title | Category | Affected File(s) & Lines | Description & Recommended Solution | Complexity |
|---|---|---|---|---|---|
| `AUD-042` | Missing audit log events across logout, slot creation, reviews, coupons, profile & MFA/PW failures | Security / Audit | `admin/auth/logout/route.ts`, `v1/auth/me/route.ts`, `admin/appointments/route.ts`, `admin/catalog-meta/route.ts`, `v1/account/profile/route.ts`, `admin/auth/mfa/route.ts`, `admin/auth/password/route.ts` | Record `recordAuditLog` on all security/admin mutations and failed MFA/password-change checks. | Low |
| `AUD-043` | Validation order, missing `StepQuantity`, `SELECT *` leak & misleading `VerifiedPurchase` | API / Business Logic | `admin/catalog-meta/route.ts:62-65`, `commerce.repository.ts:205-253,817`, `v1/reviews/route.ts:30-44`, `schemas/commerce.ts:146` | Run `requireAdmin` before parsing `kind`; validate `StepQuantity` on cart upsert; list explicit `Orders` columns instead of `SELECT *`; scope `VerifiedPurchase` to `OrderItems` matching `productId`; validate `authorizedPersonPhone`. | Low |
| `AUD-044` | Unescaped `LIKE` wildcards, non-deterministic `roles[0]`, rollback script bugs | Database | `storefront.repository.ts:208`, `admin.repository.ts:93`, `admin/customers/route.ts:11`, `session.ts:200-217`, `database/rollbacks/003*.sql`, `004*.sql` | Escape `%`, `_`, `[` in `LIKE`; `ORDER BY r.Code` in `getAdminSession`; guard `OBJECT_ID('dbo.SchemaMigrations')` in `003_rollback`; fix `004_rollback` Unicode risk. | Low |
| `AUD-045` | Disk write before DB commit (orphan files), 10-file TOCTOU, `".."` filename, `PENDING` scan allowed | File Storage | `storage.ts:45-48`, `attachments/route.ts:51-71`, `admin/products/route.ts:408-433`, `files/private/[id]/route.ts:34-58` | Clean up written disk files in `catch` if DB fails; enforce 10-file cap inside tx; disallow `.`/`..` in `sanitizeOriginalFileName`; wrap `files/private/[id]` DB query in `try/catch`; deny `'PENDING'` scans if AV scanner added. | Low |
| `AUD-046` | UI & localization polish (`IN` vs `INCH`, untranslated Hindi strings, unclearable `MeetingJoinUrl`, static gallery) | UI/UX / i18n | `DesignStudioClient.tsx:589`, `page.tsx:324,392`, `CustomerAccountClient.tsx`, `products/[slug]/page.tsx:119-136`, `admin/appointments/route.ts:49`, `OrdersProductionSection.tsx:159-160`, `AdminPortalClient.tsx:983` | Fix `mp.Unit === "INCH"`, localize remaining strings & status enums, make gallery thumbnails interactive, allow clearing `MeetingJoinUrl`, disable unchanged `Update`, fix `adjVariantId` `""` handling. | Low |
| `AUD-047` | JSON-LD completeness (`BreadcrumbList`, `AggregateOffer`, `openingHoursSpecification`) & unused CMS SEO fields | SEO | `products/[slug]/page.tsx:68-83`, `storefront-data.ts:48-71`, `about-designer/page.tsx`, `faqs/page.tsx`, `legal/[pageKey]/page.tsx` | Use lowest offer/AggregateOffer + `BreadcrumbList`, add `openingHoursSpecification`/`sameAs`/`image` to `ClothingStore`, wire `SeoTitle`/`SeoDescription` into CMS pages. | Low |
| `AUD-048` | Synchronous monolithic client tabs, unbounded page numbers, duplicate fetch block, missing `remotePatterns` | Performance / Code Quality | `CustomerAccountClient.tsx`, `AdminPortalClient.tsx`, `CatalogBrowser.tsx:153`, `next.config.ts:33-36` | Split tabs with `next/dynamic`, window pagination links, deduplicate `loadAll`/`init`, configure `images.remotePatterns`. | Low |
| `AUD-049` | `tel:`/`mailto:` links missing, `<main tabIndex={-1}>`, admin default `lang` | Accessibility | `StorefrontShell.tsx:45,64,68`, `contact/page.tsx:54,58`, `app/layout.tsx:35-43` | Use `<a href="tel:...">` and `<a href="mailto:...">`, add `tabIndex={-1}` on `#main-content`. | Low |
| `AUD-050` | Account deactivation leaves PII & private files un-anonymized; webhook stores unredacted JSON | Privacy | `v1/account/profile/route.ts:90-125`, `webhooks/razorpay/route.ts:76-78` | Implement DPDP PII anonymization + private file purge policy after retention window; redact PII from `PayloadJson`. | Low |
| `AUD-051` | Unused config/schemas/permissions (`SESSION_SIGNING_SECRET`, `LogoUrl`, `customers.write`, `refunds.request`) & `PUBLIC_MEDIA_CDN_URL` CSP | Configuration / Code Quality | `env.ts:24,35`, `proxy.ts:89`, `schemas/auth.ts:57-66`, `001_seed_core_data.sql:39,55` | Remove dead env/schemas or wire them properly; include `PUBLIC_MEDIA_CDN_URL` origin in CSP `img-src`. | Low |

---

## 5. Informational Observations (`AUD-052` – `AUD-055`)

- **`AUD-052` (`OBSERVATION`):** `getIntegrationsHealth()` (`src/backend/integrations/status.ts`) accurately distinguishes `READY`, `DEVELOPMENT_ONLY`, `CONFIGURATION_MISSING`, and `NOT_IMPLEMENTED` without falsely reporting stubbed SMS/Email/WhatsApp/S3/Cloudinary/Daily adapters as active.
- **`AUD-053` (`OBSERVATION`):** Zero SQL injection vulnerabilities found across all `47` routes and `7` repositories; cryptographic primitives (`scrypt`, AES-256-GCM TOTP, HMAC-SHA256 with `timingSafeEqual`, `serializeJsonLd` XSS escaping, `logger.ts` secret redaction) are cleanly implemented.
- **`AUD-054` (`OBSERVATION`):** Database schema (`63` tables, `3` views, `5` stored procedures, `440` constraints, `133` total indexes) and integer-paise `money.ts` engine provide a strong foundational model.
- **`AUD-055` (`OBSERVATION`):** Storefront/Admin client bundle isolation is clean and enforced (`tests/security/security-controls.test.ts`), and all safe static checks (`typecheck`, `lint`, `format:check`, `test:unit` 20/20, `test:security` 16/16) pass.

---

## 6. Complete 47-Route API Verification Summary

All **47** files matching `src/app/api/**/route.ts` were inspected:
- **Core / Webhook / Private Files (`3`):** `/api/health` (`GET`), `/api/files/private/[id]` (`GET`), `/api/webhooks/razorpay` (`POST`).
- **Customer & Public `v1` (`22`):** `/api/v1/auth/{me,otp/request,otp/verify}`, `/api/v1/account/{profile,wishlist,measurements,measurements/[id]}`, `/api/v1/appointments`, `/api/v1/cart`, `/api/v1/checkout/cart`, `/api/v1/design-requests`, `/api/v1/design-requests/[id]`, `/api/v1/design-requests/[id]/attachments`, `/api/v1/notifications`, `/api/v1/orders`, `/api/v1/orders/[id]`, `/api/v1/orders/[id]/cancel`, `/api/v1/payments/{create-order,verify}`, `/api/v1/products`, `/api/v1/quotations/[id]/decision`, `/api/v1/reviews`.
- **Admin (`22`):** `/api/admin/auth/{login,logout,mfa,password}`, `/api/admin/{appointments,audit-logs,catalog-meta,cms,customers,dashboard,design-requests,inventory,orders,orders/[id]/status,pickup/verify,production,products,quotations,refunds,reports,settings,staff}`.

*(Detailed per-route findings are cross-referenced in `SECURITY_AUDIT.md` and Sections 1–4 above.)*

---

## 7. Phase 13 — Consolidated Final Assessment

1. **Total files inspected:** `192` listed project source/DB/script/test/asset files (`125` in `src/`, `13` in `database/`, `8` in `scripts/`, `6` in `tests/`, `35` in `public/`, plus root config/automation scripts, `messages/{en,hi}.json`, and `docs/README.md`).
2. **Total API routes inspected:** `47` route files.
3. **Database objects inspected:** `63` tables, `3` views, `5` stored procedures (`0` triggers).
4. **Total confirmed findings (Critical–Low):** `51` (`4` Critical, `16` High, `21` Medium, `10` Low).
5. **Critical findings:** `4` (`AUD-001`–`AUD-004`).
6. **High findings:** `16` (`AUD-005`–`AUD-020`).
7. **Medium findings:** `21` (`AUD-021`–`AUD-041`).
8. **Low findings:** `10` (`AUD-042`–`AUD-051`).
9. **Informational recommendations/observations:** `4` (`AUD-052`–`AUD-055`).
10. **Tests executed:** `typecheck`, `lint`, `format:check`, `test:unit` (`20`), `test:security` (`16`).
11. **Tests passed:** `36` Vitest tests (`20` unit + `16` security) + `typecheck` + `lint` + `format:check`.
12. **Tests failed:** `0`.
13. **Tests skipped / not executed:** `tests/integration/db-concurrency.test.ts`, `tests/integration/end-to-end-workflows.test.ts` (`NOT EXECUTED` — require live SQL Server and perform DB mutations), `npm run build` (`NOT EXECUTED` — writes `.next/`).
14. **Areas not verified:** Live SQL Server execution & `EXPLAIN`/Query Store plans, live Razorpay sandbox webhook/checkout round-trips, live multi-viewport (`320px`–`1920px`) browser DOM/axe-core checks, Core Web Vitals (`LCP`, `INP`, `CLS`), and `npm audit` (offline sandbox).
15. **Production deployment blockers:** `AUD-001`–`AUD-020` plus `AUD-040` (unimplemented SMS/Email OTP delivery in production where `ALLOW_DEV_OTP_CONSOLE` is disabled; ephemeral local media disk; missing process supervisor & backup automation).

### Final Verdict: **`NOT READY FOR PRODUCTION`**

---

## 8. Phase 14 — Prioritized Remediation Roadmap (No Code Modified)

### PHASE A — Critical Security & Integrity Blockers *(Mandatory)*
1. **`AUD-001`:** Revoke `DELETE`/`UPDATE` on `dbo.AuditLogs`, `OrderStatusHistory`, `StockMovements`, `PaymentWebhookEvents`, `SchemaMigrations` for `boutique_app` | Files: `database/setup/01_create_app_login.sql`, new migration | Dep: DBA | Risk: Low | Tests: Integration permission deny test.
2. **`AUD-002`:** Implement `sp_ExpireStaleReservations` + lazy/scheduled cleanup | Files: new migration, `commerce.repository.ts` | Dep: SQL migration | Risk: Medium (ensure captured orders are excluded) | Tests: Concurrency expiry integration test.
3. **`AUD-003`:** Enforce strict order status transition state machine, payment preconditions, and `TAILOR` order-assignment scoping | Files: `admin/orders/[id]/status/route.ts`, `admin.repository.ts`, `commerce.repository.ts` | Dep: None | Risk: Medium (may reject legacy manual jumps) | Tests: 5-role RBAC & transition matrix tests.
4. **`AUD-004`:** Reject payments on terminal/held orders, prevent multi-order overpayment (`PaidAmount + Amt <= TotalAmount`), add SQL `CK_Ord_PaidMax` | Files: `commerce.repository.ts`, `webhooks/razorpay/route.ts`, `razorpay-browser.ts`, new migration | Dep: SQL migration | Risk: Medium | Tests: Concurrent double-pay & cancelled-order capture tests.

### PHASE B — High-Priority Security & Financial Fixes *(Mandatory)*
1. **`AUD-005`:** Remove unverified email binding/matching in `findOrCreateCustomerAccount`; sanitize `otp/verify` error | Files: `auth.repository.ts`, `otp/verify/route.ts` | Risk: Low | Tests: Pre-takeover integration test.
2. **`AUD-006`:** Fix `resolveClientIp` (`!normalizedRemote` trust bypass) & `proxy.ts` `X-Forwarded-Host` validation | Files: `guards.ts`, `proxy.ts`, `env.ts` | Dep: Reverse proxy headers | Risk: Medium | Tests: IP/host spoofing unit tests.
3. **`AUD-007` & `AUD-019`:** Rate-limit `PUT /api/admin/auth/mfa`, require re-auth on `POST`, enforce `REQUIRE_PRIVILEGED_MFA=true` & `DB_ENCRYPT=true` in prod, fix `migrate.ts` TLS default | Files: `mfa/route.ts`, `env.ts`, `migrate.ts` | Risk: Low-Medium | Tests: Security unit + MFA route tests.
4. **`AUD-008` & `AUD-009`:** Filter `dashboard` & `catalog-meta` payloads by permission; verify `measurementProfileId` ownership in `studio.repository.ts` & `commerce.repository.ts` | Risk: Low | Tests: RBAC & IDOR tests.
5. **`AUD-010`:** Fix `oi.TitleSnapshotEn` -> `oi.TitleEn` in `src/app/api/admin/production/route.ts` | Risk: Zero | Tests: `GET /api/admin/production` integration test.
6. **`AUD-011`, `AUD-012`, `AUD-013`, `AUD-014`:** Rebuild refund workflow (creation API, gateway call outside TX, partial vs full refund math), fix checkout `IdempotencyKey` scoping & orphan `Payments`, handle `payment.failed`/`refund.*` webhooks, and unify GST + discount calculation | Files: `refunds/route.ts`, `commerce.repository.ts`, `studio.repository.ts`, `webhooks/razorpay/route.ts`, new migration | Risk: High (financial logic) | Tests: Full payment/refund/GST test suite.
7. **`AUD-015` & `AUD-016`:** Route admin appointment cancellation through `sp_CancelAppointmentSlot`; enforce `https:`/`http:` on `meetingJoinUrl` | Files: `admin/appointments/route.ts`, `CustomerAccountClient.tsx` | Risk: Low | Tests: Appointment capacity & XSS URL unit tests.
8. **`AUD-017` & `AUD-018`:** Harden PDF validation + force `Content-Disposition: attachment`; bound `sharp()` `limitInputPixels`/`animated: false`/`.clone()` + `Content-Length` pre-check | Files: `storage.ts`, `files/private/[id]/route.ts`, `attachments/route.ts`, `admin/products/route.ts` | Risk: Low | Tests: Upload fuzz/bomb unit tests.
9. **`AUD-020`:** Restrict `seed-admin.ts` to `UserType = 'STAFF'` | Risk: Zero | Tests: Seed dry-run test.

### PHASE C — Functional Defects & Data Integrity *(Mandatory Before Scale)*
- Fix `AUD-021`–`AUD-035`: staff login timing/lockout race, TOTP step replay, `__Host-` cookies & session rotation, OTP cooldown tx & purpose check, missing rate limits (`pickup/verify`), self-password-reset bypass, `proxy.ts` CSRF omitted-`Origin` & `no-store`, Razorpay `orders.create` outside DB tx, quotation version superseding, per-customer coupon limits & `PERCENT <= 100`, cart/wishlist/measurement/deactivation concurrency fixes, past-time slot filtering, query/date `NaN`/`500` input validation, cancellation edge cases, and DB `CHECK`/`UNIQUE` constraints.

### PHASE D — Performance & Database Optimizations *(Recommended)*
- Fix `AUD-037`, `AUD-044`, `AUD-048`: Cache `listPublishedProducts`/`getPublishedProductBySlug`/`getPublishedContentPage`/`listApprovedReviews` with matching tags, parallelize product detail queries, lazy-load `/account` & `/admin` tabs (`next/dynamic`), fix 7-fetch waterfall, add admin pagination, escape `LIKE` wildcards, switch `scryptSync` to async `scrypt`, and add `images.remotePatterns`.

### PHASE E — UI/UX, Accessibility & SEO *(Recommended)*
- Fix `AUD-036`, `AUD-038`, `AUD-039`, `AUD-046`, `AUD-047`, `AUD-049`: Add Next.js `error.tsx`/`loading.tsx`/`not-found.tsx`, `try/catch` + confirmation modal on deactivation, sync `?tab=wishlist`, fix `INCH` vs `IN` & Hindi strings, fix WCAG contrast/labels/mobile focus trap/table semantics, fix `sitemap.ts` >24 pagination, remove inherited canonical from `[locale]/layout.tsx`, add descriptions/OG/`robots.ts` `/auth` disallow, and complete JSON-LD schemas.

### PHASE F — Testing, Monitoring & Production Hardening *(Mandatory Ops Readiness)*
- Fix `AUD-040`, `AUD-041`, `AUD-042`, `AUD-045`, `AUD-050`, `AUD-051`: Implement live SMS/Email OTP + S3/Cloudinary adapters, ignore `public/images/uploads/` in `.gitignore`, provide Linux/Docker (`output: "standalone"`) & process supervision, automated encrypted DB + media backups, log rotation/monitoring, complete audit logging, and build HTTP/RBAC/payment/Playwright+axe-core automated test suites.

---

## 9. Post-Remediation Status Matrix (`2026-11-30`)

*All source code, SQL migration `005`, test, and Git hygiene remediations were applied and re-verified (`typecheck`, `lint`, `format:check`, `test:unit` 25/25, `test:security` 19/19, `next build` PASS). See [REMEDIATION_REPORT.md](file:///d:/GovindUncle/audit/REMEDIATION_REPORT.md), [MOBILE_OPTIMIZATION_REPORT.md](file:///d:/GovindUncle/audit/MOBILE_OPTIMIZATION_REPORT.md), and [GIT_SETUP_REPORT.md](file:///d:/GovindUncle/audit/GIT_SETUP_REPORT.md).*

| ID Range / Finding | Post-Remediation Status | Verification / Remaining Dependency |
|---|---|---|
| `AUD-001` | **Fixed** (SQL script + migration) | `01_create_app_login.sql` & `005_security_integrity_remediation.sql`; requires DBA execution on live SQL Server |
| `AUD-002`, `AUD-003`, `AUD-004` | **Fixed** | Migration `005` + `admin.repository.ts`, `commerce.repository.ts`, route guards; verified via state-machine tests & `typecheck`/`build` |
| `AUD-005` – `AUD-020` | **Fixed** | Code, SQL `005`, & `security-controls.test.ts` (`19/19`) / `security-workflows.test.ts` (`12/12`); DB paths await SQL integration run |
| `AUD-021` – `AUD-035` | **Fixed** | Code, SQL `005`, `money.ts` (`7/7`), `validation-schemas.test.ts` (`6/6`), `proxy.ts`, `withTransaction` retry |
| `AUD-036` | **Fixed** | Error/loading boundaries (`error.tsx`, `not-found.tsx`, `loading.tsx`), client `try/catch`, deactivation confirmation, `initialTab` sync |
| `AUD-037` | **Partially Fixed** | `unstable_cache` tags wired, product detail parallelized, `/account` lazy tabs, admin dynamic sections; dynamic SSR retained intentionally |
| `AUD-038` | **Fixed** | Paginated `sitemap.ts` w/ `alternates.languages`, `robots.ts` `/[locale]/auth`, canonical moved to `[locale]/page.tsx`, `metadataBase`, OG |
| `AUD-039` | **Partially Fixed** | ARIA roles/labels/focus restoration/table semantics applied in UI; automated `Playwright` + `axe-core` audit not run (not installed) |
| `AUD-040` | **Partially Fixed / Blocked by External Dependencies** | `public/images/uploads/` ignored in `.gitignore`; live SMS/Email/WhatsApp adapters, S3 storage, & Linux supervisor/backups require vendor/infra setup |
| `AUD-041` | **Partially Fixed** | Added 8 regression tests (`44` total Vitest specs passing); live DB integration (`test:integration`) & Playwright E2E await DB/browser runner |
| `AUD-042` – `AUD-049` | **Fixed** | Audit log events, `StepQuantity`, `VerifiedPurchase`, `LIKE` escaping, rollbacks `003`/`004`, upload cleanup, UI/JSON-LD/`remotePatterns` polish |
| `AUD-050` | **Partially Fixed** | Razorpay webhook customer PII redacted in `PayloadJson`; scheduled retention purge remains operational policy |
| `AUD-051` | **Fixed** | `PUBLIC_MEDIA_CDN_URL` CSP wired cleanly in `proxy.ts` and `next.config.ts` |
| `AUD-052` – `AUD-055` | **Informational / Verified** | Baseline controls preserved and extended |

---

## 10. Phase 2 Findings & Verified Remediations (`P2-001` – `P2-012`, `2026-11-30`)

*Verified against isolated SQL Server `BoutiqueStudioDB_Test` (`001`–`006`), `34/34` unit specs, `19/19` security specs, `19/19` integration specs, `job:maintenance`, `typecheck`, `lint`, `format:check`, and `next build`. See [`BACKEND_RELIABILITY_AUDIT.md`](file:///d:/GovindUncle/audit/BACKEND_RELIABILITY_AUDIT.md) and [`PHASE_2_REMEDIATION_REPORT.md`](file:///d:/GovindUncle/audit/PHASE_2_REMEDIATION_REPORT.md).*

| ID | Category | Finding Description | Resolution Applied | Verification Status |
|---|---|---|---|---|
| `P2-001` | Concurrency / Deadlock | `checkoutCartAtomic` acquired `SERIALIZABLE` shared/range locks on `Payments` and `InventoryVariants` before `INSERT`/`sp_ReserveInventoryForOrder`, causing `S -> X` deadlocks under 20-way concurrent burst load | Added `WITH (READCOMMITTED)` on pre-insert lookups and upfront ascending `(UPDLOCK, HOLDLOCK)` pre-locking on `InventoryVariants` in `commerce.repository.ts` | **Fixed & Verified** (20-way burst `10` ok / `10` `INSUFFICIENT_STOCK`) |
| `P2-002` | Database / Lock Order | `sp_ReserveInventoryForOrder` locked `MaterialReservations` before `InventoryVariants`, inverting release/expiry lock order | Standardized canonical hierarchy (`Orders -> Coupons -> InventoryVariants ASC -> MaterialReservations ASC`) across all stored procedures in migration `006` | **Fixed & Verified** |
| `P2-003` | Inventory / Expiry | Concurrent lazy expiry calls lacked mutex serialization and could expire reservations during an active Razorpay checkout | Added `sp_getapplock` (`@SkipIfLocked`), `@ProcessedCount OUTPUT`, and 5-min grace window for active `GatewayOrderId` and `PENDING` payments | **Fixed & Verified** |
| `P2-004` | Payments / Multi-Tab | Simultaneous browser tabs creating payments could void Tab A's open Razorpay order or fire duplicate `orders.create` calls | Added `'PENDING'` <45s creation mutex (`409` + `Retry-After: 2`) and <25m open-intent `GatewayOrderId` reuse + `UX_PaymentTx_OneOrderPerPayment` | **Fixed & Verified** |
| `P2-005` | Payments / Anomalies | Late captures after expiry/cancellation or excess captures risked silent loss of proof or `CK_Ord_PaidMax` failures | Unified `captureVerifiedGatewayPaymentTx`: records gateway proof + auto `PENDING_APPROVAL` refund + `PaymentReconciliations` row without exceeding `TotalAmount` | **Fixed & Verified** |
| `P2-006` | Webhooks / Durability | Failed webhooks lacked retry tracking (`AttemptCount`/`LastError`), and out-of-order `FAILED -> CAPTURED` capture needed explicit recovery | Added `PaymentWebhookEvents` columns/index in `006`; allow retrying `FAILED` webhooks while deduping `PROCESSED`; allow `FAILED -> CAPTURED` on payable orders | **Fixed & Verified** |
| `P2-007` | Refunds / Timeouts | Ambiguous Razorpay refund timeouts (`5xx`/`ETIMEDOUT`) vs 4xx rejections were treated identically without gateway sync | Added `withGatewayTimeout` (`12s`), `classifyGatewayError`, `STUCK_REFUND` reconciliations, and `PATCH /api/admin/refunds` `SYNC_GATEWAY`/`RETRY_GATEWAY` | **Fixed & Verified** |
| `P2-008` | Inventory / Pickup | `verifyAndConfirmPickup` looped over `MaterialReservations` manually instead of an idempotent DB procedure | Added `dbo.sp_ConsumeInventoryForOrder` (`006`) and replaced manual loop in `commerce.repository.ts` | **Fixed & Verified** |
| `P2-009` | Refunds / Lock Order | `finalizeRefundSettlementTx` could double-decrement `Coupons.UsedCount` on late refund of already-`CANCELLED` orders; `updateOrderStatusAdmin` updated `Coupons` after releasing stock | Guarded coupon decrement (`OrderStatus NOT IN ('CANCELLED','REFUNDED')`) and ordered `Coupons` update before `sp_ReleaseInventoryForOrder` | **Fixed & Verified** |
| `P2-010` | Transactions / Errors | `mapSqlError` in `tx.ts` did not inspect `originalError?.number`, mapping exhausted Tedious `1205` deadlocks to `DB_ERROR` instead of `DB_BUSY` | Unwrapped both `err.number` and `err.originalError?.number`; mapped `1205`/`1222` to `DB_BUSY` (`503`) | **Fixed & Verified** (`tx.ts` unit + real `1205` integration tests) |
| `P2-011` | Scheduling / Jobs | No dedicated non-request maintenance endpoint or durable job run history table | Added `dbo.ScheduledJobRuns`, `POST /api/internal/jobs/maintenance` (`CRON_JOB_SECRET`), `npm run job:maintenance`, and `/api/health` telemetry | **Fixed & Verified** |
| `P2-012` | Observability | Logs lacked cross-request correlation IDs and operational metric counters | Added `AsyncLocalStorage` `request-context.ts`, `x-correlation-id` propagation in `proxy.ts`/API routes, and `incrementMetric`/`getMetricsSnapshot` | **Fixed & Verified** |

---

## 11. Phase 2.1 Pre-Merge Review Remediations (`REVIEW-001` – `REVIEW-007`, `2026-11-30`)

*Verified after final edits on `feature/backend-reliability-hardening` against `BoutiqueStudioDB_Test` (`25/25` SQL integration specs), `39/39` unit specs, `19/19` security specs, `job:maintenance`, `format:check`, `typecheck`, `lint`, and `next build --webpack`. See [`PHASE_2_1_REMEDIATION_REPORT.md`](file:///d:/GovindUncle/audit/PHASE_2_1_REMEDIATION_REPORT.md) and [`PHASE_2_FINAL_MERGE_REVIEW.md`](file:///d:/GovindUncle/audit/PHASE_2_FINAL_MERGE_REVIEW.md).*

| ID | Category | Finding Description | Resolution Applied | Verification Status |
|---|---|---|---|---|
| `REVIEW-001` | Refunds / Concurrency | `PATCH /api/admin/refunds` lacked a leased `PROCESSING` lock, swallowed lookup errors, and lacked `try/catch` around `createRazorpayRefund` | Extracted `executeRefundReconciliationWorkflow` with `SERIALIZABLE` leased `'PROCESSING'` claim, fail-closed lookup handling (`502` + `STUCK_REFUND`), `try/catch` (`504`/`429`/`400`), `expectedClaimUpdatedAtUtc` fence, and crash lease reclaim | **Fixed & Verified** (SQL integration + spied Razorpay) |
| `REVIEW-002` | Git / Attribution | Untracking `docs/` in `4c0030b` removed `docs/IMAGE_LICENSES.md` from `main` | Added tracked root [`IMAGE_LICENSES.md`](file:///d:/GovindUncle/IMAGE_LICENSES.md) preserving all 34 WebP license records while keeping `docs/` untracked | **Fixed & Verified** |
| `REVIEW-003` | Health / Telemetry | `GET /api/health` queried wrong `JobName` (`'RESERVATION_MAINTENANCE'`) and status (`'IN_PROGRESS'`) | Fixed SQL to `JobName = 'RESERVATION_AND_PAYMENT_MAINTENANCE'` and `Status IN ('OPEN', 'UNDER_REVIEW')` | **Fixed & Verified** (unit + SQL integration) |
| `REVIEW-004` | Refunds / Webhooks | Contradictory `refund.failed` arriving after `REFUNDED` settlement was silently treated as `alreadyFinalized` | Added contradictory failure detection in `finalizeRefundSettlementTx` & `webhooks/razorpay` creating idempotent `PaymentReconciliations` (`OTHER`) + `OrderStatusHistory` alerts while preserving settled financials | **Fixed & Verified** (HTTP webhook SQL integration) |
| `REVIEW-005` | SSR / SEO | Remaining 15 `[locale]/**/page.tsx` routes, `layout.tsx`, `robots.ts`, and `sitemap.ts` called `getEnv().APP_URL` directly | Standardized all remaining storefront pages, `layout.tsx`, `robots.ts`, and `sitemap.ts` onto `getSafeAppUrl()` + `formatPageMetadataAlternates()` | **Fixed & Verified** (unit + `next build`) |
| `REVIEW-006` | Database / Rollback | `006_rollback_backend_reliability_hardening.sql` dropped new tables unconditionally despite header comment | Added `:on error exit` and `THROW 50010`/`50011` non-empty table guards plus accurate manual recovery notes | **Verified by Inspection** (not executed) |
| `REVIEW-007` | Testing / Env Isolation | Integration suites & `run-jobs.ts` allowed `.env.local` (`db83994`) to overwrite `DB_*` test overrides; `end-to-end-workflows.test.ts` reused static session `TokenHash` | Added `env-loader.ts` (`loadEnvLocalPreservingOverrides`, `assertIsolatedTestDatabase` restricting runs to local `BoutiqueStudioDB_Test`), wired into tests/`run-jobs.ts`, and randomized test `TokenHash` | **Fixed & Verified** (`25/25` SQL integration + unit) |

---

## 12. Phase 2.2 Working-Tree Repair & Integration Repeatability (`2026-12-01`)

*See [`PHASE_2_2_FINAL_VERIFICATION.md`](file:///d:/GovindUncle/audit/PHASE_2_2_FINAL_VERIFICATION.md) for complete exit codes and isolation evidence.*

- Restored uncommitted IDE formatting & `Number(recId)`/`Number(rawRecId)` regression in `src/database/repositories/commerce.repository.ts` back to committed `697e0ae` (verified Prettier clean and returning numeric `reconciliationId`s).
- Replaced hardcoded `'2099-12-15'` fixture in `tests/integration/db-concurrency.test.ts` with `allocateUniqueFutureSlotDate()`, tracked dependent `AppointmentId`s before `AvailabilitySlotId`s in `afterAll`, replaced empty `catch {}` with explicit SQL `229` reporting + least-privilege `UPDATE` neutralization while throwing loudly on any non-`229` error, and verified two consecutive `BoutiqueStudioDB_Test` integration runs (`25/25` twice, `exit 0`) without manual DB cleanup between runs.

---

## 13. Phase 3 Storefront, Admin, Accessibility, Auth, OAuth & Demo Tooling (`2026-12-01`)

*Implemented on `feature/phase-3-ui-auth-demo` (starting from `a3106f6` / `db32d1f`). Verified via `format:check`, `typecheck`, `lint`, `test:unit` (`48/48`), `test:security` (`19/19`), `test:integration` (`28/28` on isolated `BoutiqueStudioDB_Test`), `npm run build` (`83` routes), and live `next start` SSR/API probes. See [`PHASE_3_IMPLEMENTATION_REPORT.md`](file:///d:/GovindUncle/audit/PHASE_3_IMPLEMENTATION_REPORT.md), [`PHASE_3_DATABASE_MIGRATION_REVIEW.md`](file:///d:/GovindUncle/audit/PHASE_3_DATABASE_MIGRATION_REVIEW.md), [`PHASE_3_AUTHENTICATION_TEST_REPORT.md`](file:///d:/GovindUncle/audit/PHASE_3_AUTHENTICATION_TEST_REPORT.md), [`PHASE_3_UI_ACCESSIBILITY_TEST_REPORT.md`](file:///d:/GovindUncle/audit/PHASE_3_UI_ACCESSIBILITY_TEST_REPORT.md), and [`PHASE_3_DEMO_DATA_SAFETY_REVIEW.md`](file:///d:/GovindUncle/audit/PHASE_3_DEMO_DATA_SAFETY_REVIEW.md).*

| ID Range / Area | Status | Summary | Verification Evidence |
|---|---|---|---|
| `P3-SF-01` – `P3-SF-12` (Storefront UX) | **Fixed** | Fixed `oi.ProductId` review query bug via `ProductVariants` join; wired PDP reviews, gallery zoom lightbox, size guide, Add-to-Bag error retry, catalog price/custom/stock filters, cart `+/-` qty stepper, checkout measurement selector, inline retry payment, design studio `min` date + draft persistence, account tab skeletons/retries, measurement revision edit form, post-submit attachment upload, localized Hindi enums, and localized 404. | `typecheck`, `lint`, `build`, `phase3-auth-oauth-demo.test.ts`, live SSR `200`/`404` |
| `P3-ADM-01` – `P3-ADM-06` (Admin Portal) | **Fixed** | Fixed null `FilteredRevenue` crash for `DESIGNER`/`TAILOR` roles & aligned KPI keys to `vw_AdminDashboardSummary`; built Reconciliation & Stuck Refund (`SYNC_GATEWAY`/`RETRY_GATEWAY`/`PUT`) + Sandbox banner UI; added `ADD_VARIANT` UI; wired MFA rotation re-auth fields; added `<ConfirmDialog>` for destructive actions; removed duplicate mobile nav. | `typecheck`, `lint`, `build`, `phase3-workflows.test.ts` (SQL integration) |
| `P3-A11Y-01` – `P3-A11Y-05` (WCAG 2.2 AA) | **Verified (`0` Axe Violations)** | Accessible theme tokens, focus traps, roving `tablist`/`tabpanel` navigation, and form associations verified via live headless Chromium `@axe-core/playwright` (`test:a11y` `4/4` after Phase 3.1 `CatalogCmsSection.tsx` label fix). | `test:a11y` (`4/4`, `0` violations across storefront, account, SUPER_ADMIN, DESIGNER) |
| `P3-AUTH-01` – `P3-AUTH-04` (OTP & Lockout) | **Fixed & Verified** | Eliminated double-OTP prompt via single-use HMAC `onboardingToken` (`COMPLETE_ONBOARDING`); added `STAFF` email conflict protection; preserved unverified `extraEmail` in `CustomerProfiles.Notes`; ordered `LockedUntilUtc` check before password mismatch/attempt increment; added session rotation on MFA enrollment. | `phase3-auth-oauth-demo.test.ts`, `phase3-workflows.test.ts` (`3/3`), `storefront.spec.ts` |
| `P3-OAUTH-01` – `P3-OAUTH-03` (Google & Facebook) | **Hardened (`007` Approved, Pending Execution)** | Added Google OIDC (PKCE, nonce, RS256 JWKS w/ key-rotation cache-bust) + Facebook OAuth (`appsecret_proof`, missing-email flow) + `/account` link/unlink + `LINK`-mode session check + `complete` replay protection (`requireNewUser: true`) + migration/rollback `007` (**not executed**). | `phase3-auth-oauth-demo.test.ts`, `phase3-1-oauth-route-guards.test.ts` (`2/2`), `PHASE_3_1_MIGRATION_007_FINAL_REVIEW.md` |
| `P3-DEMO-01` (Demo Data CLI) | **Fixed (`--dry-run` Verified, Not Executed)** | Corrected `AvailabilitySlots`, `MeasurementConfirmations`, `MeasurementHistory`, `Quotations`, `QuotationItems`, and `Coupons` DDL mappings in `demo-seed.ts`; added Zod `DemoManifestSchema`, atomic `.tmp` writes, orphan pre-check, and complete reverse-FK cleanup while keeping `008` omitted. | `phase3-auth-oauth-demo.test.ts` (`validateDemoSafetyGate`, `parseDemoManifest`, `--dry-run`) |

---

## 14. Phase 3.1 Independent QA, Browser E2E, Axe-Core & Hardening (`2026-12-01`)

*See [`PHASE_3_1_INDEPENDENT_QA_REPORT.md`](file:///d:/GovindUncle/audit/PHASE_3_1_INDEPENDENT_QA_REPORT.md), [`PHASE_3_1_PLAYWRIGHT_E2E_REPORT.md`](file:///d:/GovindUncle/audit/PHASE_3_1_PLAYWRIGHT_E2E_REPORT.md), and [`PHASE_3_1_MERGE_READINESS.md`](file:///d:/GovindUncle/audit/PHASE_3_1_MERGE_READINESS.md). Verdict: **APPROVED TO MERGE WITH NON-BLOCKING ISSUES**.*

| ID | Category | Finding Description | Resolution Applied | Verification Status |
|---|---|---|---|---|
| `P3.1-CART-01` | Storefront / Zod / SQL | `mssql` `BIGINT` values (`ProductVariantId`, `ProductId`, `ProductImageId`) arrived as strings in `storefront.repository.ts`, causing `Add to Pickup Bag` to fail `CartItemUpsertSchema` with `400`. | Coerced `BIGINT` IDs to `Number(...)` in `storefront.repository.ts`, `/api/v1/cart/route.ts`, `ProductPurchaseBox.tsx`, and `CartCheckoutClient.tsx`. | **Fixed & Verified** (`storefront.spec.ts` checkout E2E) |
| `P3.1-ADMIN-01` | Admin / SQL Performance | `GET /api/admin/products` ran 3 correlated subqueries per row with wide `NVARCHAR(MAX)` columns before sorting `Products`, hitting `15000ms` SQL `ETIMEOUT`. | Rewrote using `;WITH TopProducts` CTE + `OUTER APPLY` (`143ms`). | **Fixed & Verified** (`admin.spec.ts` `MANAGER` Catalog E2E) |
| `P3.1-DEMO-01` | Demo CLI / SQL Schema | `demo-seed.ts` used wrong table `AppointmentSlots`, nonexistent columns, missing `NOT NULL` columns, unvalidated JSON manifest parsing, and incomplete FK cleanup. | Aligned all queries to `001_initial_schema.sql`, added Zod `DemoManifestSchema` + atomic `.tmp` write + complete reverse-FK cleanup. | **Fixed & Verified** (`phase3-auth-oauth-demo.test.ts`, CLI `--dry-run`) |
| `P3.1-AUTH-01` | OAuth / OIDC | `verifyGoogleIdToken` lacked cache-bust JWKS refresh upon encountering an uncached key `kid`. | Added one-shot `loadJwks(true)` retry when `kid` is absent from cache. | **Fixed & Verified** (`phase3-auth-oauth-demo.test.ts`) |
| `P3.1-AUTH-02` | OAuth / Replay | `POST /api/v1/auth/oauth/complete` omitted `requireNewUser: true`, allowing completion token replay. | Added `requireNewUser: true` returning `409 ONBOARDING_ALREADY_COMPLETED`. | **Fixed & Verified** (`phase3-1-oauth-route-guards.test.ts`) |
| `P3.1-AUTH-03` | OAuth / CSRF Binding | `LINK` callbacks lacked runtime verification comparing active browser customer session against `tx.linkUserId`. | Added `getCustomerSession()?.userId === tx.linkUserId` check in Google & Facebook callbacks. | **Fixed & Verified** (`phase3-1-oauth-route-guards.test.ts`) |
| `P3.1-UI-01` | Storefront / React State | `DesignStudioClient.tsx` persisted initial empty defaults to `sessionStorage` synchronously before the `setTimeout(..., 0)` draft restore fired. | Added `draftRestoredRef` guard before `sessionStorage.setItem`. | **Fixed & Verified** (`storefront.spec.ts`) |
| `P3.1-UI-02` | Account / React State | `CustomerAccountClient.tsx` cleared mutation success banners during immediate post-mutation `inspect*` reloads and cleared file input before upload completion. | Added `preserveBanner` flag to `inspect*` reloaders and `.finally(() => input.value = "")`. | **Fixed & Verified** (`storefront.spec.ts` upload & edit E2E) |
| `P3.1-A11Y-01` | Admin / WCAG 2.2 AA | `axe-core` flagged unlabeled coupon percentage `<input>` in `CatalogCmsSection.tsx` (`label` critical rule). | Added `aria-label` attributes on coupon & service price inputs in `CatalogCmsSection.tsx`. | **Fixed & Verified** (`test:a11y` `4/4`, `0` violations) |
| `P3.1-VER-01` | Verification Coverage | Automated Playwright (`16/16`), `@axe-core/playwright` (`4/4`), static checks, `test:unit` (`50/50`), `test:security` (`19/19`), 2 consecutive `test:integration` runs (`28/28` x 2), and `next build` (`83` routes) all passed against `BoutiqueStudioDB_Test`. | Supersedes `AUD-039` / `AUD-041` pending-browser-runner notes cleanly. | **Verified** |

### Remaining Non-Blocking / Pre-Production Gates (Outside Phase 3.2 Scope)

- **Database Migration `007_oauth_external_logins.sql`:** Approved for isolated test database execution (`PHASE_3_1_MIGRATION_007_FINAL_REVIEW.md`); **not executed** against `BoutiqueStudioDB_Test` or any live database during Phase 3 / 3.1 / 3.2.
- **Demo Seed / Verify / Cleanup CLI (`src/database/scripts/demo-seed.ts`):** Aligned with `001`–`006` DDL and verified via unit tests and `--dry-run`; **not executed live** against any database during Phase 3 / 3.1 / 3.2.
- **Production Infrastructure (Phase 4+):** `OTP_PROVIDER` / `EMAIL_PROVIDER` remain `MOCK` locally; live Razorpay credentials, OAuth client credentials, cloud object storage (replacing local disk uploads), and dedicated monitoring/alerting remain required before production launch.
