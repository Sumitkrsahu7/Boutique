# UI/UX, Responsive Design & WCAG 2.2 AA Accessibility Audit (`audit/UI_UX_ACCESSIBILITY_AUDIT.md`)

**Scope:** Storefront (`src/app/(storefront)/[locale]/**`, `src/frontend/**`) and Admin Portal (`src/app/(admin)/**`, `src/admin/**`).  
**Evaluation Basis:** Complete static code inspection of JSX/TSX, Tailwind CSS classes, responsive breakpoints, ARIA/HTML semantics, and state/error flows. *(Live multi-viewport browser rendering and screen-reader traversal were not executed because the server/DB were not booted in this read-only audit.)*

---

## 1. Visual Consistency & Brand Experience

- **Strengths:** Cohesive luxury editorial palette (`#FAF7F0` ivory, `#651E35` deep burgundy, `#B89A62` champagne gold, `#292525` charcoal, `#F2E9DC` sand), pairing `Cormorant Garamond` serif headings with `DM Sans` body and `Noto Sans Devanagari` for Hindi.
- **Visual & Polish Defects (`AUD-036`, `AUD-046`):**
  1. **Non-interactive Product Gallery (`products/[slug]/page.tsx:119-136`):** Secondary product thumbnails render as static `<div>` cards—clicking them does not switch the primary detail photo.
  2. **Hardcoded / Mixed-Language Text in Hindi Mode:**
     - `src/app/(storefront)/[locale]/page.tsx:324` hardcodes `"Bespoke Atelier"` in English, and `line 392` renders untranslated `settings.city` (`"New Delhi, India"`).
     - `DesignStudioClient.tsx:589` checks `mp.Unit === "IN"`, whereas `CustomerAccountClient.tsx:75,1063` and `commerce.ts:6` use `"INCH"`, showing `"cm"`/`"सेमी"` for inch profiles.
     - `CustomerAccountClient.tsx` renders raw uppercase database enums (`AWAITING_ADVANCE`, `READY_FOR_PICKUP`, etc.) untranslated in Hindi.
  3. **Admin UX Friction:**
     - `OrdersProductionSection.tsx:159-160`: Clicking `Update` without changing the status dropdown silently does nothing.
     - `AdminPortalClient.tsx:983`: `setAdjVariantId(Number(e.target.value))` sets `0` instead of `""` when clearing selection.
     - `AdminPortalClient.tsx:398` + `appointments/route.ts:49`: `COALESCE(@MeetingUrl, MeetingJoinUrl)` makes it impossible to clear a previously saved meeting link.

---

## 2. Error, Loading, Empty & Navigation States (`AUD-036`)

1. **Missing App Router Boundaries:** Zero `loading.tsx`, `error.tsx`, `global-error.tsx`, or custom `not-found.tsx` files exist in `src/app/`. Unhandled server/DB errors break out of the bilingual `StorefrontShell`.
2. **Stale Tab State on Client Navigation:** `CustomerAccountClient.tsx:270` initializes `useState<TabKey>(validTab(initialTab))` without syncing `initialTab` changes. Clicking the Header Wishlist icon (`/[locale]/account?tab=wishlist`) while already on `/[locale]/account` fails to switch to the Wishlist tab.
3. **Premature Empty State & Uncaught `fetch` Errors:**
   - `CustomerAccountClient.tsx:334-373` has no initial loading state (`orders`, `appointments`, `wishlist` flash `"empty"` messages while the 7 fetches are in flight).
   - `ProductPurchaseBox.tsx:93-167`, `CustomerAccountClient.tsx:375-379,542-569,664-701,765-780`, `AdminPortalClient.tsx:270-511`, and all 4 admin section components omit `try/catch` blocks or `!res.ok` checks on multiple mutations and loads.
   - `handleDeactivateAccount` (`CustomerAccountClient.tsx:765-774`) executes `DELETE /api/v1/account/profile` immediately with **no confirmation dialog**.

---

## 3. Responsive Design Assessment (`320px` – `1920px`)

- **Mobile Header (`StorefrontHeaderClient.tsx:73-150`):** Uses responsive spacing, `min-h-11` (`44px`) touch targets on hamburger, account, wishlist, and cart buttons, and switches to the desktop nav at `xl:` (`1280px`) to prevent link wrapping.
- **Responsive Watchouts (Code-Verified):**
  - **Pagination Wrapping (`CatalogBrowser.tsx:152`):** Missing `flex-wrap`; with many catalog pages (`AUD-048`), page buttons will overflow horizontally on `320px`–`430px` viewports.
  - **Admin Tables (`OrdersProductionSection.tsx`, `AdminPortalClient.tsx`):** Wide operational tables rely on `overflow-x-auto` containers; verify horizontal scroll containment and sticky action columns on `320px`–`768px` viewports during live browser QA.

---

## 4. WCAG 2.2 AA Accessibility Audit (`AUD-039`, `AUD-049`)

| Criterion | Status | Verified Defect & Location |
|---|---|---|
| **1.4.3 Contrast (Minimum)** | **FAIL** | `page.tsx:376` (`01`–`04` step numbers): `text-[#B89A62]` on `bg-white` (~2.53:1 contrast ratio). `ProductCard.tsx:81` & `ProductPurchaseBox.tsx:178`: `text-[#292525]/50` strikethrough price (~3.8–4.0:1). |
| **1.3.1 / 3.3.2 Form Labels & Errors** | **FAIL** | `CatalogBrowser.tsx:97-103` search input has only `placeholder` (no `<label>` or `aria-label`). Numerous inputs/selects in `AdminPortalClient.tsx:882-1168`, `CatalogCmsSection.tsx`, `StaffSecuritySection.tsx`, `OrdersProductionSection.tsx` lack `<label>`/`aria-label`. `CustomerAccountClient.tsx:1120-1158` error alerts lack `aria-describedby`. |
| **2.4.3 / 2.1.2 Mobile Drawer Focus** | **FAIL** | `StorefrontHeaderClient.tsx:152-206` supports `Escape` close, but does **not** move focus into the drawer on open, trap `Tab` focus, dismiss on backdrop click, or restore focus to the menu button on close. |
| **4.1.2 Tabs & Nav Semantics** | **FAIL** | `StorefrontHeaderClient.tsx:103-110` & `CatalogBrowser.tsx:159-170` omit `aria-current="page"`. `CustomerAccountClient.tsx:795-816` & `AdminPortalClient.tsx:602-645` render tab buttons inside `<nav>` without `role="tablist"`/`role="tab"`/`aria-selected`. |
| **1.3.1 Tables** | **FAIL** | Admin tables (`OrdersProductionSection.tsx`, `CatalogCmsSection.tsx`, `AdminPortalClient.tsx`) omit `<caption>` and `scope="col"` on `<th>`. |
| **2.4.1 / 3.1.1 Landmarks & Links** | **PARTIAL** | Skip link exists (`StorefrontShell.tsx:33`), `<main>` lacks `tabIndex={-1}`; `RootLayout` sets `<html lang={locale}>` dynamically, defaulting to `"en"` on `/admin` (`AUD-049`). Phone & email in `StorefrontShell.tsx:64,68` and `contact/page.tsx:54,58` are plain `<span>`s instead of `tel:`/`mailto:` links. |

---

## 5. Customer Trust Signals

- **Strengths:** Prominent "In-Store Pickup Only" banner (`StorefrontHeaderClient.tsx:69-71`), transparent advance/balance breakdown in `CartCheckoutClient.tsx`, and verified-purchase flagging on reviews.
- **Trust Reducers:**
  - Seeded placeholder brand/contact strings (`Atelier [Brand Name]`, `+91-00000-00000`, `concierge@example-boutique.in`) must be replaced in `BusinessSettings` prior to launch.
  - Silent UI failures on Add-to-Bag, Wishlist, and Account actions (`AUD-036`), unconfirmed account deactivation (`AUD-036`), and raw uppercase order statuses in Hindi (`AUD-046`) erode polish and clarity.
  - `Reviews` `VerifiedPurchase` (`src/app/api/v1/reviews/route.ts:30-44`) marks a product review as a verified purchase if the customer has *any* completed order on the platform, even for a different product (`AUD-043`).
