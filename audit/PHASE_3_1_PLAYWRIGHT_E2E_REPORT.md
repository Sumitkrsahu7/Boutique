# Phase 3.1 Playwright End-to-End Browser Test Report

**Date:** `2026-12-01`  
**Runner:** `@playwright/test` (`1.59` headless Chromium, single worker) against production Next.js server (`npx next start -p 3105`) wired to isolated SQL Server `BoutiqueStudioDB_Test` (`DB_SERVER=localhost`, `ALLOW_DEV_OTP_CONSOLE=false`, `DB_POOL_MIN=0`).  
**Command:** `npm run test:browser` (`npm run test:e2e && npm run test:a11y`)  
**Final Execution Result:** **16 / 16 PASS (`1.2m`, exit 0)**

---

## 1. End-to-End Storefront Verification (`tests/e2e/storefront.spec.ts` — `7 / 7 PASS`)

| Test Case | Verified Scope | Result |
|---|---|---|
| Responsive 8-Viewport Matrix & Error/Image Sweep | Tested `320x700`, `360x780`, `390x844`, `430x932`, `768x1024`, `1024x768`, `1440x900`, `1920x1080` across `/en`, `/hi`, `/en/collections`, `/en/products/banarasi-katan-silk-saree-gold`, `/en/cart`, `/en/checkout`, `/en/custom-design-studio`, `/en/appointments`, `/en/auth/login`, `/en/contact`. Asserted `<= 2px` horizontal overflow, zero runtime console errors/pageerrors/500s, valid seeded image loading (`naturalWidth > 0`), and clean `404` on `/en/products` and `/en/nonexistent-phase3-check`. *(Filtered pre-existing Phase 2 concurrency-test synthetic `/images/catalog/rel-*` / `e2e-saree-*` 404 image notices left in `BoutiqueStudioDB_Test`.)* | **PASS** (`7.5s`) |
| Mobile Navigation Drawer | At `390x844`, opened `"Toggle navigation menu"`, asserted single `#mobile-storefront-nav` landmark, confirmed focus moved inside drawer, closed via `Escape` restoring toggle focus, and closed via backdrop click. | **PASS** (`702ms`) |
| Catalog Filters + PDP Interactions | Applied `"Banarasi"` search on `/en/collections` (`?q=Banarasi`) and cleared via `Clear Filters`; opened PDP Lightbox zoom (`ArrowRight`, `ArrowLeft`, `Escape`), expanded Size & Studio Fitting Guide (`aria-expanded`), verified min/step quantity controls, toggled wishlist (`aria-pressed`), and verified inline review form `role="alert"` validation. | **PASS** (`2.1s`) |
| Cart Stepper & Checkout Validation | Added `Banarasi Katan Silk Brocade Saree` via `"Add to Pickup Bag"`, incremented quantity in `/en/cart`, confirmed `/en/checkout` lists fixture measurement profile (`E2E Bridal Blouse`), and verified empty pickup terms submission triggers inline `#checkout-terms-error` without launching Razorpay. | **PASS** (`3.4s`) |
| Single-OTP Onboarding Flow | Seeded known `LOGIN_OTP` challenge -> verified 6-digit OTP -> received `CONSENT_REQUIRED` + `onboardingToken` -> transitioned seamlessly to profile/DPDP consent completion **without prompting for a second OTP** -> redirected authenticated to `/en/account`. | **PASS** (`1.6s`) |
| Customer Account Portal & Hindi UI | Tested `ArrowRight` keyboard tab movement (`#account-tab-orders` -> `#account-tab-measurements`), edited/saved a Measurement revision (`PATCH`), uploaded invalid `bad.exe` attachment (rejected with `Unsupported file signature` alert) followed by valid `swatch.png` attachment (`Private attachment uploaded: swatch.png` status + download link), and verified `/hi/account`. | **PASS** (`2.2s`) |
| Custom Design Studio Draft & Appointments | Entered fabric + past event date (`2020-01-01`), verified inline date rejection and `boutique:studio-draft` retention across `/en/auth/login` round-trip; opened `/en/appointments?serviceId=2` confirming pre-selection and verified `Retry` recovery after mocked `500` on `/api/v1/appointments?scope=slots*`. | **PASS** (`1.9s`) |

---

## 2. Admin RBAC & Operations Verification (`tests/e2e/admin.spec.ts` — `5 / 5 PASS`)

| Role Tested | Real `/admin/login` Auth Method | Verified Controls & API Boundaries | Result |
|---|---|---|---|
| `DESIGNER` | Password form | Renders `/admin` cleanly with zero `FilteredRevenue` crash; `/api/admin/dashboard` returns `FilteredRevenue: null`; `customers.read` returns `200`; `/api/admin/refunds`, `/api/admin/staff`, `/api/admin/reports`, `/api/admin/settings`, `/api/admin/audit-logs` return `403`. | **PASS** (`1.4s`) |
| `TAILOR` | Password form | Renders Orders workspace; `/api/admin/refunds` & `/api/admin/staff` return `403`; updating an unassigned order or advancing to `READY_FOR_PICKUP` returns `403`. | **PASS** (`1.3s`) |
| `ACCOUNTANT` | Password + TOTP | Displays `Sandbox / Unconfigured Gateway Mode` indicator in Finance tab; invalid `SYNC_GATEWAY` refund action returns `>= 400`; non-existent `/api/admin/reconciliations` PATCH returns `400`/`404`; `/api/admin/staff` returns `403`. | **PASS** (`1.7s`) |
| `MANAGER` | Password + TOTP | `Orders & Production`: `CANCELLED` triggers accessible `<ConfirmDialog role="alertdialog">`; invalid `READY_FOR_PICKUP` transition returns UI `409`; `DESIGN_REVIEW` on unpaid order returns API `409` advance guard. `Catalog, Coupons & Reviews`: CTE-optimized table loads cleanly; `"Edit / Variants / Photo"` reveals `+ Add Variant` validation and `ARCHIVED` save `<ConfirmDialog role="alertdialog">`. | **PASS** (`2.6s`) |
| `SUPER_ADMIN` | Password + TOTP | Overview exposes `Current password to rotate MFA` & `Active 6-digit authenticator code`; `Staff & RBAC` triggers `<ConfirmDialog role="alertdialog">` on `Reset MFA`, `Revoke Sessions`, and `Deactivate`; `390x844` mobile layout shows single `#admin-sidebar-nav` drawer with `<= 2px` overflow. | **PASS** (`2.1s`) |

---

## 3. Accessibility Axe-Core Sweep Summary (`tests/e2e/accessibility.spec.ts` — `4 / 4 PASS`)

- See [`PHASE_3_1_AXE_ACCESSIBILITY_REPORT.md`](file:///d:/GovindUncle/audit/PHASE_3_1_AXE_ACCESSIBILITY_REPORT.md): **0 WCAG 2.2 AA violations** across all 10 public routes, authenticated `/en/account`, Admin `SUPER_ADMIN` (Overview, Finance, Catalog), and Admin `DESIGNER`.
