# SEO & Search Visibility Audit (`audit/SEO_AUDIT.md`)

**Scope:** `src/app/robots.ts`, `src/app/sitemap.ts`, `src/app/layout.tsx`, `src/app/(storefront)/[locale]/layout.tsx`, all `19` localized storefront pages, `src/shared/utils/seo.ts`, and `src/frontend/lib/storefront-data.ts`.

---

## 1. Technical SEO, Crawling & Indexing

### 1.1 `sitemap.xml` Truncation & Missing Alternates (`AUD-038`, MEDIUM)
- **Evidence:** `src/app/sitemap.ts:46` calls `listPublishedProducts({ page: 1, pageSize: 24 })`.
- **Impact:** Once the boutique publishes more than 24 products, product #25+ is **silently omitted from `sitemap.xml`**. Additionally, `sitemap.ts:35-64` omits `lastModified` (though `UpdatedAtUtc` exists in SQL) and omits `alternates.languages` (`en-IN`, `hi-IN`) in XML sitemap entries.

### 1.2 `robots.txt` & `X-Robots-Tag` Gaps (`AUD-038`, MEDIUM)
- **Evidence:** `src/app/robots.ts:13-22` disallows `/admin`, `/api`, `/en/account`, `/hi/account`, `/en/cart`, `/hi/cart`, `/en/checkout`, `/hi/checkout`, **but omits `/en/auth` and `/hi/auth`**.
- **Middleware (`src/proxy.ts:99-105`):** Sets `X-Robots-Tag: noindex, nofollow` on `/admin`, private APIs, `/account`, `/cart`, and `/checkout`, **but omits `/auth/login`** (which only sets HTML `<meta name="robots">` via `auth/login/page.tsx:18`).

---

## 2. Metadata, Canonicals & Bilingual `hreflang` (`/en/*` & `/hi/*`)

### 2.1 Inherited Homepage Canonical Bug (`AUD-038`, MEDIUM)
- **Evidence:** `src/app/(storefront)/[locale]/layout.tsx:41` sets:
  ```ts
  alternates: formatPageMetadataAlternates(baseUrl, "", locale)
  ```
- **Impact:** Any child page that does not define its own `alternates` inherits the layout's homepage canonical and hreflang! Verified affected pages:
  - `src/app/(storefront)/[locale]/account/page.tsx` -> canonical points to `/{locale}` (homepage)
  - `src/app/(storefront)/[locale]/auth/login/page.tsx` -> canonical points to `/{locale}`
  - `src/app/(storefront)/[locale]/checkout/page.tsx` -> canonical points to `/{locale}`
- **Positive:** Public pages that call `formatPageMetadataAlternates(baseUrl, pathSuffix, locale)` (`collections`, `collections/[slug]`, `fabrics`, `products/[slug]`, `custom-tailoring`, `custom-design-studio`, `alterations-repairs`, `appointments`, `about-designer`, `lookbook`, `reviews`, `contact`, `faqs`, `legal/[pageKey]`) generate reciprocal `en-IN` and `hi-IN` `hreflang` links and matching per-locale canonicals.

### 2.2 Missing `metadataBase`, Descriptions, Open Graph & Unused CMS SEO Columns (`AUD-038`, `AUD-047`)
- **Missing `metadataBase` & Default OG Image:** `[locale]/layout.tsx:28-47` lacks `metadataBase` and `openGraph.images` / `twitter` metadata.
- **Missing Page `description` & `openGraph`:** `collections`, `collections/[slug]`, `fabrics`, `lookbook`, `about-designer`, `reviews`, `custom-tailoring`, `custom-design-studio`, `alterations-repairs`, `appointments`, `contact`, `faqs`, and `legal/[pageKey]` set `title` and `alternates`, **but omit `description` and per-page `openGraph` metadata** (falling back to the generic layout description).
- **Product OG Missing (`products/[slug]/page.tsx:19-42`):** Sets `title`, `description`, and `alternates`, but omits `openGraph` (`images`, `title`, `description`).
- **Unused DB SEO Fields (`AUD-047`, LOW):** `getPublishedContentPage` (`storefront.repository.ts:526-529`) fetches `SeoTitleEn`, `SeoTitleHi`, `SeoDescriptionEn`, `SeoDescriptionHi`, yet `about-designer/page.tsx`, `faqs/page.tsx`, and `legal/[pageKey]/page.tsx` ignore those fields in `generateMetadata`.

---

## 3. Structured Data (JSON-LD) & Local New Delhi SEO

- **Security (Positive):** `serializeJsonLd` (`src/shared/utils/seo.ts:5-12`) escapes `<`, `>`, `&`, `\u2028`, `\u2029` to prevent `</script>` breakout.
- **Gaps (`AUD-047`, LOW):**
  1. **Product Schema (`products/[slug]/page.tsx:68-83`):** Uses `variants[0]` price rather than `AggregateOffer` or lowest variant price (can diverge from `ProductCard`'s `minDiscountPrice`), and omits `BreadcrumbList` schema despite rendering visible breadcrumbs on lines 93–105.
  2. **LocalBusiness (`ClothingStore`) Schema (`src/frontend/lib/storefront-data.ts:48-71`):** Well-suited for a New Delhi boutique (`addressLocality: "New Delhi"`, `addressRegion: "DL"`, `addressCountry: "IN"`, `currenciesAccepted: "INR"`), **but omits** `image`, `logo`, `openingHoursSpecification` (though `dbo.BusinessHours` exists in DB), and `sameAs` (though `SocialLinksJson` exists in `dbo.BusinessSettings`).
  3. **Bilingual Local Signals:** `page.tsx:392` renders `settings.city` (`"New Delhi, India"`) untranslated in Hindi mode despite `004_unicode_bilingual_columns.sql` adding `CityHi`.
