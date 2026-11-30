# Remediation Report — Boutique Studio Platform

**Date:** 2026-11-30  
**Scope:** Security, Database Integrity, Functional Defects, Performance, Accessibility, SEO, Mobile-First Optimization & Git Readiness  
**Baseline Verdict:** `NOT READY FOR PRODUCTION`  
**Post-Remediation Status:** Code-level Critical (`4/4`) and High (`16/16`) security/integrity/functional defects fixed in application code and SQL migration `005_security_integrity_remediation.sql`. External production infrastructure dependencies (`AUD-040`: live SMS/Email/WhatsApp provider wiring, cloud object storage adapter, DBA execution of SQL migration `005` + updated `01_create_app_login.sql`, and process supervisor/backups) remain operational deployment prerequisites before go-live.

---

## 1. Critical Findings Remediated (`AUD-001` – `AUD-004`)

| Finding | Summary | Remediation Applied | Status |
|---|---|---|---|
| `AUD-001` | Runtime DB login `boutique_app` had global `db_datawriter` allowing `UPDATE`/`DELETE` on `AuditLogs` & history tables | Updated `database/setup/01_create_app_login.sql` and `database/migrations/005_security_integrity_remediation.sql` to remove `db_datawriter`/`VIEW DEFINITION`, apply least-privilege per-table `GRANT`s, `DENY UPDATE, DELETE` on immutable logs (`AuditLogs`, `OrderStatusHistory`, `StockMovements`, `InventoryAdjustments`, `DesignRequestHistory`, `MeasurementHistory`, `QuotationApprovals`, `CouponUsage`, `SchemaMigrations`, `Roles`, `Permissions`, `RolePermissions`), and `DENY DELETE` on financial/order/user tables. Updated integration test teardown helpers in `tests/integration/` to ignore expected `DENY` errors during test cleanup. | **Fixed** *(requires DBA execution of `01_create_app_login.sql` / migration `005` on SQL Server)* |
| `AUD-002` | Expired `MaterialReservations.ExpiresAtUtc` never released abandoned stock | Added `IX_MaterialReservations_Expiry`, stored procedure `dbo.sp_ExpireStaleReservations`, hardened `dbo.sp_ReserveInventoryForOrder` in `005_security_integrity_remediation.sql`, and wired idempotent `expireStaleReservationsBestEffort()` in `src/database/repositories/commerce.repository.ts` prior to checkout/reservation operations. | **Fixed** |
| `AUD-003` | Broken order state machine & unscoped `TAILOR` status/pickup access | Added strict `ALLOWED_ORDER_TRANSITIONS` + `canTransitionOrderStatus` + advance-payment verification (`enforceAdvancePaid: true`) + `TAILOR` `ProductionAssignments` & status scoping in `src/database/repositories/admin.repository.ts` and `src/app/api/admin/orders/[id]/status/route.ts`; hardened `verifyAndConfirmPickup` in `commerce.repository.ts` to require `READY_FOR_PICKUP` + rate-limited `POST /api/admin/pickup/verify`. | **Fixed** |
| `AUD-004` | Concurrent payment overpayment & terminal-order payment capture | Enforced non-payable order status guards and atomic `PaidAmount + Amt <= TotalAmount` checks across `createPaymentOrderForCustomer`, `verifyAndCaptureRazorpayPayment`, and `POST /api/webhooks/razorpay`; added SQL constraints `CK_Ord_PaidMax` and `CK_Pay_PaidMax` in migration `005`. | **Fixed** |

---

## 2. High-Priority Findings Remediated (`AUD-005` – `AUD-020`)

- **`AUD-005` (`Fixed`):** Scoped customer login/registration lookup strictly to verified identifiers (`MobileVerified = 1` / `EmailVerified = 1`), prevented attaching unverified emails during `MOBILE` registration in `src/database/repositories/auth.repository.ts`, and sanitized error responses in `src/app/api/v1/auth/otp/verify/route.ts`.
- **`AUD-006` (`Fixed`):** Fixed IP resolution trust bypass in `src/backend/auth/guards.ts`, added `cf-connecting-ip` / `TRUSTED_PROXY_IPS` validation, added production proxy warnings, and validated `Host` / `X-Forwarded-Host` against `APP_URL` in `src/proxy.ts`.
- **`AUD-007` (`Fixed`):** Added rate limits across `POST`/`PUT`/`DELETE` in `src/app/api/admin/auth/mfa/route.ts`, gated secret rotation on current password (+ active TOTP verification when MFA is enabled), staged secrets in `StaffProfiles.PendingMfaSecretEncrypted`, revoked other active admin sessions on enrollment/rotation, and added failed verification audit logging.
- **`AUD-008` (`Fixed`):** Filtered sub-queries and PII fields by granular permissions (`customers.read`, `payments.read`, `appointments.read`, `reports.read`, `coupons.manage`, `cms.manage`) in `src/database/repositories/admin.repository.ts` (`getAdminDashboardMetrics`) and `src/app/api/admin/catalog-meta/route.ts`.
- **`AUD-009` (`Fixed`):** Verified `measurementProfileId` ownership (`CustomerProfileId = @CustId AND IsArchived = 0`) inside `createDesignRequest` (`studio.repository.ts`) and `checkoutCartAtomic` (`commerce.repository.ts`).
- **`AUD-010` (`Fixed`):** Fixed `oi.TitleSnapshotEn` -> `oi.TitleEn` in `src/app/api/admin/production/route.ts`.
- **`AUD-011` (`Fixed`):** Rebuilt `src/app/api/admin/refunds/route.ts` with `PUT` refund-request creation (`refunds.request`), cap validation against net paid balance, 3-step `PROCESSING` state outside DB transactions prior to `createRazorpayRefund`, partial vs. full refund handling, `OrderStatusHistory` logging, and inventory release when a full cancellation refund completes.
- **`AUD-012` (`Fixed`):** Added per-order `UX_Payments_OrderIdempotency` in migration `005`, stopped creating orphan `CREATED` `Payments` rows inside `checkoutCartAtomic`, and validated purpose/amount on idempotent payment-order reuse (`commerce.repository.ts`).
- **`AUD-013` (`Fixed`):** Added `payment.failed` and `refund.*` handlers, `OrderStatusHistory` inserts, `CANCELLATION_REQUESTED`/`REFUND_PENDING` capture rejection, unknown-order `FAILED` status recording, and customer PII redaction prior to saving `PaymentWebhookEvents.PayloadJson` in `src/app/api/webhooks/razorpay/route.ts`.
- **`AUD-014` (`Fixed`):** Standardized proportional post-discount tax allocation across both cart checkout (`commerce.repository.ts`) and custom design quotations (`studio.repository.ts`), preserving all unit and E2E GST invariants.
- **`AUD-015` (`Fixed`):** Updated `PATCH /api/admin/appointments` to route cancellations through `dbo.sp_CancelAppointmentSlot` and validate slot capacity atomically on reactivation.
- **`AUD-016` (`Fixed`):** Shared `isSafeHttpUrl` (`src/shared/utils/urls.ts`) enforcing `http:`/`https:` schemes on both `PATCH /api/admin/appointments` and `CustomerAccountClient.tsx` links (`rel="noopener noreferrer"`), blocking `javascript:` / `data:` URIs.
- **`AUD-017` (`Fixed`):** Tightened `detectVerifiedMimeType` & `validatePdfSafety` in `src/backend/integrations/storage.ts` (`%PDF-1.`/`%PDF-2.` + `%%EOF` + rejection of `/JavaScript`, `/JS`, `/OpenAction`, `/AA`, `/Launch`, `/EmbeddedFile`, `/RichMedia`), rejected non-`CLEAN` scans, and forced `Content-Disposition: attachment` for PDFs in `src/app/api/files/private/[id]/route.ts`.
- **`AUD-018` (`Fixed`):** Bounded `sharp()` (`limitInputPixels: 40_000_000`, `animated: false`, `failOn: "error"`, `<= 8000px` dimension limit), decoded once + `.clone()` in `savePublicProductImageVariants`, added `Content-Length` pre-checks before `req.formData()`, and cleaned up orphaned files if DB inserts fail in `attachments/route.ts` and `admin/products/route.ts`.
- **`AUD-019` (`Fixed`):** Enforced fail-closed `REQUIRE_PRIVILEGED_MFA` (defaulting `"true"` in prod), `DB_ENCRYPT === "true"`, and `>= 32`-char secret enforcement in `src/backend/config/env.ts` and TLS checks in `src/database/scripts/migrate.ts`.
- **`AUD-020` (`Fixed`):** Scoped `src/database/scripts/seed-admin.ts` strictly to `UserType = 'STAFF'` and verified `StaffProfiles` provisioning.

---

## 3. Medium & Low Remediations (`AUD-021` – `AUD-051`)

- **Authentication, Cookies, Proxy & Audit (`AUD-021`–`AUD-027`, `AUD-042`):** Added dummy-`scrypt` async verification, atomic failed-login lockout, TOTP anti-replay (`LastUsedTotpStep`), `__Host-` production cookies, concurrent session cap (`5`), `rotateCurrentSessionToken` on password change, transactional `SERIALIZABLE` OTP cooldown, additional rate limits (`pickup/verify`, `mfa`, `staff`, `admin-upload`, `review`, `appointments`), `RESET_PASSWORD` self-block & `ACCOUNTANT` protection, `proxy.ts` `Referer`/`sec-fetch-site`/`object-src 'none'`/`no-store` hardening + `PUBLIC_MEDIA_CDN_URL` CSP `img-src`, and audit logs across logout/slots/coupons/reviews/profile/MFA failures.
- **Database, Money, Concurrency & Rollbacks (`AUD-028`–`AUD-035`, `AUD-043`, `AUD-044`, `AUD-045`):** Moved external Razorpay API calls outside `SERIALIZABLE` DB transactions, superseded prior `SENT` quotations + design-request transition guards, enforced per-customer coupon checks & `PERCENT <= 100` constraints, implemented ordered `CartItems` locking + `withTransaction` deadlock retry (`1205`) + `SERIALIZABLE` `profile DELETE`, filtered past-time IST appointment slots, validated calendar dates (`isValidIsoDate`), integers, and phones (`PickupVerifySchema`), applied half-up rounding in `parseInrToPaise`, added SQL `CHECK`/`UNIQUE` constraints in migration `005`, escaped `LIKE` wildcards (`src/shared/utils/sql-like.ts`), scoped `VerifiedPurchase` to matching `OrderItems`, and fixed rollback scripts `003`/`004`.
- **Frontend, Performance, Accessibility & SEO (`AUD-036`–`AUD-039`, `AUD-046`–`AUD-051`):** Added `error.tsx`, `not-found.tsx`, `[locale]/loading.tsx`, `[locale]/error.tsx`; fixed `/account` lazy tab loading, deactivation confirmation dialog, interactive product gallery, sticky mobile CTA, horizontal mobile category/tab scrolling, windowed pagination, accessible table captions/scopes/labels, `metadataBase`, per-route canonicals (removed inherited canonical from `[locale]/layout.tsx`), paginated `sitemap.ts` with `alternates.languages`, `/[locale]/auth` in `robots.ts`, `openGraph.images`, `BreadcrumbList` JSON-LD, `dynamic()` code-splitting in Admin Portal, and `images.remotePatterns`.
- **Operational External Dependencies (`AUD-040`, `AUD-050`, `AUD-051`):** Live SMS/Email/WhatsApp OTP adapters and S3/Cloudinary cloud storage remain configuration/vendor integrations (`NOT_IMPLEMENTED` until merchant keys & adapters are provisioned).

---

## 4. Verification Summary (Latest Run)

| Check | Outcome | Scope / Notes |
|---|---|---|
| `npm run typecheck` (`tsc --noEmit`) | **PASS** | `0` TypeScript errors across `src/` and `tests/` |
| `npm run lint` (`eslint .`) | **PASS** | `0` errors, `0` warnings |
| `npm run format:check` (`prettier`) | **PASS** | All `src/**/*.{ts,tsx,css}` and `tests/**/*.ts` pass |
| `npm run test:unit` (`vitest`) | **PASS** | `25/25` tests passed (`money.test.ts` 7, `validation-schemas.test.ts` 6, `security-workflows.test.ts` 12) |
| `npm run test:security` (`vitest`) | **PASS** | `19/19` tests passed (`security-controls.test.ts`) |
| `npm run build` (`next build --webpack`) | **PASS** | Full production webpack + TypeScript + 74 static page workers compiled cleanly (`BypassSandbox` used only for `next/font/google` network fetch) |
| `npm run test:integration` | **NOT EXECUTED** | Requires live SQL Server instance with schema/migrations applied (`005_security_integrity_remediation.sql` + `01_create_app_login.sql`) |
