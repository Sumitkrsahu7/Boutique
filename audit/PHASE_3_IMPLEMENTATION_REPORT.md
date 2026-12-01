# Phase 3 Implementation Report — Boutique Studio Platform

**Date:** `2026-12-01`  
**Branch:** `feature/phase-3-ui-auth-demo` (branched from `main` / `origin/main` `a3106f6`)  
**Baseline Commit:** `db32d1f`  
**Scope:** Storefront UI/UX & feature enhancements, Admin Portal operational & RBAC UI fixes, WCAG 2.2 AA accessibility remediation, single-OTP Customer onboarding + Admin lockout ordering, Google OIDC + Facebook OAuth + migration `007`, and reversible Demo Data CLI (`demo-seed.ts`).

---

## 1. Non-Negotiable Safety Controls Preserved

- **Locked/Untouched Components:**
  - `src/database/repositories/commerce.repository.ts`: Untouched (pre-existing CRLF/LF working-tree stat only, 0 content diff vs HEAD).
  - Migrations `001` through `006`: Unmodified; no migration scripts or rollback scripts executed against any DB.
  - `008_demo_data_isolation.sql`: Not created (recommendation documented in `PHASE_3_DEMO_DATA_SAFETY_REVIEW.md`).
  - `BoutiqueStudioDB` & `db83994`: Untouched; SQL integration runs executed strictly against isolated local `BoutiqueStudioDB_Test`.
  - Git history: No push, no merge into `main`, no rebase, no reset.

---

## 2. Storefront Enhancements Implemented (Stage B)

| Item | Files Modified / Created | Summary of Changes |
|---|---|---|
| **Product Review SQL Fix** | `src/app/api/v1/reviews/route.ts` | Replaced nonexistent `oi.ProductId` column in verified-purchase subquery with join through `dbo.ProductVariants pv ON pv.ProductVariantId = oi.ProductVariantId WHERE pv.ProductId = @ProdId`. |
| **Product Reviews Display** | `src/database/repositories/storefront.repository.ts`, `src/app/api/v1/products/route.ts`, `src/app/(storefront)/[locale]/products/[slug]/page.tsx` | Added `productId`-scoped review retrieval (`getCachedApprovedProductReviews`) and rendered approved client testimonials on PDP. |
| **PDP Add-to-Bag, Zoom, Size Guide & Quantity** | `src/frontend/features/catalog/ProductPurchaseBox.tsx`, `src/frontend/features/catalog/ProductGalleryClient.tsx` | Added `try/catch` + `Retry` CTA + `aria-busy` on Add-to-Bag, wishlist busy/saved state feedback, collapsible Size & Studio Fitting Guide disclosure, bounded direct numeric quantity input, and keyboard-navigable (Left/Right/Escape) gallery Lightbox zoom modal. |
| **Catalog Filtering** | `src/frontend/components/CatalogBrowser.tsx`, `src/database/repositories/storefront.repository.ts`, `src/app/api/v1/products/route.ts` | Added `minPrice`, `maxPrice`, `inStockOnly`, `customizableOnly` filters and a Reset / Clear Filters control. |
| **Cart Stepper, Checkout Measurements & Retry Payment** | `src/app/api/v1/cart/route.ts`, `src/frontend/features/commerce/CartCheckoutClient.tsx` | Enriched cart summary with `MinOrderQuantity`/`StepQuantity`; added `+/-` quantity steppers on cart items, optional `MeasurementProfileId` selector during checkout, `<fieldset>`/`<legend>`, and inline `Retry Online Payment` button. |
| **Header Badge & Mobile Drawer** | `src/frontend/components/StorefrontHeaderClient.tsx` | Synced live bag counter via `boutique:bag-count` custom event + session storage, added `aria-current="page"`, backdrop click dismissal, focus return on close, and `Tab`/`Shift+Tab` drawer focus trapping. |
| **Design Studio Persistence & Past-Date Guard** | `src/frontend/features/studio/DesignStudioClient.tsx` | Added IST `min` date constraint on event date and `sessionStorage` draft persistence across authentication redirects. |
| **Customer Account Workspace** | `src/frontend/features/account/CustomerAccountClient.tsx`, `src/frontend/lib/labels.ts` | Added localized Hindi/English formatters (`formatOrderStatus`, `formatStudioStatus`, `formatQuoteStatus`, etc.), `tabErrors` with per-tab Retry CTA, pulse loading skeletons, typed status/error banners, `role="tabpanel"` + Arrow-key tab navigation, Order itemized breakdown (Subtotal/Discount/Tax/Payments), Measurement Profile inline revision editor (`PATCH /api/v1/account/measurements/[id]`), and post-submission Private Reference Attachment upload (`POST /api/v1/design-requests/[id]/attachments`). |
| **Appointments & 404 Localization** | `src/frontend/features/appointments/AppointmentBookingClient.tsx`, `src/app/(storefront)/[locale]/not-found.tsx`, `src/app/(storefront)/[locale]/contact/page.tsx` | Added `try/catch` slot error Retry CTA, `?serviceId=` deep-link prefill, `aria-pressed` states, localized 404 page inside `StorefrontShell`, and semantic `tel:` / `mailto:` links. |

---

## 3. Admin Portal Remediation Implemented (Stage C)

| Item | Files Modified | Summary of Changes |
|---|---|---|
| **Overview KPI Role Null Crash (`DESIGNER`/`TAILOR`)** | `src/admin/modules/AdminPortalClient.tsx` | Updated `DashboardResponse` interface to match exact `dbo.vw_AdminDashboardSummary` columns (`OrdersInProductionCount`, `PendingQuotationsCount`, `LowStockProductsCount`, `LowStockMaterialsCount`) and guarded `FilteredRevenue !== null` cleanly for roles without financial read permission. |
| **Reconciliation & Refund Recovery UI** | `src/admin/modules/AdminPortalClient.tsx`, `src/app/api/admin/reconciliations/route.ts` | Exposed `razorpayConfigured` capability boolean; built Finance tab UI displaying sandbox/unconfigured gateway warning, **Initiate Refund Request** (`PUT /api/admin/refunds`), **Sync Gateway** / **Retry Refund** (`PATCH /api/admin/refunds`), and **Payment & Refund Reconciliation Queue** resolution (`PATCH /api/admin/reconciliations`). |
| **Product Variant Creation UI** | `src/admin/modules/CatalogCmsSection.tsx` | Exposed `ADD_VARIANT` UI (`PATCH /api/admin/products`) inside the product editor for SKU, size, color, unit, selling price, and initial stock. |
| **Destructive Confirmations & MFA Rotation** | `src/frontend/components/ui/ConfirmDialog.tsx`, `AdminPortalClient.tsx`, `OrdersProductionSection.tsx`, `CatalogCmsSection.tsx`, `StaffSecuritySection.tsx` | Built focus-trapped accessible `<ConfirmDialog>` and gated Refund Approve/Reject, Order Cancel/Refund, Product Archive, Staff Deactivate, Reset MFA, and Session Revocation; added `currentPassword` + `currentTotpCode` inputs required by `POST /api/admin/auth/mfa` when rotating an active TOTP secret; removed duplicate mobile `<nav>` and surfaced non-OK fetch errors across `loadTab` and `openDrBuilder`. |

---

## 4. Accessibility, Auth, OAuth & Demo Tooling Summary

- **Accessibility (Stage D):** Introduced `--color-gold-accessible: #7a5c28` and `--color-ink-muted: #575050` in `src/app/globals.css`, replacing low-contrast `/50`–`/65` opacity text and `#B89A62` light-surface labels; enforced `min-h-11` targets, semantic headings, `<label>` / `aria-label` associations, `aria-pressed`, `role="tablist"`/`"tabpanel"`, and focus-trapped dialogs.
- **OTP & Lockout Security (Stage E):** Added HMAC-signed `src/backend/auth/onboarding.ts` (`10`-min single-use post-OTP onboarding token) + `COMPLETE_ONBOARDING` in `/api/v1/auth/otp/verify` to eliminate double-OTP prompts on `CONSENT_REQUIRED`, enforced `STAFF` email collision protection, kept unverified `extraEmail` off `Users.Email` (stored safely in `CustomerProfiles.Notes`), fixed `authenticateStaffLogin` lockout order before password validation/attempt increment, and rotated session cookies on MFA activation (`/api/admin/auth/mfa`).
- **Google OIDC & Facebook OAuth (Stage F):** Implemented PKCE/JWKS verification and Facebook authorization-code + `appsecret_proof` flows (`src/backend/auth/oauth.ts`, `oauth.repository.ts`, `/api/v1/auth/oauth/*`, `/api/v1/account/external-logins`), migration `007_oauth_external_logins.sql` + rollback `007_rollback_oauth_external_logins.sql` (unexecuted), and honest disabled buttons on `/[locale]/auth/login` & `/[locale]/account` when unconfigured.
- **Reversible Demo CLI (Stage G):** Created `src/database/scripts/demo-seed.ts` + `db:seed:demo`, `db:seed:demo:verify`, `db:seed:demo:cleanup` scripts with strict safety gates, `DEMO_PHASE3_` markers, JSON manifest tracking, and strict reverse-FK deletion.
