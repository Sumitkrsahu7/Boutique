# REST API Documentation

All API handlers live under `src/app/api/**` in Next.js App Router, validate inputs with Zod schemas (`src/shared/schemas/`), use parameterized `mssql`/`Tedious` SQL Server queries, and return structured envelopes:

```json
// Success
{ "ok": true, "data": { ... }, "meta": { "total": 10, "page": 1, "pageSize": 12 } }

// Error
{ "ok": false, "error": { "code": "VALIDATION_ERROR", "message": "..." } }
```

SQL Server errors, stack traces, and internal schema names are stripped before sending HTTP responses (`src/database/connection/tx.ts`, `src/backend/auth/guards.ts`).

---

## 1. Health, Files & Webhooks

| Method & Path | Auth | Behavior | Source |
|---|---|---|---|
| `GET /api/health` | Public | Runs `SELECT 1 AS Ok` against SQL Server `BoutiqueStudioDB`; returns `200` `{ ok: true, status: "healthy", database: "connected" }` or `503`. | `src/app/api/health/route.ts` |
| `GET /api/files/private/[id]` | Customer owner OR Staff (`design_requests.read`) | Streams private design attachment with `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`. Returns `401` when unauthenticated. | `src/app/api/files/private/[id]/route.ts` |
| `POST /api/webhooks/razorpay` | Razorpay `x-razorpay-signature` HMAC | Verifies timing-safe HMAC SHA-256 against raw request body; records unique `ExternalEventId` in `dbo.PaymentWebhookEvents` for idempotent capture/refund processing. | `src/app/api/webhooks/razorpay/route.ts` |

---

## 2. Public & Customer API (`/api/v1/*`)

Customer endpoints marked `CUSTOMER` enforce `requireCustomer()`, deriving `CustomerProfileId` exclusively from the verified server session token (cookie hashed with SHA-256 in `dbo.Sessions`) to prevent cross-customer IDOR.

### 2.1 Authentication & Sessions
| Endpoint | Auth | Notes |
|---|---|---|
| `POST /api/v1/auth/otp/request` | Public (rate-limited) | Requests Mobile or Email OTP (`LOGIN_OTP`, `REGISTER_OTP`, `EMAIL_VERIFY`, `ACCOUNT_RECOVERY`), enforcing 60s resend cooldown and HMAC-SHA256 challenge storage (`dbo.AuthChallenges`). |
| `POST /api/v1/auth/otp/verify` | Public (rate-limited) | Verifies OTP (5-attempt cap, 5-minute TTL), requires `consentAccepted: true` for new registration (`CONSENT_REQUIRED` if omitted), creates customer profile, sets `HttpOnly` session cookie. |
| `GET /api/v1/auth/me` | Optional Customer | Returns current authenticated customer identity and profile summary, or `null` data when logged out. |
| `POST /api/v1/auth/me` | Customer | Logs out and revokes current `CUSTOMER` session in `dbo.Sessions`. |

### 2.2 Public Catalogue & Reviews
| Endpoint | Auth | Notes |
|---|---|---|
| `GET /api/v1/products` | Public | Server-paginated, filterable catalogue (`category`, `type`, `q`, `featured`, `minPrice`, `maxPrice`, `sort`, `page`, `pageSize`). |
| `GET /api/v1/reviews` | Public | Lists approved customer reviews (`ModerationStatus = 'APPROVED'`). |
| `POST /api/v1/reviews` | Customer | Submits review in `PENDING` moderation state. |

### 2.3 Account, Measurements, Design Studio, Quotations, Appointments & Orders
| Endpoint | Auth | Notes |
|---|---|---|
| `GET / PATCH / DELETE /api/v1/account/profile` | Customer | Reads/updates customer profile preferences & notification settings; `DELETE` requests DPDP data anonymization/session revocation. |
| `GET / POST /api/v1/account/measurements` | Customer | Lists customer's measurement profiles or creates a new profile with initial snapshot in `dbo.MeasurementEntries` & `dbo.MeasurementHistory`. |
| `GET / PATCH / POST /api/v1/account/measurements/[id]` | Customer (owner-scoped) | `GET` details & history; `PATCH` appends measurement revision; `POST` records customer measurement confirmation (`dbo.MeasurementConfirmations`). |
| `GET / POST /api/v1/account/wishlist` | Customer | Lists or toggles wishlist items for the authenticated customer. |
| `GET / POST / DELETE /api/v1/design-requests` | Customer | Lists/creates Custom Design Studio requests (`DR-YYYY-NNNNNN`) scoped by `CustomerProfileId`. |
| `GET / POST /api/v1/design-requests/[id]` | Customer (owner-scoped) | `GET` design request, attachments, comments, and itemized quotations; `POST` posts customer Q&A comment (`dbo.DesignComments`). Returns `404` if not owned by caller. |
| `POST /api/v1/design-requests/[id]/attachments` | Customer (owner-scoped, rate-limited) | Multipart upload verified via magic bytes; raster images are re-encoded via `sharp` into stripped `image/webp`; PDFs verified against `%PDF-`; saved outside `public/` in private storage. |
| `POST /api/v1/quotations/[id]/decision` | Customer (owner-scoped) | Customer approves (`APPROVED`, requiring explicit advance terms checkbox), rejects (`REJECTED`), or requests revision (`REVISION_REQUESTED`). `APPROVED` atomically creates a pickup order (`IN_STORE_PICKUP`, `QUOTATION_CUSTOM`, `AWAITING_ADVANCE`) using `RequiredAdvanceAmount` (15% default). |
| `GET / POST / DELETE /api/v1/appointments` | Public (`?date=YYYY-MM-DD`) / Customer (`POST`, `DELETE`) | `GET` with date checks slot availability (using IST date + `ConsultationMode`); `POST` reserves slot atomically using `dbo.sp_BookAppointmentAtomic` / serializable locking; `DELETE` cancels customer-owned appointment. |
| `GET / POST / DELETE /api/v1/cart` | Customer | Manages in-store pickup shopping bag (decimal quantity supported for fabrics measured in meters; integer for garments). |
| `POST /api/v1/checkout/cart` | Customer | Converts pickup cart into order inside SQL Server transaction with `UPDLOCK, HOLDLOCK` stock reservation, coupon calculation, GST inclusive/exclusive paise math, configurable online advance (`25%` ready-made / fabric) or full online pay, and `IdempotencyKey` protection. Returns `EMPTY_CART` (`400`) or `INSUFFICIENT_STOCK` (`409`). |
| `POST /api/v1/payments/create-order` | Customer (owner-scoped) | Computes exact due amount (`ADVANCE`, `FULL_PAYMENT`, or `REMAINING_BALANCE`) in integer paise on the server and returns Razorpay order + public `razorpayKeyId`. Returns `503` (`RAZORPAY_UNCONFIGURED`) if merchant keys are unset. |
| `POST /api/v1/payments/verify` | Customer (owner-scoped) | Verifies Razorpay checkout HMAC SHA-256 signature with `crypto.timingSafeEqual` and updates `PaidAmount` / `RemainingBalance` / order status atomically. |
| `GET /api/v1/orders` & `GET /api/v1/orders/[id]` | Customer (owner-scoped) | Lists customer pickup orders or fetches full order detail, status timeline, payments, and pickup reference. |
| `POST /api/v1/orders/[id]/cancel` | Customer (owner-scoped) | Cancels eligible order (recording customer non-refundable advance acknowledgement) and releases reserved stock inside SQL transaction. |
| `GET / PATCH /api/v1/notifications` | Customer | Lists notifications and marks notification IDs read. |

---

## 3. Isolated Admin API (`/api/admin/*`)

All `/api/admin/*` routes (except `POST /api/admin/auth/login` and `POST /api/admin/auth/logout`) require a valid `ADMIN` session and specific RBAC permission checked server-side in `requireAdmin(permission)`. Routes include `X-Robots-Tag: noindex, nofollow`.

| Endpoint | Method(s) & Required Permission | Responsibility |
|---|---|---|
| `/api/admin/auth/login` | `POST` (Public, rate-limited 10/300s) | Verifies staff scrypt password + TOTP MFA (when enabled), issues `ADMIN` session, writes `STAFF_LOGIN_SUCCESS` / `STAFF_LOGIN_FAILED` to `dbo.AuditLogs`. |
| `/api/admin/auth/logout` | `POST` (Admin session) | Revokes active `ADMIN` session. |
| `/api/admin/dashboard` | `GET` (`dashboard.view`) | Live SQL Server KPIs (`vw_AdminDashboardSummary` + range filters), recent orders, low stock alerts, today's appointments, and third-party integration health checks. |
| `/api/admin/orders` | `GET` (`orders.read`) | Lists pickup orders with channel, status, paid/remaining amounts, and pickup references. |
| `/api/admin/orders/[id]/status` | `POST` (`orders.update_status`) | Advances order through valid 17-state transitions; generates 6-digit pickup verification code & `PKP-*` reference when entering `READY_FOR_PICKUP`. |
| `/api/admin/pickup/verify` | `POST` (`pickup.verify`, plus `payments.record_offline` if settling offline balance) | Verifies `PickupReference` + 6-digit pickup code (HMAC checked), enforces `FORBIDDEN_PAYMENT` (`403`) if remaining balance settlement is attempted without `payments.record_offline`, confirms pickup, settles balance, deducts inventory `OnHandQuantity` & `ReservedQuantity`, and issues receipt number. |
| `/api/admin/customers` | `GET` (`customers.read`) | Searches customer directory with lifetime order stats & measurement count. |
| `/api/admin/design-requests` | `GET` (`design_requests.read`) | Lists Custom Design Studio submissions, measurements, attachments, and quotation summaries. |
| `/api/admin/quotations` | `POST` (`quotations.write`) | Creates itemized quotation, calculates 15% configurable advance in paise, increments version if revised, and sends quotation notification. |
| `/api/admin/appointments` | `GET` (`appointments.read`), `PATCH`/`POST` (`appointments.manage`) | Views consultations, assigns staff/meeting links (including `MANUAL_LINK` video URLs), updates consultation outcomes/schedule slots. |
| `/api/admin/products` | `GET` (`products.read`), `POST` (`products.write`) | Lists and creates/updates products & active SKU variants; invalidates storefront cache tags (`revalidateTag`). |
| `/api/admin/catalog-meta` | `GET` (`products.read`), `POST` (`products.write` \| `cms.manage` \| `coupons.manage`) | Manages tailoring service prices, CMS pages, review moderation (`APPROVED`/`HIDDEN`), and promotional coupons. |
| `/api/admin/inventory` | `GET` (`inventory.read`), `POST` (`inventory.write`) | Reads stock levels (garments & fabrics) and records audited stock adjustments (`StockMovements`, enforcing `OnHandQuantity >= ReservedQuantity`). |
| `/api/admin/refunds` | `GET` (`payments.read`), `POST` (`refunds.approve`) | Lists payment/refund ledger and executes Razorpay/manual refund approvals. |
| `/api/admin/reports` | `GET` (`reports.read`) | Revenue breakdown, channel split (Custom Studio vs Ready-Made/Fabric), and order fulfillment analytics. |
| `/api/admin/settings` | `GET` (`settings.manage`), `PUT` (`settings.manage`) | Reads & updates `BusinessSettings` (configurable boutique name/tagline/address/GSTIN/advance %/GST mode/cutoff/hours). |
| `/api/admin/staff` | `GET` (`staff.manage`), `POST` (`staff.manage`), `PATCH` (`staff.manage`) | Lists staff & roles, creates staff with scrypt password hashing, assigns roles, enables/locks staff accounts. |
| `/api/admin/audit-logs` | `GET` (`audit_logs.read`) | Streams chronological immutable admin/security audit events from `dbo.AuditLogs`. |
