# PHASE 3C — MODERN CUSTOMER WEBSITE FEATURES & CLASSIFICATION

**Branch:** `feature/phase-3-ui-auth-demo` (based on `origin/main` `a3106f6`)
**Business Positioning:** Bespoke women's fashion boutique, bridal couture & custom tailoring atelier (`IN_STORE_PICKUP` only in New Delhi, INR paise pricing, English + Hindi bilingual). Feature recommendations below intentionally avoid noisy mass-marketplace gimmicks and focus on luxury conversion, measurement confidence, and concierge service.

---

## Classification Legend

1. **`Already implemented and working`**
2. **`Partially implemented`**
3. **`Missing`**
4. **`Not suitable for this business`**
5. **`Requires external provider configuration`**

---

## 5.1 Homepage & Discovery

| Feature | Classification | Code Evidence | Business Value | User Experience | Backend / Security Requirements | Complexity |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Premium Editorial Hero & Primary/Secondary CTAs** | **Already implemented and working** | `src/app/(storefront)/[locale]/page.tsx` | High | Immediately communicates New Delhi bridal couture, custom tailoring & appointments above the fold | Cached `BusinessSettings` & categories | Low |
| **Featured Collections, Bridal Showcase & Category Pills** | **Already implemented and working** | `page.tsx`, `CatalogBrowser.tsx:64-95` | High | Curated category hierarchy + editorial cards | Parameterized SQL + `unstable_cache` | Low |
| **Brand Story & Atelier Heritage Showcase** | **Already implemented and working** | `about-designer/page.tsx`, `page.tsx` | High (luxury trust) | CMS-driven `about-designer` with bilingual copy & SEO metadata | `ContentPages` (`about-designer`) | Low |
| **Customer Testimonials & Verified Badges** | **Partially implemented** | `page.tsx`, `reviews/page.tsx`, `api/v1/reviews/route.ts` | High (social proof) | Public testimonials render, but `reviews/page.tsx:26` bypasses cache, stars lack `aria-label`, and `api/v1/reviews/route.ts:59` has an `oi.ProductId` column bug for product reviews | Fix `ProductVariantId` join in `api/v1/reviews/route.ts` + use `getCachedApprovedReviews` | Low |
| **Trust Indicators (In-Store Pickup, Genuine Tax, Tailoring Steps)** | **Partially implemented** | `StorefrontHeaderClient.tsx:80-82`, `page.tsx:390` | High | Pickup banner is prominent; `01`–`04` step numbers fail WCAG contrast (`2.68:1`), and `contact`/`footer` phone & email lack `tel:`/`mailto:` | Contrast token fix (`#7A5C28`), semantic links | Low |
| **New Arrivals / Best Sellers / Curated Occasion Sections** | **Partially implemented** | `storefront.repository.ts` supports `sort=newest` & `isFeatured`; homepage shows featured/bridal/fabrics only | Medium–High | Easy addition of New Arrivals shelf or Lookbook occasion tabs | Uses existing `CreatedAtUtc` & `IsFeatured` | Low |
| **Recently Viewed Products** | **Missing** | No tracking on `products/[slug]` | Medium | Helps return shoppers compare 2–3 bridal lehengas/sarees without losing place | Pure `localStorage` client shelf (zero PII / backend risk) | Low |
| **Newsletter Subscription** | **Requires external provider configuration** | No newsletter table or `EMAIL_PROVIDER` HTTP adapter (`status.ts:70-80`) | Medium (launch/trunk-show invites) | Clean email signup strip in footer would capture high-intent bridal leads | Needs `NewsletterSubscribers` table + double opt-in via `EMAIL_PROVIDER` (`RESEND`/`SMTP`) + DPDP consent | Medium |
| **Personalized Recommendations / Marketplace "Trending" Counters / Urgency Timers** | **Not suitable for this business** | High-touch couture atelier; bespoke orders take days/weeks | Low–Negative | Countdown timers & aggressive algorithmic feeds cheapen bridal luxury brand equity | Avoids dark patterns & tracking overhead | N/A |
| **Social Media Integration (WhatsApp Concierge & Instagram Link)** | **Missing / Partial** | `BusinessSettings.whatsAppNumber` & `SocialLinksJson` exist in DB (`001_seed_core_data.sql:108-132`), not rendered on `/contact` or footer | High (Indian bridal concierge habit) | Direct click-to-WhatsApp concierge button & curated Instagram link build immediate trust | Render strictly sanitized `https://` / `https://wa.me/...` URLs via `isSafeHttpUrl` | Low |

---

## 5.2 Product Discovery & Detail Page (PDP)

| Feature | Classification | Code Evidence | Business Value | User Experience | Backend / Security Requirements | Complexity |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Search, Category Filter & Sort** | **Partially implemented** | `CatalogBrowser.tsx:98-133`, `storefront.repository.ts:180-231` | High | Keyword search & 4 sorts work cleanly via URL params, but sort dropdown doesn't auto-submit and there is no `Clear Filters` button | Safe `LIKE` wildcard escaping (`sql-like.ts`) already active | Low |
| **Search Autocomplete / Typeahead Suggestions & Recent Searches** | **Missing** | SSR search submit only (`CatalogBrowser.tsx:98`) | Medium | Instant product/category dropdown speeds up SKU/garment lookup | Debounced `GET /api/v1/products?q=...&pageSize=6` + `localStorage` recent queries | Medium |
| **Price, Fabric Type, Availability & Customizable Filters** | **Partially implemented** | `api/v1/products/route.ts:33-59` accepts `minPrice`, `maxPrice`, `type`; UI (`CatalogBrowser.tsx`) omits all filter controls | High (bridal budgets vary ₹15k–₹2L+) | Expose price brackets, "In Stock Only", and "Customizable" filters cleanly in `CatalogBrowser` | Backend query params mostly ready; add safe `inStock` / `customizable` filter flags | Low–Med |
| **Product Image Gallery** | **Already implemented and working** | `ProductGalleryClient.tsx:20-78` | High | Responsive WebP `thumb`/`card`/`detail` switcher with keyboard & `aria-pressed` | Pre-processed `sharp` images | Low |
| **Image Zoom / High-Res Embroidery Lightbox** | **Missing** | `ProductGalleryClient.tsx:32-40` | **High** (zardozi/gota-patti detail inspection) | Tap/click primary image to open full-screen accessible zoom lightbox | Zero backend risk (uses `detailUrl`) | Low–Med |
| **Variants, Colors, Sizes & Live Stock Availability** | **Already implemented and working** | `ProductPurchaseBox.tsx:207-241` | High | Swatches with hex dot + SKU + remaining meters/pieces | Live `InventoryVariants.AvailableQuantity` | Low |
| **Meter-Based Fabric Stepper & Direct Yardage Entry** | **Partially implemented** | `ProductPurchaseBox.tsx:243-277` (`+/-` `0.25m` step only) | High | Adding direct numeric input (validated to `minOrderQuantity`/`stepQuantity`) speeds up selecting `6.5m` bridal lengths | Backend validates `StepQuantity` & `MinOrderQuantity` strictly | Low |
| **Interactive Size Guide & Measurement Chart** | **Missing** | Absent on `products/[slug]/page.tsx` & `ProductPurchaseBox.tsx` | **High** | Modal/accordion with standard Indian garment measurements (XS–XXL + custom fit link) reduces sizing uncertainty | Pure frontend/CMS reference table | Low |
| **Product-Scoped Reviews on PDP** | **Partially implemented** | `dbo.Reviews.ProductId` & `api/v1/reviews` support product reviews, but PDP does not display them (and `api/v1/reviews/route.ts:59` has a column bug) | Medium–High | Showing moderated product reviews below PDP specs boosts buyer confidence | Fix `ProductVariantId` join in `api/v1/reviews`, query approved reviews in `getPublishedProductBySlug` | Low |
| **Share Product (Web Share / Copy Link)** | **Missing** | No share button on PDP | Low–Med | Helpful for brides sharing lehengas with family over WhatsApp | `navigator.share` / clipboard copy of canonical URL | Low |
| **Wishlist Save** | **Partially implemented** | `ProductPurchaseBox.tsx:138-178`, `CustomerAccountClient.tsx:1664-1707` | Medium | Works for signed-in clients; PDP toggle lacks initial active heart state and `busy` double-click guard | Transactional `UPDLOCK, HOLDLOCK` toggle | Low |
| **Product Comparison Table / Looping Video Reels** | **Not suitable for this business** | Bespoke couture isn't spec-compared like electronics; video hosting needs external CDN | Low | Comparison specs add clutter; focus on detail gallery zoom + lookbook instead | Avoids media bandwidth bloat | N/A |

---

## 5.3 Cart & Checkout

| Feature | Classification | Code Evidence | Business Value | User Experience | Backend / Security Requirements | Complexity |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Guest Cart Persistence (Before Login)** | **Missing** | `CartCheckoutClient.tsx:285-301`, `api/v1/cart/route.ts` | **High** (reduces PDP bounce) | Guests clicking `Add to Bag` hit a `401` blocker; `localStorage` draft bag auto-synced post-OTP keeps flow seamless | Re-validate variants, stock & DB prices upon server sync (never trust client price) | Medium |
| **In-Cart Quantity Editing (`+/-`)** | **Missing** | `CartCheckoutClient.tsx:390-441` (Remove only) | **High** | Users can adjust bag quantity without returning to PDP | `POST /api/v1/cart` already supports transactional `MERGE` upsert | Low |
| **Attach Measurement Profile at Checkout** | **Missing** | `CheckoutCartSchema.measurementProfileId` (`commerce.ts:115`) wired on API, omitted in `CartCheckoutClient.tsx` | High | Lets customers link saved blouse/lehenga measurements to customizable bag orders at checkout | Ownership check (`MEASUREMENT_FORBIDDEN`) already enforced server-side | Low |
| **Coupon, Discount, GST Breakdown & In-Store Pickup Totals** | **Already implemented and working** | `CartCheckoutClient.tsx:461-546`, `commerce.repository.ts` | Critical | Clear INR subtotal, discount, CGST/SGST (`INCLUSIVE`/`EXCLUSIVE`), advance vs pickup balance | Integer-paise `money.ts` math + SQL `CHECK` constraints | Complete |
| **Payment Retry & Failed Payment Recovery** | **Partially implemented** | `CustomerAccountClient.tsx:969-988` allows paying pending balance; `CartCheckoutClient.tsx:311-355` lacks inline Retry button after Razorpay modal dismissal | High | Adding inline `"Retry Payment"` on the `createdOrder` summary saves navigating away to `/account` | Uses existing idempotent `POST /api/v1/payments/create-order` | Low |
| **Razorpay Gateway Integration (Live Payments)** | **Requires external provider configuration** | `razorpay-browser.ts`, `api/v1/payments/**`, `webhooks/razorpay/route.ts` | Critical | Gracefully reports `UNCONFIGURED` in dev while preserving `AWAITING_ADVANCE` orders | Requires `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID` | Config |
| **Shipping Addresses / Courier Estimates / COD** | **Not suitable for this business** | `CK_Ord_Fulfill CHECK (FulfillmentMethod = 'IN_STORE_PICKUP')` | N/A | Explicitly prohibited by in-store pickup model & advance-payment policy | Enforced in DB & schemas | N/A |

---

## 5.4 Customer Account Experience

| Feature | Classification | Code Evidence | Business Value | User Experience | Backend / Security Requirements | Complexity |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Order History, Tracking & Self-Cancellation** | **Partially implemented** | `CustomerAccountClient.tsx:916-1101`, `api/v1/orders/**` | High | Timeline, pickup ref/code & cancel work; **hides `selectedOrder.payments` + Subtotal/Discount/Tax breakdown**, renders raw enums in Hindi, lacks pagination & `try/catch` in `inspectOrder` | Data already returned by `getCustomerOrderDetail`; fix UI rendering & i18n | Low |
| **Measurement Book (Create, Edit, Version History, Confirm)** | **Partially implemented** | `CustomerAccountClient.tsx:1103-1348`, `api/v1/account/measurements/**` | Critical | Create, view versions & customer-confirm work; **Edit UI missing** even though `PATCH /api/v1/account/measurements/[id]` exists | Wire Edit form to `PATCH` endpoint with `try/catch` | Low |
| **Appointments, Wishlist & Notifications Tabs** | **Partially implemented** | `CustomerAccountClient.tsx:1600-1742` | High | Core actions work cleanly, **missing loading skeletons (empty box flashes)**, `try/catch` error banners, and appointment reschedule flow | Wrap fetches cleanly; add optional reschedule modal | Low–Med |
| **Printable / Downloadable GST Invoice (PDF/Print)** | **Missing** | `DigitalReceiptNumber` shown as string only (`:954,:1026`) | High | Bridal/couture shoppers expect a downloadable receipt & GST breakup | Read-only formatted print/invoice view from persisted order rows | Medium |
| **Profile Settings & Account Recovery / Deletion** | **Partially implemented** | `CustomerAccountClient.tsx:1744-1905`, `api/v1/account/profile/route.ts` | High | DPDP JSON export & 2-step deactivation `alertdialog` work; **cannot add/verify Email or Mobile post-signup, view active sessions, or link OAuth** | Requires profile contact-verification & `Sessions` list endpoints | Medium |
| **Multi-Address Book (`CustomerAddresses`)** | **Not suitable for this business** | Strictly `IN_STORE_PICKUP` (`001_initial_schema.sql:606`) | N/A | No shipping addresses exist or apply | Schema intentionally excludes shipping | N/A |

---

## 5.5 Customer Engagement & Notifications

| Feature | Classification | Code Evidence | Business Value | User Experience | Backend / Security Requirements | Complexity |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **In-App Notifications & Delivery Preference Toggles** | **Already implemented and working** | `CustomerAccountClient.tsx:1709-1742`, `api/v1/notifications/route.ts` | Medium | Clients toggle email/SMS/WhatsApp opt-ins and mark in-app alerts read | Scoped `TOP 30` DB notifications | Low |
| **Live Email / SMS / WhatsApp Transactional Alerts** (OTP, Quotes, Pickup Code, Appointment Reminders) | **Requires external provider configuration** | `src/backend/integrations/notifications.ts:7-106`, `status.ts:59-103` | **Critical** | Adapters honestly log `Status = 'UNCONFIGURED'` / `NOT_IMPLEMENTED`; **zero fake delivery claims** | Implement HTTP clients for `MSG91`/`TWILIO`, `RESEND`/`SMTP`, and `META_CLOUD` + wire env secrets | Medium (external accounts) |
| **Back-in-Stock Alerts & Newsletter** | **Missing** (+ requires Email/WhatsApp provider) | Not present | Medium | Useful for handloom brocades & ready-to-wear sarees restocks | New subscription table + notification job hook | Medium |
| **Abandoned Cart Reminders, Points Loyalty & Referral Coupons** | **Not suitable for this business** (or deferred) | Not present (`Coupons` covers bespoke promo campaigns) | Low | Automated discount blasts clash with bespoke bridal positioning; `Coupons` already handles private clienteling codes | N/A | N/A |

---

## 5.6 Boutique-Specific Differentiators

| Feature | Classification | Code Evidence | Business Value | User Experience | Backend / Security Requirements | Complexity |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Custom Design Requests + Private Inspiration Uploads** | **Partially implemented** | `DesignStudioClient.tsx`, `api/v1/design-requests/**` | Critical | Step-by-step intake & private file upload work; missing `sessionStorage` draft persistence pre-login, `min={today}` on event date, & post-submit upload in `/account` | Private disk/cloud storage via `/api/files/private/[id]` | Low–Med |
| **Versioned Quotations (Approve, Request Revision, Decline)** | **Already implemented and working** | `CustomerAccountClient.tsx:1438-1550`, `api/v1/quotations/[id]/decision/route.ts` | Critical | Clear quote breakdown + non-refundable advance acknowledgment + auto-order conversion | Transactional locking & `UX_Orders_QuotationId` | Complete |
| **In-Store & Video Studio Consultations** | **Partially implemented** | `AppointmentBookingClient.tsx`, `api/v1/appointments/route.ts` | High | Real-time IST capacity & conflict recovery work; add `?serviceId=` deep links, `.ics` calendar export, & `try/catch` slot-load error UI | `sp_BookAppointmentSlot` locks intact | Low |
| **Pickup Code Verification & Tailoring Production Progress** | **Already implemented and working** | `OrdersProductionSection.tsx`, `CustomerAccountClient.tsx:933-1055`, `api/admin/pickup/verify` | Critical | Tracks stage history (`CUTTING` -> `STITCHING` -> `FINISHING` -> `READY_FOR_PICKUP`) & 6-digit pickup handover code | Strict `TAILOR` scoping & advance payment gates | Complete |
| **Dedicated Alterations Portal Flow** | **Partially implemented** | `alterations-repairs/page.tsx` + bookings/studio | Medium | Dedicated showcase exists; linking service cards directly to `/appointments?serviceId=...` closes the funnel | Read-only deep link | Low |

---

## Summary Recommendations Roadmap
1. **Immediate High-ROI Fixes (Stage 3, zero external vendors needed):** PDP `Add to Bag` error catch, `/cart` quantity stepper, `/checkout` `MeasurementProfileId` selector + Retry Payment, `/account` Edit Measurement & Studio file upload, `api/v1/reviews` `ProductVariantId` SQL fix + PDP reviews display, WCAG 2.2 AA contrast/focus/label fixes, Hindi enum localization, Click-to-WhatsApp concierge link, and `[locale]/not-found.tsx`.
2. **Immediate Auth & Demo Priorities (Stages 4–5):** Unified Customer OTP flow + persistent secondary email, `007_oauth_external_logins.sql` + Google OIDC/PKCE + honest Social Login UX, and reversible `DEMO_PHASE3_` seed/verify/cleanup suite.
3. **External-Provider-Gated (Deferred Pending User Credentials):** Live `MSG91`/`TWILIO` SMS OTP, `RESEND`/`SMTP` transactional email, `META_CLOUD` WhatsApp alerts, `RAZORPAY_*` live checkout/webhooks, `FACEBOOK_*` OAuth (recommended after Google OAuth & Meta review), and `S3`/`CLOUDINARY` persistent media storage.
