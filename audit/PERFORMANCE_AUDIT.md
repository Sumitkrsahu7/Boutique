# Performance & Optimization Audit (`audit/PERFORMANCE_AUDIT.md`)

**Scope:** Next.js App Router rendering strategy, client bundle composition, React state/network waterfalls, image optimization, SQL Server query/index patterns, and caching boundaries.  
**Measurement Disclosure:** No live browser Lighthouse or Core Web Vitals (`LCP`, `INP`, `CLS`) trace was executed because the production server/database was not booted during this read-only audit; all findings below are derived from static code, bundle, SQL, and caching inspection.

---

## 1. Frontend Rendering & Bundle Architecture

### 1.1 Forced Dynamic Rendering Across All Public Pages (`AUD-037`, MEDIUM)
- **Evidence:** `src/app/layout.tsx:35` calls `await headers()` to read `x-boutique-locale`, and `src/app/(storefront)/[locale]/layout.tsx:13` plus storefront pages export `export const dynamic = "force-dynamic"`.
- **Impact:** Completely disables Next.js Full Route Cache and Static/ISR generation—even for largely static pages (`/faqs`, `/about-designer`, `/legal/[pageKey]`, `/custom-tailoring`, `/contact`), forcing server-side rendering and SQL queries on every single page load.
- **Recommendation:** Pass `locale` via `[locale]` route params for storefront routes instead of reading `headers()` in `RootLayout`, and convert semi-static pages to ISR (`revalidate = 300`) with tag invalidation.

### 1.2 Monolithic Client Components (`AUD-048`, LOW)
- **Evidence:** `src/frontend/features/account/CustomerAccountClient.tsx` (`1,801` lines) and `src/admin/modules/AdminPortalClient.tsx` (`1,492` lines) bundle all tabs synchronously in one `"use client"` chunk.
- **Impact:** Increases initial JS parse/hydration time on `/[locale]/account` and `/admin`, even when a user only inspects a single tab.
- **Recommendation:** Lazy-load individual tab panels via `next/dynamic` (`AdminPortalClient` already extracts 4 section files, which can be dynamically imported per active tab).

### 1.3 Client Waterfalls & Duplicate Fetching (`AUD-037`, MEDIUM)
- **Evidence:** `CustomerAccountClient.tsx:301-373` fires **7 parallel API requests** (`/api/v1/orders`, `/api/v1/account/measurements`, `/api/v1/design-requests`, `/api/v1/appointments`, `/api/v1/account/wishlist`, `/api/v1/notifications`, `/api/v1/account/profile`) on initial mount regardless of active tab, and re-runs all 7 requests via `loadAll()` after every single mutation (e.g., marking one notification read or toggling a wishlist item). It also duplicates the 7-fetch block between `loadAll` (`301-332`) and `useEffect` `init` (`334-373`).
- **Recommendation:** Fetch tab data lazily on tab activation (plus lightweight counts if needed), and refresh only the mutated resource after an action.

---

## 2. Backend & SQL Server Query Performance

### 2.1 Uncached Storefront Catalog & Product Queries (`AUD-037`, MEDIUM)
- **Evidence:** `src/database/repositories/storefront.repository.ts`:
  - `getCachedBusinessSettings` (`line 61`), `getCachedCategories` (`line 145`), `getCachedPublishedProductsShowcase` (`line 463`), `getCachedServices` (`line 472`), and `getCachedApprovedReviews` (`line 563`) use `unstable_cache`.
  - **Uncached high-traffic paths:** `listPublishedProducts` (`line 179`, used on `/collections`, `/collections/[slug]`, `/fabrics`, `/lookbook`, `/api/v1/products`, `/sitemap.xml`), `getPublishedProductBySlug` (`line 316`), `getPublishedContentPage` (`line 518`), and `listApprovedReviews` (`line 539`, called directly by `/reviews/page.tsx` and `/api/v1/reviews`).
  - **Broken cache invalidation:** `src/app/api/admin/cms/route.ts:107` calls `revalidateTag("content-pages", { expire: 0 })`, which does nothing because `getPublishedContentPage` has no `unstable_cache` wrapper.
- **Sequential Round Trips on Product Detail (`getPublishedProductBySlug`, `storefront.repository.ts:316-461`):** Runs `prodRes` -> `variantsRes` -> `imagesRes` -> `listPublishedProducts` (which itself runs `COUNT(*)` + `SELECT` with `OUTER APPLY` + 2 correlated subqueries) = **5 sequential SQL round trips** on every product page view. `variantsRes`, `imagesRes`, and `related` can run in `Promise.all(...)`.

### 2.2 Missing Pagination Across Admin & Customer Lists (`AUD-037`, MEDIUM)
- Unbounded / fixed-`TOP` queries without UI pagination:
  - `/api/admin/orders` supports `page`/`pageSize` in SQL, but `AdminPortalClient.tsx:279` hardcodes `page=1` with no Next/Prev controls.
  - `/api/admin/design-requests` (`TOP 50`), `/api/admin/appointments` (`TOP 60`), `/api/admin/products` (`TOP 80`), `/api/admin/customers` (`TOP 60`), `/api/admin/production` (`TOP 80`/`TOP 40`), `/api/admin/catalog-meta` (`TOP 30` coupons/reviews), `/api/admin/audit-logs` (`TOP 100`), `/api/admin/refunds` (unbounded), and `/api/v1/orders` (unbounded) lack cursor or page-based pagination.
- **Unbounded UI Page Buttons:** `CatalogBrowser.tsx:153` renders every page number `1..totalPages` without windowing.

### 2.3 Connection Pooling & Indexes (Positive + Minor Note)
- `src/database/connection/pool.ts` maintains a singleton `mssql.ConnectionPool` (`min: 2`, `max: 15`, `requestTimeout: 15000ms`), and migration `003_shared_rate_limits_and_indexes.sql` adds covering FK indexes on `OrderItems`, `Payments`, `PaymentTransactions`, `OrderStatusHistory`, `DesignAttachments`, `DesignComments`, `ProductImages`, `InventoryVariants`, and `StockMovements`.
- **Minor Bottleneck:** `authenticateStaffLogin` (`auth.repository.ts:277`) uses synchronous `crypto.scryptSync`, blocking the Node.js event loop for ~30–60ms per login attempt; switching to `util.promisify(crypto.scrypt)` avoids event-loop stalls under concurrent admin logins.
- **Image Decoding Bottleneck (`AUD-018`):** `savePublicProductImageVariants` (`storage.ts:156-170`) invokes `sharp(params.buffer)` 3 separate times instead of cloning one decoded pipeline.

---

## 3. Image Optimization & Fonts

- **Images:** Static catalog and editorial images are pre-converted WebP (`thumb`/`card`/`detail`) using `next/image` with responsive `sizes` and `priority` on hero/above-the-fold cards. `next.config.ts:33-36` enables `["image/avif", "image/webp"]` with `minimumCacheTTL: 3600`, **but lacks `images.remotePatterns`** (`AUD-048`), which will break `<Image>` if `S3`, `CLOUDINARY`, or `PUBLIC_MEDIA_CDN_URL` is activated.
- **Fonts:** `src/app/layout.tsx:6-26` uses `next/font/google` (`Cormorant_Garamond`, `DM_Sans`, `Noto_Sans_Devanagari` with `display: "swap"` and `preload: false` on Devanagari), conditionally adding Devanagari classes only for `/hi`. Good optimization.

---

## 4. Caching & Security Boundaries

- **Positive:** `/admin`, `/api/admin`, `/api/files/private`, and authenticated `/api/v1/{account,cart,checkout,orders,design-requests,appointments,payments,notifications}` receive `Cache-Control: private, no-store, max-age=0` from `src/proxy.ts:99-107`.
- **Gap (`AUD-027`):** `GET /api/v1/auth/me` (returns customer PII), `/api/v1/auth/otp/*`, `/api/v1/quotations/*`, `/api/v1/reviews`, and `/api/health` are **omitted** from `PRIVATE_NOINDEX_PREFIXES` and lack `Cache-Control: private, no-store, max-age=0`.

---

## 5. Core Web Vitals Assessment

- **LCP / INP / CLS:** **NOT MEASURED** (runtime Lighthouse/browser profiling was not executed in this read-only audit; `README.md:195` explicitly notes `LCP <= 2.5s`, `INP <= 200ms`, `CLS <= 0.1` are design targets, not field measurements).
- **Predicted Risk Factors from Code Inspection:**
  - *LCP risk:* `force-dynamic` + uncached 5-query waterfall on product detail pages increases TTFB.
  - *INP risk:* Large monolithic client hydration on `/account` (1,801 lines + 7 immediate fetches) and `/admin` (1,492 lines).
  - *CLS risk:* Well-mitigated via explicit `aspect-[3/4]` containers on product images and `next/font` `display: "swap"`.
