# PHASE 3B — COMPLETE UI/UX, ACCESSIBILITY, RESPONSIVE & ADMIN AUDIT (+ STAGE 2 PRIORITIZED PLAN)

**Branch:** `feature/phase-3-ui-auth-demo` (based directly on `origin/main` `a3106f6`)
**Inspection Basis:** Complete static code inspection of `src/app/globals.css`, `src/app/layout.tsx`, `src/app/(storefront)/[locale]/**`, `src/frontend/**`, `src/app/(admin)/**`, `src/admin/**`, `messages/{en,hi}.json`, `src/proxy.ts`, and `src/app/api/**`. Live headless-browser multi-viewport testing (`Playwright` / `axe-core`) is pending Stage 6 execution (Section 9), cleanly distinguished from code-level verification below.

---

## 1. Visual Design Consistency & Proposed Design System

### Current Visual Strengths
- Editorial palette in `src/app/globals.css:3-12`: `--color-ivory` (`#faf7f0`), `--color-champagne` (`#f2e9dc`), `--color-gold` (`#b89a62`), `--color-burgundy` (`#651e35`), `--color-charcoal` (`#292525`), `--color-rose` (`#d8b7b5`).
- Typography pairs `Cormorant Garamond` serif display headings with `DM Sans` UI body and conditional `Noto Sans Devanagari` for `/hi`, with a dedicated `:lang(hi)` tracking reset (`globals.css:37-46`) preserving Devanagari matra/ligature joins.
- Sharp architectural corner geometry (`rounded-none` cards, inputs, primary CTAs) consistently conveys bespoke couture rather than generic e-commerce cards.

### Visual Drift & Inconsistencies Found
1. **Undocumented / Scattered Ad-Hoc Tokens:** `#7A5C28` (dark bronze contrast fix) is repeated inline across ~20 files without an `@theme` CSS variable; hover burgundy splits into `#4e1628` (pages/forms) vs `#51162A` (`StorefrontHeaderClient.tsx`); skeletons hardcode `#EFE7D9`/`#E4D9C7` (`loading.tsx`); alert states mix Tailwind `red-600/700/800/900`, `amber-*`, `emerald-*`, and `#651E35`.
2. **Duplicated UI Primitives:** Zero shared `<Button>`, `<Input>`, `<Select>`, `<Badge>`, `<Alert>`, or `<Modal>` primitives exist under `src/frontend/components/`. Form/button styles are copied identically across 10+ client files (`CartCheckoutClient`, `AppointmentBookingClient`, `CatalogBrowser`, etc.) without consistently applying `inputBorderClass()` (`form-validation.ts:174-178`).
3. **Inline Arbitrary Shadows & Button Heights:** Mix of `min-h-11`, `min-h-12`, `h-11`, and arbitrary shadow strings (`shadow-[0_1px_2px_...]`, `shadow-[0_20px_50px_...]`).
4. **Customer vs Admin Consistency:** `/admin` shares the `#FAF7F0` / `#651E35` / `#292525` palette, creating pleasing brand cohesion, but admin tables/forms lack consistent loading skeletons, confirmation dialogs, and alert vs status semantic styling (`role="status"` used identically for errors and successes in `AdminPortalClient.tsx:697-711`).

### Recommended Lightweight Design System (Tailwind v4 `@theme` + Shared Primitives)
Extend `src/app/globals.css` (without heavy third-party UI kits):
- **Color Variables:** Keep existing tokens + formalize `--color-burgundy-hover: #4e1628`, `--color-gold-accessible: #7a5c28` (WCAG >= 4.5:1 on ivory/white), `--color-ink-muted: #575050` (>= 6.0:1 on `#FAF7F0`/`#FFFFFF`, replacing `/50` and `/60` opacity text), `--color-surface-skeleton: #efe7d9`, and semantic `--color-danger`, `--color-success`, `--color-warning`.
- **Typography Scale:** Display H1 (`text-3xl sm:text-5xl font-serif`), Section H2 (`text-2xl sm:text-3xl font-serif`), Card H3 (`text-lg font-serif`), Body (`text-sm leading-relaxed`), Meta/Eyebrow (`text-xs tracking-wider uppercase` — never tracked wide on `[lang="hi"]`).
- **Spacing & Container:** Section vertical rhythm `py-12 lg:py-16`, `max-w-7xl mx-auto px-4 sm:px-6 lg:px-8` container, `gap-6`/`gap-8` grids.
- **Border Radius & Shadows:** Architectural `rounded-none` for editorial containers/buttons, `rounded-full` strictly for compact header icon triggers (`h-11 w-11`) and 8px status indicators; formalize `--shadow-subtle` & `--shadow-drawer`.
- **Shared Primitives (`src/frontend/components/ui/`):** `<Button variant="primary|secondary|outline|danger|ghost" size="md|lg" loading>`, `<FormField label error hint>`, `<Alert variant="error|success|info|warning" role>`, `<Badge>`, and accessible `<ConfirmDialog>` (focus-trapped `role="alertdialog"`, Escape-closable).
- **Breakpoints:** Preserve Tailwind v4 `sm` (`640px`), `md` (`768px`), `lg` (`1024px`), `xl` (`1280px` desktop header nav cutoff preventing link wrapping in English & Hindi), `2xl` (`1536px`).

---

## 2. Customer Navigation & End-to-End Journey Friction

1. **Homepage -> Catalog (`/collections`, `/fabrics`):**
   - Sort dropdown requires clicking `Apply`; backend `minPrice`/`maxPrice`/`type` filters are hidden from shoppers; no header bag count badge (`StorefrontHeaderClient.tsx:154-160`).
2. **Catalog -> PDP (`/products/[slug]`):**
   - `ProductPurchaseBox.tsx:93-136` (`handleAddToCart`) has **no `catch` block**, silently failing on network disconnect.
   - Missing size chart/measurement guide and product-specific reviews on PDP (`dbo.Reviews` already supports `ProductId`, though `api/v1/reviews/route.ts:59` has a SQL column bug referencing non-existent `oi.ProductId` instead of joining via `ProductVariants`).
   - Fabric yardage uses `+/-` buttons only (`0.25m` step), tedious for long bridal fabric cuts (`5m`–`12m`).
   - Logged-out shoppers cannot preview or build a temporary bag before OTP login.
3. **Cart -> Checkout -> Payment (`/cart`, `/checkout`):**
   - `/cart` (`CartCheckoutClient.tsx:390-441`) has **no quantity edit control** (only Remove).
   - `/checkout` omits the saved **Measurement Profile selector**, even though `CheckoutCartSchema` & `POST /api/v1/checkout/cart` already accept `measurementProfileId`.
   - When Razorpay modal is dismissed (`ondismiss`) or payment stays `AWAITING_ADVANCE`, `createdOrder` view (`:311-355`) gives no direct "Retry Online Payment" button.
4. **Auth -> Account Dashboard -> Studio & Appointments (`/auth/login`, `/account`, `/custom-design-studio`, `/appointments`):**
   - **Double-OTP login friction (`CustomerOtpAuthClient.tsx:179-189`):** First-time shoppers choosing `Sign In` enter OTP -> OTP is consumed before `CONSENT_REQUIRED` -> UI forces re-entering and waiting 60s for a *second* OTP under `Register`.
   - **Silent discarded email (`auth.repository.ts:181-183`):** Optional `extraEmail` collected at mobile signup is ignored server-side.
   - **Broken Studio/Measurement promises in `/account`:** `DesignStudioClient.tsx:269` tells clients to upload failed sketches from `/account`, but `/account` Studio tab has no upload control; `PATCH /api/v1/account/measurements/[id]` exists cleanly on backend with no Edit UI in `/account`; `/account` Order detail hides `selectedOrder.payments` and Subtotal/Discount/GST breakdown; `CustomerAccountClient` runs 7 actions without `try/catch` error banners.

---

## 3. Responsive & Mobile Audit (`360px`–`1920px` Code Assessment)

| Viewport Band | Storefront Observations | Admin Observations |
| :--- | :--- | :--- |
| **`360px`–`414px` (Small Mobile)** | Header `h-11 w-11` (`44px`) touch targets & mobile drawer work; horizontal scroll category pills (`CatalogBrowser`) and account tabs (`CustomerAccountClient`) avoid crowding. **Issue:** `ProductPurchaseBox.tsx:363-383` sticky `lg:hidden` purchase bar (`fixed bottom-0`) covers the lower portion of the `<footer>` when scrolled all the way down. Also header Bag icon lacks count pill, and Checkout radios + `CartCheckoutClient` totals should be tested for long Hindi strings. | **High Friction:** `/admin` renders **two separate mobile navigations simultaneously** (`hidden lg:block` hamburger drawer + `<nav class="lg:hidden">` horizontal pill strip at `AdminPortalClient.tsx:641-694`). Orders, Production, Catalog, Inventory, and Staff tables pack inline `<select>`/`<input>`/`<button>` controls inside `<td>` cells (`overflow-x-auto`), forcing awkward horizontal pan-and-tap on `360px`–`414px`. |
| **`768px` (Tablet)** | Storefront `sm:grid-cols-2` catalog, lookbook, and checkout grids align cleanly; nav stays collapsed into hamburger until `xl` (`1280px`), preventing multi-row wrapping. | Same duplicate mobile nav (`<1024px`) and horizontal-scrolling wide tables (`Orders`, `Production`, `Catalog`). |
| **`1024px`–`1280px` (Laptop)** | `lg:grid-cols-12` gallery + purchase box balanced; desktop nav turns on at `xl` (`1280px`). Note: on `1024px`–`1279px` tablets/small laptops, nav remains in hamburger menu while sticky PDP bar disappears (`lg:hidden` hides at `1024px`). | Fixed `lg:w-64` sidebar (`256px`) leaves ~`720px`–`960px` for dense 6-column tables; `OrdersProductionSection` inline selects tighten cleanly if padded properly. |
| **`1440px`–`1920px` (Wide Desktop)** | `max-w-7xl` (`1280px`) container keeps editorial proportions, typography line lengths (`max-w-prose`), and hero scaling crisp without stretching across ultrawide displays. | `AdminPortalClient` (`max-w-7xl` / fluid container) scales well, with room for richer client/order slide-over detail drawers. |

---

## 4. Interaction, State, Accessibility (`WCAG 2.2 AA`) & Performance Findings

### A. Interaction & State Defects (`Error / Loading / Empty`)
1. **Admin P0 Crash (`AdminPortalClient.tsx:749`):** `FilteredRevenue` is `null` for `DESIGNER` and `TAILOR` (`admin.repository.ts:46`) -> `parseInrToPaise(null)` throws `TypeError` and crashes `/admin`.
2. **Admin P0 Broken KPIs (`AdminPortalClient.tsx:64-74, 751-763`):** Reads `ActiveOrdersCount`, `AwaitingApprovalQuotesCount`, `LowStockVariantsCount` which are `undefined` against `dbo.vw_AdminDashboardSummary` -> displays `"undefined"` in 3 of 4 KPI cards.
3. **Admin P1 Unexposed Endpoints:** `/api/admin/reconciliations`, `PUT /api/admin/refunds`, `PATCH /api/admin/refunds`, and `PATCH /api/admin/products` (`ADD_VARIANT`) are completely unreachable in the UI.
4. **Admin P1 Silent `loadTab()` & Broken MFA Rotation:** `AdminPortalClient.tsx:298-344` swallows 403/500 responses silently; `"Rotate TOTP Secret"` (`:526, :862`) sends `{}` instead of `{ currentPassword, currentTotpCode }`, always failing with `403 REAUTH_REQUIRED`.
5. **Storefront Uncaught Mutations & Fetches:**
   - `ProductPurchaseBox.tsx:93-136` (`handleAddToCart` missing `catch`).
   - `AppointmentBookingClient.tsx:43-81` (`fetchSlots`/`init` missing `try/catch`).
   - `CustomerOtpAuthClient.tsx:387` (`handleResend` missing `catch`).
   - `CustomerAccountClient.tsx:394-720` (7 handlers missing `try/catch` + empty state boxes flashing while loading).
6. **Zero Confirmation Dialogs in Admin Portal:** `Refund Approve` (calls Razorpay live refund!), `Order CANCELLED`, `Staff Reset MFA/Deactivate/Revoke Self Session`, `Product ARCHIVED`, and `Send Quotation` execute immediately on single click without confirmation.

### B. WCAG 2.2 AA Accessibility Failures
- **Contrast (`1.4.3`):**
  - `#B89A62` on `#FFFFFF` = **2.68:1** (`page.tsx:390` step numbers `01`–`04`).
  - `#292525/50` on white = **3.07:1** (`ProductCard.tsx:81`, `ProductPurchaseBox.tsx:189`).
  - `#292525/60` on white = **4.05:1** (`ProductPurchaseBox.tsx:240`, `page.tsx:310,468`, `custom-tailoring/page.tsx:112`, `reviews/page.tsx:51`, `CatalogBrowser.tsx:177`, `CustomerAccountClient.tsx:1093,1340,1588`).
  - `#292525/65` on `#FAF7F0` = **4.34:1** (`CustomerAccountClient.tsx:901,1314`).
- **Keyboard & Focus Management (`2.1.2`, `2.4.1`, `2.4.3`, `4.1.2`):**
  - `StorefrontShell.tsx:45`: `<main id="main-content">` lacks `tabIndex={-1}`.
  - `StorefrontHeaderClient.tsx:164-219`: mobile drawer lacks a `Tab`/`Shift+Tab` focus trap, backdrop click dismiss, and trigger-focus restore on `X` button click.
  - `CustomerAccountClient.tsx:864-888`: `role="tablist"`/`role="tab"` lacks `aria-controls`, `role="tabpanel"`, and Left/Right arrow navigation.
  - `AdminPortalClient.tsx` tabs/nav lack `aria-current`/`role="tablist"`, and banners use `role="status"` instead of `role="alert"` on errors.
- **Labels, Landmarks & Screen Reader Semantics (`1.3.1`, `3.3.1`, `3.3.2`):**
  - Placeholder-only inputs with zero `<label>`/`aria-label` across `StaffSecuritySection.tsx:155-232,334-341`, `CatalogCmsSection.tsx`, `AdminPortalClient.tsx` (`pickup`, `appointments`, `inventory`, `customers`), and `AdminPortalClient.tsx:931-960` (`pickup` `<label>`s missing `htmlFor`).
  - Star symbols `"★★★★★"` lack `aria-label` (`page.tsx:463`, `reviews/page.tsx:48`).
  - Phone/email in `StorefrontShell.tsx:65,69`, `page.tsx:518,522`, and `contact/page.tsx:55,59` are plain `<span>`s instead of `tel:`/`mailto:`.
  - Checkout payment radio group lacks `<fieldset>`/`<legend>` (`CartCheckoutClient.tsx:547-586`); checkbox error descriptions lack `aria-describedby` (`CartCheckoutClient.tsx:606-627`, `CustomerOtpAuthClient.tsx:508-551`).

### C. Performance & Perceived Speed
- `RootLayout` (`headers()` at `src/app/layout.tsx:47`) + `[locale]/layout.tsx:8` (`force-dynamic`) + all 19 pages bypass Next.js Full Route Cache/ISR even on static CMS pages.
- `reviews/page.tsx:26` calls uncached `listApprovedReviews(20)` instead of `getCachedApprovedReviews(20)`.
- `CustomerAccountClient.tsx` bundles `1,910` lines across all 7 tabs synchronously (recommended: split per-tab with `next/dynamic`), and `loadAll()` re-fetches 3 endpoints on every minor wishlist/notification toggle.
- `authenticateStaffLogin` (`auth.repository.ts:277`) uses `crypto.scryptSync`, blocking the event loop ~30–60ms per admin login attempt.
- `next.config.ts` lacks `images.remotePatterns` (needed whenever S3/Cloudinary CDN is activated).

---

## 5. Stage 2 — Prioritized Implementation Plan (P0 -> P3)

### P0 — Critical Functional, Crash, Security & Data-Integrity Fixes

#### P0-1: Fix Admin Overview `FilteredRevenue` Null Crash & Broken KPI Keys
- **Current behavior:** `AdminPortalClient.tsx:64-74,749-763` reads `FilteredRevenue` without a null check (crashing `parseInrToPaise(null)` for `DESIGNER`/`TAILOR`) and renders `undefined` for `ActiveOrdersCount`, `AwaitingApprovalQuotesCount`, and `LowStockVariantsCount`.
- **Identified problem:** Mismatch between `vw_AdminDashboardSummary` / `getAdminDashboardMetrics` SQL columns and frontend TypeScript expectations + missing RBAC null guard.
- **Proposed solution:** Align `DashboardResponse.summary` in `AdminPortalClient.tsx` with actual returned fields (`TodaysOrdersCount`, `MonthlyOrdersCount`, `TotalCapturedRevenue`, `PendingQuotationsCount`, `PendingAdvancesCount`, `OrdersInProductionCount`, `ReadyForPickupCount`, `UpcomingAppointmentsCount`, `LowStockProductsCount`, `LowStockMaterialsCount`), only render Revenue card when `FilteredRevenue !== null`, and add loading/empty states on Overview lists.
- **Affected files:** `src/admin/modules/AdminPortalClient.tsx`, `src/database/repositories/admin.repository.ts` (verify type parity only).
- **Backend/API impact:** None (backend already returns valid columns + RBAC-gated `null`).
- **Database impact:** None.
- **Security impact:** Preserves `DESIGNER`/`TAILOR` revenue restriction cleanly.
- **Estimated complexity:** Low.
- **Dependencies:** None.
- **Acceptance criteria:** Logging into `/admin` as `DESIGNER`, `TAILOR`, `MANAGER`, and `SUPER_ADMIN` renders all Overview KPI cards with numeric values and zero `TypeError` crashes or `"undefined"` strings.

#### P0-2: Expose `/api/admin/reconciliations`, `PUT/PATCH /api/admin/refunds`, and Confirmation Modals in Admin Finance
- **Current behavior:** Finance tab lists refunds (`GET`) and approves/rejects (`POST`) without confirmation, while `/api/admin/reconciliations` (`GET/PATCH`), `PUT /api/admin/refunds` (create refund), and `PATCH /api/admin/refunds` (`SYNC_GATEWAY` / `RETRY_GATEWAY`) have zero UI. No indicator warns whether Razorpay is `TEST_SANDBOX`/`UNCONFIGURED`/`LIVE`.
- **Identified problem:** Operators cannot initiate manual/requested refunds, resolve payment reconciliations, inspect stuck `PROCESSING` refunds / failed webhooks, or safely confirm live Razorpay refund disbursements.
- **Proposed solution:** Add a Finance & Reconciliation workspace inside `AdminPortalClient.tsx` (or lazy `FinanceReconciliationSection.tsx`) exposing refund creation (`PUT`), retry/sync gateway (`PATCH`), confirmation modal with mandatory notes before `Approve`/`Reject`, reconciliations queue (`GET/PATCH /api/admin/reconciliations`), `byStatus`/date filters on reports, CSV export (`reports.read`), and an honest gateway-mode banner (`LIVE` vs `TEST_SANDBOX` vs `UNCONFIGURED`).
- **Affected files:** `src/admin/modules/AdminPortalClient.tsx` (extract `src/admin/modules/FinanceSection.tsx` via `next/dynamic`), `src/app/api/admin/dashboard/route.ts` or `/api/admin/reconciliations/route.ts` (read-only status reuse).
- **Backend/API impact:** None (APIs already exist and enforce RBAC/leases).
- **Database impact:** None.
- **Security impact:** Enforces `refunds.request`, `refunds.approve`, `payments.read`, `reports.read`; adds UI guard against accidental single-click refund execution; distinguishes sandbox/demo vs live mode.
- **Estimated complexity:** Medium–High.
- **Dependencies:** P0-1 / shared `<ConfirmDialog>`.
- **Acceptance criteria:** Staff can create, approve/reject (with confirmation + notes), sync/retry stuck refunds, inspect & update reconciliations, filter GST/channel reports by date, export CSV, and see active Razorpay mode clearly.

#### P0-3: Fix PDP `Add to Bag` Uncaught Error & `api/v1/reviews` SQL `oi.ProductId` Bug
- **Current behavior:** `ProductPurchaseBox.tsx:93-136` omits `catch` in `handleAddToCart`; `src/app/api/v1/reviews/route.ts:59` queries non-existent `oi.ProductId` on `dbo.OrderItems`.
- **Identified problem:** Network failure during Add-to-Bag causes an unhandled rejection with zero error message; product-specific `VerifiedPurchase` SQL check throws SQL column error if `productId` is passed on review creation.
- **Proposed solution:** Wrap `handleAddToCart` in `try/catch` showing localized inline error; fix `api/v1/reviews/route.ts` join via `dbo.ProductVariants pv ON pv.ProductVariantId = oi.ProductVariantId WHERE pv.ProductId = @ProdId` cleanly (with regression unit/integration coverage).
- **Affected files:** `src/frontend/features/catalog/ProductPurchaseBox.tsx`, `src/app/api/v1/reviews/route.ts`, `tests/integration/end-to-end-workflows.test.ts` (optional check).
- **Backend/API impact:** Fixes SQL column bug in `POST /api/v1/reviews`.
- **Database impact:** None (uses existing `ProductVariants.ProductId` FK).
- **Security impact:** Restores accurate product-scoped verified-purchase badge.
- **Estimated complexity:** Low.
- **Dependencies:** None.
- **Acceptance criteria:** Failed `/api/v1/cart` fetch displays localized error without unhandled rejection; `POST /api/v1/reviews` with `productId` succeeds cleanly against SQL Server.

#### P0-4: Fix Customer OTP Double-Submission Friction, Preserved Secondary Email & Honest Social Login UX
- **Current behavior:** `CustomerOtpAuthClient.tsx` forces a second OTP request when an unregistered user enters OTP under `Sign In` (`CONSENT_REQUIRED`), `auth.repository.ts:181-183` discards optional `extraEmail`, Resend lacks `catch`, and modern social login (`Google`/`Facebook`) + OAuth schema (`007`) do not exist yet.
- **Identified problem:** Poor registration UX, silently dropped user email, missing modern OAuth path/readiness, plus staff-email `UX_Users_Email` throwing generic `AUTH_FAILED`.
- **Proposed solution:** Unify the customer OTP login/registration experience (`verifyOtpChallenge` checks existing account vs new account before final consumption or issues a short-lived signed/DB-backed onboarding token so first-time users grant DPDP consent + name + optional email without requesting a second OTP); handle `extraEmail` properly (storing unverified pending email + triggering email verification rather than silently dropping); handle staff-email conflict gracefully without revealing staff status inappropriately; design & implement safe Google OAuth (OIDC + PKCE + `007_oauth_external_logins.sql`) + honest disabled/configured social UI (`Or continue with` Google/Facebook). *(Full architecture detailed in [`audit/PHASE_3_AUTHENTICATION_REVIEW.md`](file:///d:/GovindUncle/audit/PHASE_3_AUTHENTICATION_REVIEW.md)).*
- **Affected files:** `src/frontend/features/auth/CustomerOtpAuthClient.tsx`, `src/database/repositories/auth.repository.ts`, `src/app/api/v1/auth/otp/**`, new OAuth routes `/api/v1/auth/oauth/**`, `.env.example`, `src/backend/config/env.ts`, `database/migrations/007_oauth_external_logins.sql`.
- **Backend/API impact:** Additive OAuth routes + safer OTP onboarding token/flow.
- **Database impact:** Additive migration `007_oauth_external_logins.sql` (`UserExternalLogins`, `OAuthTransactions` + least-privilege `boutique_app` grants). Never alters `001`–`006`.
- **Security impact:** Strengthens onboarding integrity, PKCE/`state`/ID-token validation, prevents unverified email linking and staff account hijacking.
- **Estimated complexity:** High.
- **Dependencies:** User decision on applying `007` locally & configuring OAuth client credentials if live testing is wanted.
- **Acceptance criteria:** New customers sign in/register smoothly in one OTP round; `extraEmail` is persisted/verified safely; Google/Facebook buttons reflect server configuration honestly (never simulating fake OAuth logins when unconfigured).

---

### P1 — High-Value Core Customer & Admin Experience Improvements

| ID | Summary | Affected Files | Complexity | API / DB / Security Impact | Acceptance Criteria |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **P1-1** | **Design Tokens + WCAG 2.2 AA Contrast & Semantic Remediation:** Formalize accessible color tokens in `globals.css`, fix `#B89A62`/opacity text contrast failures across homepage/PDP/catalog/account/tailoring/reviews, convert phone/email `<span>`s to `tel:`/`mailto:`, add `<main tabIndex={-1}>`, focus trap + backdrop dismiss in mobile drawer, arrow keys + `tabpanel` in Account tabs, and `aria-label` on stars. | `src/app/globals.css`, `StorefrontShell.tsx`, `StorefrontHeaderClient.tsx`, `page.tsx`, `ProductCard.tsx`, `ProductPurchaseBox.tsx`, `CatalogBrowser.tsx`, `CustomerAccountClient.tsx`, `custom-tailoring/page.tsx`, `reviews/page.tsx`, `contact/page.tsx` | Low–Med | Zero API/DB impact; brings components up to WCAG 2.2 AA contrast & keyboard semantics | Zero contrast violations `< 4.5:1`; full Tab/Escape focus trapping in mobile drawer; clickable `tel:`/`mailto:`. |
| **P1-2** | **Cart Quantity Stepper, Measurement Attachment at Checkout & Inline Payment Retry:** Add `+/-` qty editing in `/cart` (`POST /api/v1/cart`), expose saved `MeasurementProfileId` selector at `/checkout` (already validated by API), add `<fieldset>`/`<legend>` + `aria-describedby`, add inline "Retry Payment" CTA on `createdOrder` view, and surface header bag count. | `CartCheckoutClient.tsx`, `StorefrontHeaderClient.tsx`, `Account`/Checkout loader | Medium | Uses existing `POST /api/v1/cart` & `POST /api/v1/checkout/cart` (`MEASUREMENT_FORBIDDEN` intact) | Users edit quantities in Cart, attach Measurement Profile at Checkout, and retry dismissed Razorpay flows cleanly. |
| **P1-3** | **Storefront Search/Filter Polish & Product Reviews on PDP:** Expose `minPrice`/`maxPrice`/`type`/in-stock filters + Clear button + auto-submit sort in `CatalogBrowser.tsx`; render approved `dbo.Reviews` on `products/[slug]/page.tsx` + size chart modal + gallery zoom lightbox + wishlist `busy` & active state. | `CatalogBrowser.tsx`, `products/[slug]/page.tsx`, `ProductGalleryClient.tsx`, `ProductPurchaseBox.tsx`, `storefront.repository.ts` | Medium | Read-only query extension on `getPublishedProductBySlug`; zero security regression | PDP displays reviews + zoom lightbox + size chart; catalog supports price/stock filters. |
| **P1-4** | **Customer Account Reliability, Edit Measurements, Studio Upload & Localization:** Add missing `try/catch` + loading skeletons (stopping empty-state flash) across `CustomerAccountClient.tsx` & `AppointmentBookingClient.tsx`; surface `selectedOrder.payments` + GST/discount totals; wire `PATCH /api/v1/account/measurements/[id]` Edit UI and post-submit Studio file upload (`POST /api/v1/design-requests/[id]/attachments`); localize all remaining Hindi enums (`page.tsx`, `CustomerAccountClient`, `custom-tailoring`, `alterations-repairs`); split `CustomerAccountClient` tabs via `next/dynamic`. | `CustomerAccountClient.tsx`, `AppointmentBookingClient.tsx`, `DesignStudioClient.tsx`, `page.tsx`, `messages/{en,hi}.json` | Medium | Uses existing verified API routes; zero backend weakening | No unhandled rejections; users can edit measurements, upload late sketches, see GST payment history, and read 100% Hindi status labels. |
| **P1-5** | **Admin Error Surfacing, MFA Rotation Fix, Confirmation Dialogs & Missing Admin Controls:** Surface non-OK JSON errors in `loadTab()`, fix MFA rotation modal/re-auth inputs in `AdminPortalClient.tsx`, remove duplicate mobile nav, add shared `<ConfirmDialog>` across destructive admin actions (Refund Approve/Reject, Order Cancel, Staff Deactivate/Reset MFA/Hide self Revoke Sessions, Product Archive), expose `ADD_VARIANT` in `CatalogCmsSection`, show full brief/calculator/remove-row in `StudioDesignerSection`, add pagination + valid transitions in `OrdersProductionSection`, and fix unlabeled admin inputs. | `AdminPortalClient.tsx`, `OrdersProductionSection.tsx`, `StudioDesignerSection.tsx`, `CatalogCmsSection.tsx`, `StaffSecuritySection.tsx` | High | Preserves all backend RBAC (`requireAdmin`); fixes broken MFA rotation UX | No silent `loadTab()` failures; every destructive mutation confirms cleanly; `ADD_VARIANT` and Studio GST preview work. |
| **P1-6** | **Admin Measurement Book & Client 360 + Audit Filters:** Add `GET/POST/PATCH` `/api/admin/measurements` (gated on `measurements.read/write/verify` already seeded in `001_seed_core_data.sql`) + Client detail drawer and Audit Logs filters/diff inspection (`BeforeJson`/`AfterJson`/`CorrelationId`) + CSV exports (`reports.read`). | `src/app/api/admin/measurements/route.ts`, `admin.repository.ts`, `AdminPortalClient.tsx` | High | Strict RBAC permissions (`measurements.*`), full `recordAuditLog` entries, read-only CSV escaping | Authorized designers/tailors can view/verify customer measurements and audit JSON diffs cleanly. |

---

### P2 — Modern Enhancements Improving Usability & Engagement

| ID | Summary | Affected Files | Complexity | Notes |
| :--- | :--- | :--- | :--- | :--- |
| **P2-1** | **Guest Cart Bridge (`localStorage` -> `/api/v1/cart` post-OTP):** Save guest bag selections locally until OTP sign-in completes, then replay via validated `POST /api/v1/cart` endpoints cleanly. | `ProductPurchaseBox.tsx`, `CartCheckoutClient.tsx`, `CustomerOtpAuthClient.tsx` | Medium | Never trusts guest prices (re-priced via DB on merge). |
| **P2-2** | **Studio Brief `sessionStorage` Persistence + Appointments `?serviceId=` Deep-Link + `.ics` Export:** Preserve unsaved custom-studio brief inputs across login redirect; allow `custom-tailoring` / `alterations-repairs` cards to deep-link `/appointments?serviceId=...`; offer `.ics` studio appointment calendar download; expose admin `CANCELLED`/`NO_SHOW` + pickup preview. | `DesignStudioClient.tsx`, `AppointmentBookingClient.tsx`, `custom-tailoring/page.tsx`, `alterations-repairs/page.tsx`, `AdminPortalClient.tsx` | Low–Med | High conversion lift for tailoring & video consultations. |
| **P2-3** | **WhatsApp Click-to-Chat Concierge, Clickable Map Link & Clean Legal/Contact Pages:** Render `https://wa.me/...` when `BusinessSettings.whatsAppNumber` is populated, add Google Maps directions & `ContactPage` JSON-LD on `/contact`, add localized `[locale]/not-found.tsx`, remove internal legal draft placeholder caveat (`legal/[pageKey]/page.tsx:86`), and fix caching on `reviews/page.tsx` (`getCachedApprovedReviews`). | `contact/page.tsx`, `StorefrontShell.tsx`, `legal/[pageKey]/page.tsx`, `reviews/page.tsx`, `[locale]/not-found.tsx` | Low | Zero DB changes; immediate trust polish. |
| **P2-4** | **Printable GST Invoice / Studio Receipt View:** Format customer-facing printable GST invoice / pickup slip in `/account` and `/admin` using `Orders`, `OrderItems`, `HsnCode`, and `BusinessSettings.Gstin`. | `CustomerAccountClient.tsx`, `AdminPortalClient.tsx` | Medium | Uses existing persisted DB totals (`bigint` paise accuracy intact). |
| **P2-5** | **Lookbook Occasion Filtering & Admin Table Mobile Cards:** Upgrade `/lookbook` beyond a raw 12-item grid; render mobile card views (`md:hidden`) for high-traffic Admin tables (`Orders`, `Production`, `Staff`). | `lookbook/page.tsx`, `OrdersProductionSection.tsx`, `StaffSecuritySection.tsx` | Medium | Improves mobile operations usability. |

---

### P3 — Optional Future & External-Provider-Gated Enhancements

| ID | Summary | Dependencies / Notes |
| :--- | :--- | :--- |
| **P3-1** | **ISR & Static Shell Optimization (`revalidate = 300`) + Async `crypto.scrypt` + `images.remotePatterns`:** Remove `headers()` bottleneck where possible on CMS/catalog pages; switch `authenticateStaffLogin` to async `scrypt`; add CDN `remotePatterns` in `next.config.ts`. | Low–Med; improves TTFB & concurrent login responsiveness. |
| **P3-2** | **Predictive Search Autocomplete & Recently Viewed Drawer (`localStorage`):** Fast header search popover + PDP recently viewed strip. | Medium; client/read-only API enhancement. |
| **P3-3** | **Back-in-Stock Alerts & Newsletter Capture:** Waitlist notifications and editorial signup. | Requires new DB tables + `EMAIL_PROVIDER` / `WHATSAPP_PROVIDER` adapters. |
| **P3-4** | **Passkeys / WebAuthn (especially for Admin Staff) & External SMS/Email/WhatsApp Adapters:** Phishing-resistant staff sign-in and live `MSG91`/`Twilio`/`Resend`/`Meta Cloud` transport wiring in `src/backend/integrations/notifications.ts`. | Requires vendor accounts, API keys & `@simplewebauthn/server` for passkeys. |
