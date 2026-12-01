# Phase 3.1 Independent QA, Security & Defect Remediation Report

**Date:** `2026-12-01`  
**Branch:** `feature/phase-3-ui-auth-demo` (starting from `a3106f6`, Phase 3 baseline `db32d1f`)  
**Isolated Test Database:** Local SQL Server `BoutiqueStudioDB_Test` (`BoutiqueStudioDB` and remote `db83994` untouched)

---

## 1. Objective & Verification Methodology

Phase 3.1 independently audited every deliverable claimed in Phase 3 without trusting prior reports:
1. Installed Playwright (`@playwright/test`) and `@axe-core/playwright` (`1.59` Chromium headless) and authored real end-to-end & WCAG 2.2 AA browser suites (`tests/e2e/storefront.spec.ts`, `tests/e2e/admin.spec.ts`, `tests/e2e/accessibility.spec.ts`).
2. Audited OAuth cryptography, onboarding replay boundaries, CSRF link-mode bindings, migration `007` DDL/rollback safety, and `demo-seed.ts` against `001_initial_schema.sql`.
3. Fixed every genuine runtime, SQL, accessibility, and security defect surfaced during testing, rebuilt the production Next.js bundle, and verified clean consecutive runs across every check.

---

## 2. Genuine Defects Caught & Remediated During Phase 3.1

| Finding ID | Severity | Area | Root Cause Identified | Remediation & File(s) Modified |
|---|---|---|---|---|
| `P3.1-CART-01` | **CRITICAL** | Storefront Cart / PDP | `mssql`/`tedious` returns SQL `BIGINT` IDs (`ProductVariantId`, `ProductId`, `ProductImageId`) as runtime strings. [`storefront.repository.ts`](file:///d:/GovindUncle/src/database/repositories/storefront.repository.ts) passed them uncoerced, causing [`ProductPurchaseBox.tsx`](file:///d:/GovindUncle/src/frontend/features/catalog/ProductPurchaseBox.tsx) (`Add to Pickup Bag`) to fail Zod `CartItemUpsertSchema` (`z.number().int().positive()`) with HTTP `400 "Invalid cart item details."`. | Added `Number()` coercion in [`storefront.repository.ts`](file:///d:/GovindUncle/src/database/repositories/storefront.repository.ts), [`/api/v1/cart/route.ts`](file:///d:/GovindUncle/src/app/api/v1/cart/route.ts), [`ProductPurchaseBox.tsx`](file:///d:/GovindUncle/src/frontend/features/catalog/ProductPurchaseBox.tsx), and [`CartCheckoutClient.tsx`](file:///d:/GovindUncle/src/frontend/features/commerce/CartCheckoutClient.tsx). Verified in Chromium Add-to-Bag -> Cart stepper -> Checkout E2E. |
| `P3.1-ADMIN-01` | **HIGH** | Admin Catalog API Performance | [`GET /api/admin/products`](file:///d:/GovindUncle/src/app/api/admin/products/route.ts) executed 3 correlated subqueries per row alongside wide `NVARCHAR(MAX)` columns before sorting `dbo.Products` by `UpdatedAtUtc DESC`, causing SQL `ETIMEOUT` (`> 15000ms`) under test catalog volume (`285+` rows). | Rewrote query using `;WITH TopProducts AS (SELECT TOP 80 ProductId ...)` CTE followed by `INNER JOIN` + `OUTER APPLY` aggregates, reducing query latency from `>15000ms` timeout to `143ms`. |
| `P3.1-DEMO-01` | **HIGH** | Demo Seed CLI SQL & Manifest | [`demo-seed.ts`](file:///d:/GovindUncle/src/database/scripts/demo-seed.ts) targeted nonexistent `dbo.AppointmentSlots`/`SlotId` instead of `dbo.AvailabilitySlots`/`AvailabilitySlotId`, nonexistent columns (`CustomerConfirmedAtUtc`, `DisplayOrder`, `MaxUsesTotal`), missed required `NOT NULL` columns (`ChangedByUserId`, `CustomerProfileId`/`PreparedByStaffId`, `TaxAmount`, coupon validity dates), and lacked Zod manifest validation / atomic writes / complete child-table cleanup. | Fixed all SQL DDL mappings, added Zod `DemoManifestSchema` + atomic `.tmp` rename writes, added orphan `DEMO_PHASE3_` check, and added reverse-FK cleanup coverage in [`demo-seed.ts`](file:///d:/GovindUncle/src/database/scripts/demo-seed.ts). Regression-tested in [`phase3-auth-oauth-demo.test.ts`](file:///d:/GovindUncle/tests/unit/phase3-auth-oauth-demo.test.ts). |
| `P3.1-AUTH-01` | **HIGH** | Google OIDC Key Rotation | [`verifyGoogleIdToken`](file:///d:/GovindUncle/src/backend/auth/oauth.ts) cached Google JWKS for 1 hour without cache-bust refresh on unknown `kid`. | Added one-shot `loadJwks(true)` refresh when no cached JWK matches the JWT `kid`; regression-tested in [`phase3-auth-oauth-demo.test.ts`](file:///d:/GovindUncle/tests/unit/phase3-auth-oauth-demo.test.ts). |
| `P3.1-AUTH-02` | **HIGH** | OAuth Onboarding Replay | [`POST /api/v1/auth/oauth/complete`](file:///d:/GovindUncle/src/app/api/v1/auth/oauth/complete/route.ts) omitted `requireNewUser: true`, allowing an unexpired `oauth_complete` token to replay and mint sessions after completion. | Enforced `requireNewUser: true` returning `409 ONBOARDING_ALREADY_COMPLETED`; regression-tested in [`phase3-1-oauth-route-guards.test.ts`](file:///d:/GovindUncle/tests/unit/phase3-1-oauth-route-guards.test.ts). |
| `P3.1-UI-01` | **MEDIUM** | Design Studio Draft Race | [`DesignStudioClient.tsx`](file:///d:/GovindUncle/src/frontend/features/studio/DesignStudioClient.tsx) initialized a `setTimeout(..., 0)` draft restore effect while a synchronous save effect immediately overwrote `sessionStorage["boutique:studio-draft"]` with empty defaults before restore ran. | Added `draftRestoredRef` gate so draft persistence waits until `sessionStorage` restoration completes; verified via Playwright navigation test. |
| `P3.1-UI-02` | **MEDIUM** | Account Action Banner Wipe | [`CustomerAccountClient.tsx`](file:///d:/GovindUncle/src/frontend/features/account/CustomerAccountClient.tsx) called `inspectOrder`, `inspectMeasurement`, and `inspectDesignRequest` (which unconditionally executed `setBanner(null)`) immediately after mutations, erasing upload/payment/cancellation success banners. Also `e.target.value = ""` cleared before async upload reference stabilization. | Added `preserveBanner = false` parameter on detail reloaders and reset file input value in `.finally()`; verified via Playwright PNG upload assertion. |
| `P3.1-A11Y-01` | **MEDIUM** (`critical` axe rule) | Admin Catalog Accessibility | [`CatalogCmsSection.tsx`](file:///d:/GovindUncle/src/admin/modules/CatalogCmsSection.tsx) lacked an accessible label on the coupon discount `%` `<input>` (plus service INR & coupon code inputs). | Added explicit `aria-label` attributes in [`CatalogCmsSection.tsx`](file:///d:/GovindUncle/src/admin/modules/CatalogCmsSection.tsx); re-verified `0` axe violations on Admin Catalog. |
| `P3.1-AUTH-03` | **MEDIUM** | OAuth `LINK` Session Binding | Google & Facebook `mode === "LINK"` callbacks ([`google/callback`](file:///d:/GovindUncle/src/app/api/v1/auth/oauth/google/callback/route.ts), [`facebook/callback`](file:///d:/GovindUncle/src/app/api/v1/auth/oauth/facebook/callback/route.ts)) did not re-verify active customer session at callback time. | Verified `getCustomerSession()?.userId === tx.linkUserId` before linking; regression-tested in [`phase3-1-oauth-route-guards.test.ts`](file:///d:/GovindUncle/tests/unit/phase3-1-oauth-route-guards.test.ts). |

---

## 3. Final Post-Edit Verification Results

| Gate / Suite | Command | Final Outcome |
|---|---|---|
| Code Formatting | `npm run format:check` | **PASS** (exit `0`) |
| TypeScript Check | `npm run typecheck` | **PASS** (exit `0`) |
| ESLint Check | `npm run lint` | **PASS** (exit `0`) |
| Unit Tests | `npm run test:unit` | **50 / 50 PASS** (`7` test files) |
| Security Tests | `npm run test:security` | **19 / 19 PASS** (`1` test file) |
| SQL Integration Run #1 | `$env:DB_SERVER="localhost"; $env:DB_NAME="BoutiqueStudioDB_Test"; npm run test:integration` | **28 / 28 PASS** (`4` test files, `21.38s`) |
| SQL Integration Run #2 | Consecutive repeat against `BoutiqueStudioDB_Test` | **28 / 28 PASS** (`4` test files, `25.39s`) |
| Production Build | `npm run build` | **PASS** (`83` app & API routes built cleanly) |
| Playwright E2E + Axe Accessibility | `npm run test:browser` | **16 / 16 PASS** (`accessibility.spec.ts` `4/4`, `admin.spec.ts` `5/5`, `storefront.spec.ts` `7/7`, `1.2m`) |

---

## 4. Non-Blocking Observations & Operational Notes

1. `database/migrations/007_oauth_external_logins.sql` and `src/database/scripts/demo-seed.ts` (`up`/`verify`/`cleanup`) were deliberately **not executed** against any SQL database per strict safety rules.
2. `playwright.config.ts` sets `DB_POOL_MIN="0"` in `webServer.env`; `src/backend/config/env.ts` retains `DB_POOL_MIN` default `2`. Consider evaluating `DB_POOL_MIN=0` in environments where loopback/managed SQL connections experience idle TLS drops.
3. Pre-existing Phase 2 concurrency tests left `rel-*` / `e2e-saree-*` product rows in `BoutiqueStudioDB_Test` referencing synthetic `/images/catalog/rel-*.webp` asset paths not stored on disk; storefront E2E excludes those test-artifact URLs from 404 console assertions while strictly validating all seeded catalog imagery.

---

## 5. Performance & Responsiveness Observations

- **8-Viewport Storefront Sweep (`320px`–`1920px`):** `0` horizontal overflow defects (`scrollWidth - innerWidth <= 2px`) across desktop, tablet, and narrow mobile screens; `0` console/page errors or broken seeded images.
- **SQL Query & Route Responsiveness Fix (`P3.1-ADMIN-01`):** Fixing the unindexed top sort + 3 correlated scalar subqueries in `GET /api/admin/products` reduced Admin Catalog load time from `>15000ms ETIMEOUT` down to `143ms`.
- **Bundle & Mobile Optimization Notes:** Dynamic route/section splitting (`OrdersProductionSection`, `StudioDesignerSection`, `CatalogCmsSection`, `StaffSecuritySection`) keeps admin bundle hydration modular; primary remaining mobile improvement opportunity is configuring a CDN (`PUBLIC_MEDIA_CDN_URL`) and moving local disk uploads onto managed object storage in production.

---

## 6. Prioritized Infrastructure Readiness Assessment (Not Activated)

| Priority | Capability / Component | Current Phase 3.1 Status | Required Production Action |
|---|---|---|---|
| **P0 (Critical for Launch)** | **SMS / Email OTP Transport (`OTP_PROVIDER`, `EMAIL_PROVIDER`)** | Unconfigured (`503`/challenge-only fail-closed; `ALLOW_DEV_OTP_CONSOLE=false`) | Provision `MSG91`/`Twilio` & `SMTP`/`Resend` adapters + secrets before customer launch. |
| **P0 (Critical for Launch)** | **Live Razorpay Settlement & Webhooks** | Unconfigured / Sandbox banner active | Configure live `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, and HTTPS webhook endpoint. |
| **P1 (High for Scale)** | **Persistent Media Storage & CDN (`MEDIA_PROVIDER`)** | `LOCAL_DISK` only (`storage/private`, `public/images/uploads`) | Implement cloud object storage (`S3`/`Cloudinary`) + `PUBLIC_MEDIA_CDN_URL` CSP origin so containers stay stateless. |
| **P1 (High for Operations)** | **Process Supervision, Backups & Maintenance Scheduler** | App script `npm run job:maintenance` ready (`ScheduledJobRuns`) | Wire recurring Linux scheduler/cron (`POST /api/internal/jobs/maintenance` with `CRON_JOB_SECRET`) & automated SQL backups. |
| **P2 (Optional Social Login)** | **Migration `007` & Google/Facebook OAuth** | Reviewed (`APPROVED FOR ISOLATED TEST DATABASE`); UI disabled cleanly | Run `007_oauth_external_logins.sql` on `BoutiqueStudioDB_Test`, then staging/prod + set `ENABLE_*_LOGIN=true` & OAuth keys. |
