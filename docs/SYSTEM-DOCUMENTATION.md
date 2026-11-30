# System Documentation — Bilingual Boutique, Custom Tailoring & Designer Studio Platform

> **Scope & Truth Policy:** This manual documents the **actual codebase and database implementation** of the platform located at the repository root (`src/`, `database/`, `messages/`, `scripts/`). Wherever a planned integration or UI capability is partially implemented, hardcoded, or awaiting external credentials, it is marked explicitly under **Implementation Status & Known Gaps**.
>
> **Configurable Brand Defaults:** `Atelier [Brand Name]` · **Target Market:** `New Delhi, India` · **Timezone:** `Asia/Kolkata` (`IST`) · **Currency:** `INR` (`₹`) · **Languages:** English (`en`) & Hindi (`hi`).

---

## Table of Contents

1. [System Overview](#1-system-overview)
2. [Technology Stack](#2-technology-stack)
3. [Architecture & Request Flow](#3-architecture--request-flow)
4. [Folder & Module Structure](#4-folder--module-structure)
5. [Public Website Routes (`en` & `hi`)](#5-public-website-routes-en--hi)
6. [Customer Workflows (End-to-End)](#6-customer-workflows-end-to-end)
7. [Complete Backend API Reference (`47` Endpoints)](#7-complete-backend-api-reference-47-endpoints)
8. [Database Architecture Summary (`BoutiqueStudioDB`)](#8-database-architecture-summary-boutiquestudiodb)
9. [External Integrations: Actual Status vs. Configuration](#9-external-integrations-actual-status-vs-configuration)
10. [Known Remaining External Dependencies & Discrepancies](#10-known-remaining-external-dependencies--discrepancies)
11. [Related Existing Documentation](#11-related-existing-documentation)

---

## 1. System Overview

The platform is a monolithic **Next.js 16 App Router** full-stack web application backed by **Microsoft SQL Server (`BoutiqueStudioDB`)** via the native `mssql` (Tedious) connection pool. It serves three core business verticals for an Indian women's fashion boutique and tailoring studio with **in-store pickup fulfillment**:

1. **Ready-Made, Designer Outfit & Fabric E-Commerce:** Bilingual (`en`/`hi`) storefront catalog, variant/stock management (`InventoryVariants`), coupon application, serialized checkout (`sp_ReserveInventoryForOrder`), advance-or-full payment (`25%` configurable ready-made default / `10%` fabric default / `100%` full option), Razorpay online checkout, and 6-digit pickup-code verification at the boutique counter.
2. **Custom Design Studio & Tailoring Quotations:** Authenticated customers submit bespoke outfit design requests with inspirations/sketches (`storage/private` served via authenticated file proxy), reference measurements, and two-way messages. Staff review requests and issue itemized tax-inclusive/exclusive quotations (`15%` default advance policy); upon customer approval, the system atomically creates a `QUOTATION_CUSTOM` order in `AWAITING_ADVANCE`.
3. **Consultations, Measurements & Alterations:** Public open consultation slot browsing and authenticated slot booking (`sp_BookAppointmentSlot` for `IN_STORE` or `VIDEO` mode), versioned customer measurement profiles (`MeasurementProfiles`, `MeasurementRevisions`), wishlists, approved review display, and customer cancellation requests.

---

## 2. Technology Stack

| Layer | Technology / Package | Version (`package.json`) | Purpose in This Project |
|---|---|---|---|
| **Framework** | Next.js (App Router + React Server Components + Route Handlers) | `^16.0.0` | Unified SSR/ISR storefront, `/admin` portal, and JSON API (`/api/*`). Dev uses `--turbopack`; build uses `--webpack`. |
| **UI Runtime** | React & React DOM | `^19.1.0` | Client components for catalog filters, cart/checkout, studio, account, and admin dashboard. |
| **Language** | TypeScript (`strict`) | `^5.8.3` | End-to-end typed DTOs, API envelopes, and database repository contracts. |
| **Styling** | Tailwind CSS + `@tailwindcss/postcss` | `^4.1.0` | Editorial luxury design system and responsive storefront/admin layouts. |
| **Icons** | `lucide-react` | `^0.511.0` | Vector UI icons without third-party icon CDNs. |
| **Database Driver** | `mssql` (Tedious) + `@types/mssql` | `^12.2.0` | Parameterized T-SQL queries, `SERIALIZABLE` transactions, and stored procedures against SQL Server. |
| **Validation** | `zod` | `^4.0.0` | Schema validation for environment variables (`src/backend/config/env.ts`) and API request payloads (`src/shared/schemas/*`). |
| **Payments** | `razorpay` Node SDK | `^2.9.8` | Server-side Razorpay order creation, HMAC-SHA256 verification, webhooks, and refunds. |
| **Image Processing** | `sharp` | `^0.34.2` | Strips EXIF/GPS metadata & re-encodes raster uploads to WebP; generates catalog image variants (`280x373`, `480x640`, `960x1280`). |
| **Testing & Tooling** | `vitest`, `eslint`, `eslint-config-next`, `prettier`, `tsx` | `^3.1.3` / `^9.26.0` / `^3.5.3` / `^4.19.4` | `46` automated Vitest checks (`20` unit, `16` security, `10` integration), linting, formatting, and migration CLI execution. |

---

## 3. Architecture & Request Flow

Next.js 16 uses `src/proxy.ts` (replacing legacy `middleware.ts`) as the edge request boundary before pages and API handlers execute.

```mermaid
flowchart TB
    Browser["Customer / Admin Browser"] -->|"HTTP/HTTPS"| Proxy["src/proxy.ts (CSP, Security Headers, CSRF Origin Check, Locale Redirect)"]
    Proxy -->|"/ -> /en or /hi (BOUTIQUE_LOCALE cookie)"| Storefront["Storefront RSC + Client Features\nsrc/app/(storefront)/[locale]/**"]
    Proxy -->|"/admin or /admin/login"| AdminUI["Admin Portal\nsrc/app/(admin)/admin/**"]
    Proxy -->|"/api/v1/** & /api/admin/** & /api/files/private/[id]"| API["Next.js Route Handlers\nsrc/app/api/**"]
    Razorpay["Razorpay Cloud"] -->|"POST /api/webhooks/razorpay\n(Bypassed from CSRF origin check; HMAC verified)"| API

    Storefront --> Repos
    AdminUI --> API
    API --> Guards["Auth & RBAC Guards\nsrc/backend/auth/{session,guards,crypto}.ts"]
    Guards --> Repos["SQL Repositories\nsrc/database/repositories/*.ts"]
    API --> Integrations["Integrations\nrazorpay.ts · storage.ts · notifications.ts · status.ts"]
    Repos --> Pool["mssql Singleton Pool\nsrc/database/connection/{pool,tx}.ts"]
    Pool -->|"TCP 1433 / TLS"| SQL[("Microsoft SQL Server\nBoutiqueStudioDB (63 Tables, 3 Views, 5 Procs)")]
    Integrations --> Disk[("Local Filesystem\nstorage/private/ & public/images/uploads/")]
```

### Key Architectural Behaviors

- **Single Deployable Monolith:** Storefront, Admin Portal, API endpoints, file proxy, and webhook receiver run inside one Next.js process (`npm run start`).
- **Next.js 16 Proxy (`src/proxy.ts`):**
  - Enforces security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, CSP, and `Strict-Transport-Security` when `NODE_ENV=production`).
  - Rejects cross-site mutating requests (`POST`/`PUT`/`PATCH`/`DELETE`) to `/api/*` (except `/api/webhooks/*`) when `Sec-Fetch-Site: cross-site` or `Origin` host mismatches request/configured `APP_URL` (`403 CSRF_ORIGIN_MISMATCH`).
  - Sets `X-Robots-Tag: noindex, nofollow` and `Cache-Control: private, no-store, max-age=0` on `/admin`, `/api/admin`, `/api/files/private`, private customer API routes, and `/account`, `/cart`, `/checkout`.
  - Redirects locale-less storefront paths using `BOUTIQUE_LOCALE` cookie (defaulting to `en`).
- **Dual Cookie Session Model:** Customers use `__boutique_cust_sid` (`14 days` TTL) and staff/admins use `__boutique_admin_sid` (`12 hours` TTL), stored exclusively as SHA-256 hashes in `dbo.Sessions`.

---

## 4. Folder & Module Structure

| Path | Ownership & Responsibility |
|---|---|
| `src/app/` | Next.js App Router layouts, metadata (`robots.ts`, `sitemap.ts`), global styles, `(storefront)/[locale]/**` pages, `(admin)/admin/**` pages, and `api/**` route handlers. |
| `src/frontend/` | Customer-facing components (`CatalogBrowser.tsx`, `ProductCard.tsx`, `StorefrontHeaderClient.tsx`, `StorefrontShell.tsx`), feature widgets (`account`, `appointments`, `auth`, `catalog`, `commerce`, `studio`), and client helpers (`i18n.ts`, `storefront-data.ts`, `form-validation.ts`). |
| `src/admin/` | Staff/Admin portal UI: `AdminLoginClient.tsx` and the monolithic 12-tab `AdminPortalClient.tsx` (`2,104` lines). |
| `src/backend/` | Server-only configuration (`env.ts`, `logger.ts`), authentication & RBAC (`crypto.ts`, `session.ts`, `guards.ts`), and integration adapters (`razorpay.ts`, `storage.ts`, `notifications.ts`, `status.ts`). |
| `src/database/` | `mssql` singleton pool & transaction wrapper (`connection/pool.ts`, `connection/tx.ts`), 7 domain repositories (`admin`, `appointments`, `auth`, `commerce`, `measurements`, `storefront`, `studio`), and CLI scripts (`scripts/migrate.ts`, `scripts/seed-admin.ts`). |
| `src/shared/` | Shared constants (`constants/boutique.ts`), Zod schemas (`auth.ts`, `commerce.ts`), response envelope types (`types/api.ts`), and utilities (`date-ist.ts`, `money.ts`, `seo.ts`, `validation/contact.ts`). |
| `src/proxy.ts` | Next.js 16 edge request filter (CSP, security headers, CSRF origin guard, locale routing). |
| `database/` | Versioned SQL Server scripts: `setup/` (`2` scripts), `migrations/` (`001`–`004`), `seeds/` (`2` scripts), `rollbacks/` (`003`–`004`), `backup_restore/` (`2` scripts), and `queries/ssms_admin_inspection.sql`. |
| `messages/` | Bilingual UI translation dictionaries (`en.json`, `hi.json` in UTF-8). |
| `public/` | Static assets (`favicon.ico`, editorial hero/lifestyle/catalog `.webp` images generated cleanly, runtime upload directory `images/uploads/`). |
| `storage/` | Runtime local disk storage: `private/` (EXIF-stripped attachments & PDFs), `logs/`, and `deployment/` manifests/reports (ignored from Git). |
| `scripts/` | PowerShell automation helpers (`common.ps1`, `check-environment.ps1`, `check-database.ps1`, `run-quality-checks.ps1`, `run-tests.ps1`, `verify-deployment.ps1`), provider template (`providers/ProviderAdapter.template.ps1`), and `assets/generate-editorial-assets.mjs`. |
| `tests/` | Vitest test suites under `unit/`, `security/`, and `integration/` (`37` tests across `6` files). |
| `docs/` | Architecture, database, API, security, operational, and user documentation. |
| Root Files | `Start-Local.ps1`, `Deploy-Production.ps1`, `next.config.ts`, `tsconfig.json`, `vitest.config.ts`, `eslint.config.mjs`, `.env.example`, `package.json`. |

---

## 5. Public Website Routes (`en` & `hi`)

Every customer-facing page exists under both `/en/...` and `/hi/...` via `src/app/(storefront)/[locale]/`.

| Route Pattern | Source Directory | Purpose & Auth Requirement |
|---|---|---|
| `/[locale]` | `(storefront)/[locale]/page.tsx` | Bilingual homepage, announcement bar, collections/editorial highlights, featured pieces. Public. |
| `/[locale]/collections` | `(storefront)/[locale]/collections/` | Full garment catalog browser with filter/sort/search/pagination (`CatalogBrowser.tsx`). Public. |
| `/[locale]/collections/[slug]` | `(storefront)/[locale]/collections/[slug]/` | Garment category-filtered catalog listing. Public. |
| `/[locale]/fabrics` | `(storefront)/[locale]/fabrics/` | Fabric & material catalog listing (`FABRIC_MATERIAL`). Public. |
| `/[locale]/products/[slug]` | `(storefront)/[locale]/products/[slug]/` | Product detail page, variant selector, measurement attachment option, wishlist toggle, and add-to-bag (`ProductPurchaseBox.tsx`). Public view; bag/wishlist actions require customer session. |
| `/[locale]/custom-tailoring` | `(storefront)/[locale]/custom-tailoring/` | Custom tailoring services showcase (`Services` + `ServicePricing` / custom quotation notices). Public. |
| `/[locale]/custom-design-studio` | `(storefront)/[locale]/custom-design-studio/` | Interactive studio to submit bespoke outfit requests, upload sketches/references, exchange messages, and approve/reject quotations (`DesignStudioClient.tsx`). Customer login required for interactive actions. |
| `/[locale]/alterations-repairs` | `(storefront)/[locale]/alterations-repairs/` | Alterations & restoration services information and transparent pricing bands. Public. |
| `/[locale]/appointments` | `(storefront)/[locale]/appointments/` | View open consultation slots (`IN_STORE` / `VIDEO`), book slots, view/cancel bookings (`AppointmentBookingClient.tsx`). Slot list public; booking requires customer login. |
| `/[locale]/lookbook` | `(storefront)/[locale]/lookbook/` | Editorial lookbook showcase (`hero-atelier.webp` and seasonal styles). Public. |
| `/[locale]/about-designer` | `(storefront)/[locale]/about-designer/` | Designer philosophy and boutique heritage (`ContentPages` / localized UI). Public. |
| `/[locale]/reviews` | `(storefront)/[locale]/reviews/` | Verified/moderated customer testimonials and new review submission (`ReviewSubmitClient.tsx`). Public view; posting requires customer login. |
| `/[locale]/contact` | `(storefront)/[locale]/contact/` | New Delhi atelier location, hours, phone/email from `BusinessSettings`. Public. |
| `/[locale]/faqs` | `(storefront)/[locale]/faqs/` | Bilingual FAQs (`FaqItems`). Public. |
| `/[locale]/legal/[pageKey]` | `(storefront)/[locale]/legal/[pageKey]/` | CMS legal & policy pages (`privacy-policy`, `terms-and-conditions`, `cancellation-refund-policy`, `custom-stitching-policy`). Public. |
| `/[locale]/auth/login` | `(storefront)/[locale]/auth/login/` | Mobile (`+91...`) or Email 6-digit OTP login & new-customer registration (`CustomerOtpAuthClient.tsx`). Public. |
| `/[locale]/cart` | `(storefront)/[locale]/cart/` | Pickup bag review, quantity update/removal, coupon validation (`CartCheckoutClient.tsx`). Auth required for checkout. |
| `/[locale]/checkout` | `(storefront)/[locale]/checkout/` | Coupon, optional measurement profile attachment, `ADVANCE` vs `FULL` payment option selector, order creation, and Razorpay modal (`CartCheckoutClient.tsx`). Customer login required. |
| `/[locale]/account` | `(storefront)/[locale]/account/` | Orders timeline & pickup reference/code, quotations, appointments, measurement profiles & revisions, wishlist, notifications, profile/DPDP erasure request (`CustomerAccountClient.tsx`). Customer login required. |
| `/admin/login` | `(admin)/admin/login/` | Staff email + scrypt password + optional/mandatory 6-digit TOTP login (`AdminLoginClient.tsx`). Separate from customer OTP auth. |
| `/admin` | `(admin)/admin/page.tsx` | 12-tab boutique operations console (`AdminPortalClient.tsx`) + mandatory MFA setup banner if unenrolled/required. Staff session required. |

> **SEO Metadata Routes:** [`src/app/sitemap.ts`](../src/app/sitemap.ts) dynamically builds `/en` and `/hi` URLs for core pages, categories, and up to 24 published products (`force-dynamic`); [`src/app/robots.ts`](../src/app/robots.ts) allows `/en` and `/hi` while disallowing `/admin`, `/api`, `/*/account`, `/*/cart`, `/*/checkout`.

---

## 6. Customer Workflows (End-to-End)

### A. Registration & Passwordless OTP Sign-In

1. Customer navigates to `/[locale]/auth/login` and submits `channel` (`MOBILE` or `EMAIL`), `identifier`, and `purpose` (`LOGIN_OTP` or `REGISTER_OTP`) to `POST /api/v1/auth/otp/request`.
2. Backend checks shared SQL rate limits (`12`/300s per IP, `5`/300s per identifier) and enforces a **60-second resend cooldown** per `(Identifier, Purpose)`.
3. A 6-digit random numeric OTP is hashed via HMAC-SHA256 (`OTP_HMAC_SECRET`) and stored in `dbo.AuthChallenges` with a **5-minute expiry** and max attempts (`5` in SQL schema default).
4. **Delivery Reality:** When `OTP_PROVIDER=UNCONFIGURED` / `EMAIL_PROVIDER=UNCONFIGURED`, development mode (`NODE_ENV !== "production"` + `ALLOW_DEV_OTP_CONSOLE=true`) logs `[DEV_OTP_HELPER] ...` to the server terminal. **Live SMS/Email dispatch adapters are not implemented** (see [Section 9](#9-external-integrations-actual-status-vs-configuration)).
5. Customer submits the code to `POST /api/v1/auth/otp/verify`. New registrations require `consentAccepted: true` (recorded in `Users.ConsentAcceptedAtUtc` for India DPDP compliance). On success, a 32-byte random opaque session token is hashed (SHA-256) into `dbo.Sessions` (`CUSTOMER` scope, 14-day TTL) and set in `__boutique_cust_sid`.

### B. Ready-Made & Fabric Checkout (`IN_STORE_PICKUP`)

1. Authenticated customer adds variants (`ProductVariants`) to cart via `POST /api/v1/cart` (stock checked against `InventoryVariants.AvailableQuantity`), optionally previewing coupon discounts via `GET /api/v1/cart?coupon=CODE`.
2. On checkout (`POST /api/v1/checkout/cart`), `checkoutCartAtomic()` runs under SQL `SERIALIZABLE` isolation:
   - Deduplicates safely by `idempotencyKey`.
   - Re-validates active cart items, unit prices, GST (`TaxRatePercent` using `INCLUSIVE` or `EXCLUSIVE` mode from `BusinessSettings`), coupon validity/min-order, and computes the required advance (`25%` ready-made / `10%` fabric defaults from `BusinessSettings`, or `100%` if `paymentOption="FULL"`).
   - Creates `Orders` (`Status = 'AWAITING_ADVANCE'`, `FulfillmentMethod = 'IN_STORE_PICKUP'`) + `OrderItems`.
   - Calls `dbo.sp_ReserveInventoryForOrder` per item to increment `InventoryVariants.ReservedQuantity` and record `MaterialReservations` (`RESERVED`) + `StockMovements`.
   - Clears `CartItems` and increments `Coupons.UsedCount` if applied.
3. Customer clicks **Pay Now** (`POST /api/v1/payments/create-order`), which creates a `Payments` row (`ADVANCE` or `FULL`, `PENDING`) and a Razorpay Order (`amount` in integer paise), returning `razorpayKeyId` to launch Razorpay Checkout JS.
4. Upon payment completion, `POST /api/v1/payments/verify` verifies `HMAC-SHA256(razorpayOrderId|razorpayPaymentId, RAZORPAY_KEY_SECRET)` in constant time (`verifyAndCaptureRazorpayPayment`), updates `Payments.Status = 'CAPTURED'`, increments `Orders.PaidAmount`, and advances `Orders.Status` to `MATERIAL_PREPARATION` (or `DESIGN_REVIEW` for `QUOTATION_CUSTOM`). Asynchronously, `POST /api/webhooks/razorpay` provides idempotent webhook reconciliation (`payment.captured`).
5. When the order reaches `READY_FOR_PICKUP` (marked in Admin Orders), a unique `PickupReference` (`PKP-...`) and 6-digit numeric pickup code are generated (stored SHA-256 hashed in `dbo.PickupRecords`, plaintext sent via `dbo.Notifications`). At the boutique desk, staff verify the reference + 6-digit code, collect any `RemainingBalance` (Cash / Card / UPI), permanently consume reserved stock, and mark the order `COMPLETED` with a digital receipt (`RCPT-<OrderNumber>`).

### C. Custom Design Studio & Quotation Conversion

1. Customer submits a custom request (`POST /api/v1/design-requests`) specifying garment/stitching preferences, budget range, preferred delivery window, and optional saved `MeasurementProfileId`.
2. Customer uploads up to `10 MB` reference photos/sketches/PDFs (`POST /api/v1/design-requests/[id]/attachments`). Magic bytes are verified (`JPEG`, `PNG`, `WEBP`, `PDF`), raster images are re-encoded to `.webp` via `sharp` (stripping EXIF/GPS metadata), saved under `storage/private/<uuid>.<ext>`, and accessed only via `GET /api/files/private/[id]` (ownership or staff `design_requests.read` permission enforced).
3. Designer/Manager creates an itemized quotation (`POST /api/admin/quotations`) with `validDays`, `estimatedDeliveryDays`, `discountAmount`, line items, and explicit `termsSnapshot` (**`15%` default advance policy**).
4. Customer reviews and calls `POST /api/v1/quotations/[id]/decision` (`APPROVE` with `acceptedAdvanceTerms: true`, or `REJECT`). Approving atomically creates a `QUOTATION_CUSTOM` order in `AWAITING_ADVANCE` and marks the design request `CONVERTED_TO_ORDER`.

### D. Appointments, Measurements & Cancellations

- **Appointments:** `GET /api/v1/appointments?scope=slots` returns open slots (`RemainingCapacity > 0`); `POST /api/v1/appointments` calls `dbo.sp_BookAppointmentSlot` atomically (`IN_STORE` or `VIDEO`); `DELETE /api/v1/appointments?appointmentId=...` cancels via `dbo.sp_CancelAppointmentSlot`.
- **Measurements:** Customers create (`POST`), update (`PATCH`), and confirm (`POST /api/v1/account/measurements/[id]`) measurement profiles (`inches` or `cm`), with revision snapshots recorded in `dbo.MeasurementRevisions`. Staff verify measurements (`MEASURE_VERIFIED`) — note `measurements.verify` permission exists in RBAC (`DESIGNER`, `SUPER_ADMIN`).
- **Cancellations & Account Erasure:** Customers can request cancellation via `POST /api/v1/orders/[id]/cancel`; DPDP account deactivation (`DELETE /api/v1/account/profile`) blocks deletion if open non-terminal orders exist (`Status NOT IN ('COMPLETED', 'CANCELLED', 'REFUNDED')`).

---

## 7. Complete Backend API Reference (`47` Endpoints)

All API endpoints return JSON matching `{ ok: true, data, meta? }` or `{ ok: false, error: { code, message, details? } }` (except binary downloads on `/api/files/private/[id]` and raw webhooks).

### 7.1 Public, Health, Files & Webhooks (`3` Routes)

| Method(s) | Route | Auth / Security Guard | Behavior |
|---|---|---|---|
| `GET` | `/api/health` | Public (`src/app/api/health/route.ts`) | Executes `SELECT 1` on `BoutiqueStudioDB`; returns `200` (`{ ok: true, status: "healthy", database: "connected" }`) or `503`. |
| `GET` | `/api/files/private/[id]` | Customer owner **OR** Staff (`design_requests.read` + `isAdminMfaSatisfied()`) | Streams private attachment (`storage/private`) with `CSP: sandbox`, `no-store`, `QUARANTINED` check, and staff download audit log. |
| `POST` | `/api/webhooks/razorpay` | `X-Razorpay-Signature` HMAC-SHA256 | Exempt from CSRF Origin check; rejects bodies `> 262 KB`; deduplicates via `ExternalEventId` or payload SHA-256 fallback; verifies paise match (`422 AMOUNT_MISMATCH`) & guards cancelled/refunded orders under `SERIALIZABLE` tx. |

### 7.2 Customer & Storefront `/api/v1/**` (`22` Routes)

| Method(s) | Route | Auth Guard | Primary Operation |
|---|---|---|---|
| `POST` | `/api/v1/auth/otp/request` | Public + SQL rate limit (`12`/300s IP, `5`/300s ID, `60s` cooldown) | Issues 6-digit HMAC-hashed OTP into `dbo.AuthChallenges`. |
| `POST` | `/api/v1/auth/otp/verify` | Public + SQL rate limit (`20`/300s IP) | Verifies OTP, creates/finds `CUSTOMER` (requires DPDP consent if new), sets `__boutique_cust_sid`. |
| `GET`, `POST` | `/api/v1/auth/me` | `GET`: reads optional session · `POST`: logout | `GET` returns authenticated customer session context; `POST` revokes `CUSTOMER` session & clears cookie. |
| `GET`, `PATCH`, `DELETE` | `/api/v1/account/profile` | `requireCustomer()` | Fetch/update profile, locale, notification prefs; `DELETE` requests DPDP deactivation (blocked if active orders exist). |
| `GET`, `POST` | `/api/v1/account/measurements` | `requireCustomer()` | List non-archived measurement profiles; create new measurement profile + revision log. |
| `GET`, `PATCH`, `POST` | `/api/v1/account/measurements/[id]` | `requireCustomer()` + ownership scope | `GET`: detail; `PATCH`: update values + append revision; `POST`: customer confirms accuracy. |
| `GET`, `POST` | `/api/v1/account/wishlist` | `requireCustomer()` | List saved published products; `POST` toggles product presence in customer's wishlist. |
| `GET`, `PATCH` | `/api/v1/notifications` | `requireCustomer()` | List top `30` `IN_APP` notifications; `PATCH` marks single or all notifications read. |
| `GET` | `/api/v1/products` | Public | Filter/sort/paginate published products (`category`, `type`, `q`, `featured`, `minPrice`, `maxPrice`, `sort`). |
| `GET`, `POST` | `/api/v1/reviews` | `GET`: Public · `POST`: `requireCustomer()` | `GET`: top `20` approved reviews; `POST`: submits review (`PENDING` moderation, flags `VerifiedPurchase`). |
| `GET`, `POST`, `DELETE` | `/api/v1/cart` | `requireCustomer()` | Inspect pickup bag + coupon calculation, upsert variant quantity, or remove variant by `variantId`. |
| `POST` | `/api/v1/checkout/cart` | `requireCustomer()` | Idempotent `SERIALIZABLE` checkout creating `Orders`, `OrderItems`, `MaterialReservations` (`sp_ReserveInventoryForOrder`), and clearing cart. |
| `GET` | `/api/v1/orders` | `requireCustomer()` | List authenticated customer's orders. |
| `GET` | `/api/v1/orders/[id]` | `requireCustomer()` + ownership | Detailed order summary, items, payments, pickup status, and timeline. |
| `POST` | `/api/v1/orders/[id]/cancel` | `requireCustomer()` + ownership | Submits customer cancellation request (`requestCustomerCancellation`) and records audit log. |
| `POST` | `/api/v1/payments/create-order` | `requireCustomer()` + ownership | Creates `Payments` record & Razorpay Order (returns `503 GATEWAY_UNCONFIGURED` if keys missing). |
| `POST` | `/api/v1/payments/verify` | `requireCustomer()` + ownership | Verifies Razorpay HMAC signature, captures payment, updates `PaidAmount` & advances order status. |
| `GET`, `POST` | `/api/v1/design-requests` | `requireCustomer()` | List customer's design requests; create new bespoke design request. |
| `GET`, `POST` | `/api/v1/design-requests/[id]` | `requireCustomer()` + ownership | `GET`: full request detail, attachments, quotations, thread; `POST`: adds customer comment. |
| `POST` | `/api/v1/design-requests/[id]/attachments` | `requireCustomer()` + rate limit (`10`/300s) | Multipart `file` upload (`<=10MB`, magic-byte validated, `sharp` re-encoded) saved to `storage/private`. |
| `POST` | `/api/v1/quotations/[id]/decision` | `requireCustomer()` + ownership | `APPROVE` (requires `acceptedAdvanceTerms: true`, converts to `QUOTATION_CUSTOM` order) or `REJECT`. |
| `GET`, `POST`, `DELETE` | `/api/v1/appointments` | `GET?scope=slots`: Public · Others: `requireCustomer()` | Browse open slots, book atomically (`sp_BookAppointmentSlot`), or cancel (`sp_CancelAppointmentSlot`). |

*(Endpoint total: `3` utility/webhook routes + `22` `/api/v1/**` routes + `22` `/api/admin/**` routes = **`47` API route files total**.)*

### 7.3 Admin & Staff `/api/admin/**` (`22` Routes)

| Method(s) | Route | Permission / Guard | Primary Operation |
|---|---|---|---|
| `POST` | `/api/admin/auth/login` | Public + SQL rate limit (`10`/300s IP, `8`/300s email) | Verifies email + scrypt password (5-fail 15-min lockout) + TOTP if enrolled (5 wrong TOTP attempts also lock account); sets `__boutique_admin_sid`. |
| `POST` | `/api/admin/auth/logout` | Any caller | Revokes `ADMIN` session token in `dbo.Sessions` and deletes cookie. |
| `GET`, `POST`, `PUT`, `DELETE` | `/api/admin/auth/mfa` | `GET`/`POST`/`PUT`: `requireAdminAllowUnenrolled()` · `DELETE`: `roles.manage` | Inspect MFA status, generate TOTP secret + `otpauth://` URI, confirm TOTP activation, or reset a target staff user's MFA & revoke sessions (blocks self-reset & last-Super-Admin MFA removal). |
| `POST` | `/api/admin/auth/password` | Authenticated Staff (`requireAdminAllowUnenrolled`) | Self-service password rotation after verifying current password, revoking other active sessions. |
| `GET` | `/api/admin/dashboard` | `dashboard.view` | Returns revenue/order/pipeline KPIs (`vw_AdminDashboardSummary`), low-stock counts, and honest `getIntegrationsHealth()`. |
| `GET` | `/api/admin/orders` | `orders.read` | Lists/searches paginated orders (`TAILOR`-only users filtered to `ProductionAssignments` & phone masked). |
| `POST` | `/api/admin/orders/[id]/status` | `orders.update_status` | Updates order status among `14` permitted statuses; when `READY_FOR_PICKUP`, generates `PickupReference` + 6-digit pickup code. |
| `GET`, `POST`, `PATCH` | `/api/admin/production` | `GET`: `orders.read` · `POST`/`PATCH`: `orders.assign_production` (or own `TAILOR` updates) | Lists/creates/updates `dbo.ProductionAssignments` (`CUTTING`, `TAILORING`, `EMBROIDERY`, `FINISHING`, `QUALITY_CHECK`) with Tailor scoping. |
| `POST` | `/api/admin/pickup/verify` | `pickup.verify` (+ `payments.record_offline` if balance due) | Validates `PickupReference` + 6-digit code, optionally records offline Cash/Card/UPI balance payment, consumes `MaterialReservations`, marks order `COMPLETED` + digital receipt. |
| `GET`, `POST` | `/api/admin/design-requests` | `GET`: `design_requests.read` · `POST`: `design_requests.respond` | Lists custom design requests, fetches detail (`?id=...`), posts client replies / internal notes (`DesignComments`), or updates status (`DesignRequestHistory`). |
| `POST` | `/api/admin/quotations` | `quotations.write` | Creates itemized quotation (`QuotationItems`) and sets `DesignRequest` status to `QUOTED`. |
| `GET`, `POST` | `/api/admin/inventory` | `GET`: `inventory.read` · `POST`: `inventory.write` | Lists `InventoryVariants` (filtered by `READY_MADE`/`FABRIC`/`MATERIAL`); records manual stock adjustments in `StockMovements`. |
| `GET`, `POST`, `PATCH`, `PUT` | `/api/admin/products` | `GET`: `products.read` · `POST`/`PATCH`/`PUT`: `products.write` | Lists products (`?includeMeta=1` categories/stock/images); creates product + default `-STD` variant; updates product or adds variant (`PATCH`); uploads & processes catalog `.webp` image sets via `sharp` (`PUT`). |
| `GET`, `POST` | `/api/admin/catalog-meta` | `GET`: `products.read` · `POST`: `products.write` / `cms.manage` / `coupons.manage` | `GET` returns `services`, `coupons`, `reviews`, `contentPages`; `POST` updates `service_price` (blocks numeric price on `CUSTOM_QUOTATION`), moderates `review`, or creates `coupon`. |
| `GET`, `PUT` | `/api/admin/cms` | `cms.manage` | Reads and upserts bilingual `dbo.ContentPages` (`TitleEn`/`TitleHi`, JSON body validation, SEO metadata) and revalidates `content-pages`. |
| `GET` | `/api/admin/customers` | `customers.read` | Searches top `60` customer profiles with verified status, order count, and measurement count. |
| `GET`, `PATCH`, `POST` | `/api/admin/appointments` | `GET`: `appointments.read` · `PATCH`/`POST`: `appointments.manage` | Lists appointments, updates status/meeting URL/notes, or creates `AvailabilitySlots`. |
| `GET`, `POST` | `/api/admin/refunds` | `GET`: `payments.read` · `POST`: `refunds.approve` | Lists `Refunds`; approves (invokes `createRazorpayRefund` if gateway payment captured) or rejects `PENDING_APPROVAL` refund requests (fully parameterized SQL). |
| `GET`, `PUT` | `/api/admin/reports` (`GET`) & `/api/admin/settings` (`GET`, `PUT`) | `reports.read` / `settings.manage` | `/reports`: Channel revenue, pending balance & GST breakdown. `/settings`: Reads/updates singleton `BusinessSettings` (`Id = 1`). |
| `GET`, `POST`, `PATCH` | `/api/admin/staff` | `GET`/`PATCH`: `staff.manage` · `POST`: `staff.manage` **AND** `roles.manage` | Lists staff + roles, provisions new staff (`SUPER_ADMIN`, `MANAGER`, `DESIGNER`, `TAILOR`, `ACCOUNTANT`), or runs `DEACTIVATE`, `ACTIVATE`, `REVOKE_SESSIONS`, `UPDATE_ROLE`, `RESET_PASSWORD` with Super Admin hierarchy & last-Super-Admin guards. |
| `GET` | `/api/admin/audit-logs` | `audit_logs.read` | Returns latest `100` immutable entries from `dbo.AuditLogs`. |

---

## 8. Database Architecture Summary (`BoutiqueStudioDB`)

> **Full Column-by-Column Reference & Visual ERDs:** See [`docs/database/02-database-erd-and-schema.md`](./database/02-database-erd-and-schema.md) and [`docs/database/07-ssms-and-database-guide.md`](./database/07-ssms-and-database-guide.md).

- **Engine & Isolation:** Microsoft SQL Server (`BoutiqueStudioDB`), configured by `database/setup/00_create_database.sql` with `RECOVERY FULL`, `READ_COMMITTED_SNAPSHOT ON`, `ALLOW_SNAPSHOT_ISOLATION ON`, and `QUERY_STORE = ON`.
- **Database Objects Verified Live:** **`63` user tables**, **`3` views**, and **`5` stored procedures** across **`4` applied, checksum-verified migrations** (`001_initial_schema.sql`, `002_views_and_procedures.sql`, `003_shared_rate_limits_and_indexes.sql`, `004_unicode_bilingual_columns.sql`).
- **Views (`3`):** `dbo.vw_AdminDashboardSummary`, `dbo.vw_LowStockInventory`, `dbo.vw_OrderFinancialSummary`.
- **Stored Procedures (`5`):**
  1. `dbo.sp_ReserveInventoryForOrder`
  2. `dbo.sp_ReleaseInventoryForOrder`
  3. `dbo.sp_BookAppointmentSlot`
  4. `dbo.sp_CancelAppointmentSlot`
  5. `dbo.usp_ConsumeRateLimit` (shared cross-instance rate limiter added in migration `003`).
- **Core Domain Table Groups (`63` tables):**
  - *Identity, Auth & RBAC:* `Users`, `CustomerProfiles`, `StaffProfiles`, `Roles` (`5`), `Permissions` (`31`), `RolePermissions`, `UserRoles`, `Sessions`, `AuthChallenges`, `SharedRateLimits`, `AuditLogs`, `SecurityEvents`.
  - *Catalog, Services & Content:* `Categories`, `Products`, `ProductVariants`, `ProductImages`, `Services`, `ServicePricing`, `BusinessSettings`, `ContentPages`, `FaqItems`, `Lookbooks`, `LookbookItems`, `Reviews`.
  - *Inventory & Supply:* `InventoryItems`, `InventoryVariants`, `StockMovements`, `MaterialReservations`.
  - *Bespoke Studio & Measurements:* `MeasurementProfiles`, `MeasurementRevisions`, `MeasurementFields`, `DesignRequests`, `DesignAttachments`, `DesignComments`, `DesignRequestHistory`, `Quotations`, `QuotationItems`, `QuotationApprovals`.
  - *Commerce, Payments & Pickup:* `Wishlists`, `WishlistItems`, `Carts`, `CartItems`, `Coupons`, `Orders`, `OrderItems`, `OrderStatusHistory`, `ProductionAssignments`, `PickupRecords`, `Payments`, `PaymentTransactions`, `PaymentWebhookEvents`, `Refunds`.
  - *Scheduling & Messaging:* `AvailabilitySlots`, `Appointments`, `Notifications`, `NotificationPreferences`, `OutboxEvents`. *(Note: `OutboxEvents` & `SecurityEvents` schemas exist in SQL but do not currently have active background workers polling them.)*

---

## 9. External Integrations: Actual Status vs. Configuration

| Integration | Status in Codebase | Actual Behavior Right Now | Missing / Future Work Needed |
|---|---|---|---|
| **SQL Server (`mssql`)** | **Fully Implemented** | Parameterized pooling (`pool.ts`), `SERIALIZABLE` tx helper (`tx.ts`), `4` migrations applied cleanly. | Maintain least-privilege `boutique_app` credentials and backups. |
| **Razorpay Gateway** | **Implemented, Unconfigured locally** | Complete order creation (`razorpay.ts`), timing-safe HMAC signature & amount/currency verification, webhook reconciliation (`MAX_WEBHOOK_BYTES`), and refund call. `.env.local` has empty keys -> cleanly returns `503 GATEWAY_UNCONFIGURED`. | Configure live/test `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`. |
| **OTP / SMS (`MSG91`, `TWILIO`)** | **Stub / Dev-Console Only** | `notifications.ts` logs `[info] otp_sms_provider_dispatch` and returns `{ delivered: false, reason: "EXTERNAL_SMS_PROVIDER_NOT_IMPLEMENTED" }` when configured without an external HTTP adapter. Locally (`ALLOW_DEV_OTP_CONSOLE=true`, blocked in `NODE_ENV=production`), logs OTP to terminal (`DEV_CONSOLE`). | Implement actual REST HTTP dispatch for MSG91 or Twilio inside `dispatchOtpMessage()`. |
| **Transactional Email (`SMTP`, `RESEND`)** | **Stub / Unconfigured** | `notifications.ts` & `queueNotification()` only log or insert `dbo.Notifications` (`QUEUED`/`UNCONFIGURED`); returns `delivered: false` without claiming live delivery until SMTP/Resend SDK exists. | Implement SMTP or Resend delivery client + background outbox/queue processor. |
| **WhatsApp (`META_CLOUD`)** | **Stub / Unconfigured** | `queueNotification()` inserts `WHATSAPP` row as `QUEUED`/`UNCONFIGURED`; **no Meta Graph API dispatch exists.** | Implement Meta WhatsApp Cloud API webhook & template message sender. |
| **Media Storage (`LOCAL_DISK` / `S3` / `CLOUDINARY`)** | **Local Disk Only (Enforced Guard)** | `storage.ts` writes only to `storage/private/` and `public/images/uploads/` with `sharp` WebP conversion; `assertLocalStorageDriverActive()` throws `UNSUPPORTED_STORAGE_PROVIDER` and `status.ts` reports unready if switched to `S3`/`CLOUDINARY` before adapters are implemented. | Do **not** set `MEDIA_PROVIDER=S3` or `CLOUDINARY` in production until real S3/Cloudinary adapters are built; mount persistent disk for local storage. |
| **Video Consultations (`MANUAL_LINK` / `DAILY`)** | **Manual Link Only** | Admin updates `Appointments.MeetingJoinUrl` manually via `/api/admin/appointments` (`MANUAL_LINK`). `status.ts` reports unimplemented `DAILY` accurately as `NOT_IMPLEMENTED` (`ready: false`). | Keep `VIDEO_PROVIDER=MANUAL_LINK` until a Daily.co API adapter is written. |

---

## 10. Known Remaining External Dependencies & Discrepancies

1. **Discrepancy in Legacy Guide `docs/user-guides/10-admin-user-guide.md`:** That earlier doc names `STORE_MANAGER` and `PICKUP_DESK / CASHIER` roles. Those roles **do not exist** in `dbo.Roles`; the 5 actual seeded roles are `SUPER_ADMIN`, `MANAGER`, `DESIGNER`, `TAILOR`, and `ACCOUNTANT`.
2. **External Provider Adapters Required Before Live Cutover:** `OTP_PROVIDER` (`MSG91`/`TWILIO`), `EMAIL_PROVIDER` (`SMTP`/`RESEND`), `WHATSAPP_PROVIDER` (`META_CLOUD`), `MEDIA_PROVIDER` (`S3`/`CLOUDINARY`), and `VIDEO_PROVIDER` (`DAILY`) require vendor HTTP/SDK implementations before enabling outside `DEV_CONSOLE` / `LOCAL_DISK` / `MANUAL_LINK`. Health checks (`status.ts`) and dispatch guards (`notifications.ts`, `storage.ts`) accurately fail closed rather than faking readiness.
3. **Read-Only Customer CRM Endpoint:** `GET /api/admin/customers` remains read-only by design (no admin mutation handler for customer profile edits is exposed).

---

## 11. Related Existing Documentation

- [`docs/architecture/01-architecture-and-analysis.md`](./architecture/01-architecture-and-analysis.md) — Early domain design & architecture analysis *(contains planned ideals now clarified in Section 9 above)*.
- [`docs/database/02-database-erd-and-schema.md`](./database/02-database-erd-and-schema.md) — Full Mermaid ER diagrams and column definitions for `BoutiqueStudioDB`.
- [`docs/api/08-api-documentation.md`](./api/08-api-documentation.md) — Compact API summary & response contract overview.
- [`docs/ADMIN-PANEL-AND-SUPER-ADMIN-GUIDE.md`](./ADMIN-PANEL-AND-SUPER-ADMIN-GUIDE.md) — Complete admin operations, RBAC matrix, and Super Admin creation guide.
- [`docs/ENVIRONMENT-AND-CREDENTIALS-REFERENCE.md`](./ENVIRONMENT-AND-CREDENTIALS-REFERENCE.md) — Complete inventory of all environment variables and credential management.
- [`docs/DEVELOPMENT-AND-OPERATIONS-GUIDE.md`](./DEVELOPMENT-AND-OPERATIONS-GUIDE.md) — Local Windows setup, PowerShell pipelines, database maintenance, and hosting-independent deployment.
- [`docs/SECURITY-AND-BACKUP-GUIDE.md`](./SECURITY-AND-BACKUP-GUIDE.md) — Security controls, gap analysis, SQL backups, incident recovery, and pre-launch checklist.
