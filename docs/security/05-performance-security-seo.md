# Milestone 1 — Performance Budgets, Security Checklist, SEO & Integrations

## 1. Measurable Performance Budgets & Engineering Rules

### Core Web Vitals & Technical Targets
| Metric | Target | Enforcement Strategy |
|---|---|---|
| **LCP (Largest Contentful Paint)** | `<= 2.5 s` | SSR/RSC HTML first; priority preload ONLY for hero LCP image (`fetchPriority="high"`); zero render-blocking fonts/scripts. |
| **INP (Interaction to Next Paint)** | `<= 200 ms` | Server Components default; Client Components only at leaf interactive controls; zero heavy global state; CSS transitions on `transform`/`opacity` only. |
| **CLS (Cumulative Layout Shift)** | `<= 0.1` | Fixed aspect ratios & `width`/`height` on every image/skeleton; `font-display: swap` with size-adjusted fallback; no dynamically pushed announcement bars. |
| **Public Initial JS Bundle** | `< 140 KB` gzipped target | Separate `/admin` route group & charts; dynamic import Design Studio uploader & Razorpay script only on interaction/checkout. |
| **Catalogue Card Image Weight** | `< 45 KB` (WebP/AVIF) | `sharp` generates `thumb` (`320px`), `card` (`640px`), `detail` (`1280px`) variants; never serve 5–20 MB originals. |
| **Database & API P95 Latency** | `< 120 ms` (local SQL Server) | Covering nonclustered indexes; `SELECT` explicit columns (no `SELECT *`); server-side pagination; SQL Server Query Store monitoring; connection pooling (`max: 15`, `requestTimeout: 15000ms`). |

### Caching Boundary Matrix
| Data Category | Caching Rule | Invalidation |
|---|---|---|
| Homepage CMS, Categories, Public Services, Public Catalogue | Short-lived server cache (`revalidateTag`) + CDN static asset caching | Invalidated automatically when Admin updates products, prices, categories, or CMS. |
| Stock Availability at Checkout | **NEVER trust cached stock** | Rechecked atomically inside SQL Server `UPDLOCK/HOLDLOCK` transaction on checkout. |
| Customer Profile, Measurements, Design Requests, Quotations, Payments, Orders, `/admin/**` | **NEVER publicly cached** (`Cache-Control: private, no-store`) | Direct authenticated DB reads only. |

---

## 2. OWASP Security Checklist

| Domain | Mandatory Control |
|---|---|
| **SQL Injection** | 100% parameterized `mssql` inputs (`.input('param', sql.NVarChar(...), val)`); zero string concatenation in queries; zero dynamic SQL unless strictly allowlisted column sorting. |
| **Authentication & OTP** | Cryptographic random 6-digit OTP (`crypto.randomInt`), HMAC-SHA256 hashed in DB, 5-minute TTL, max 5 attempts, 60s resend cooldown, IP + identifier rate limit. Staff passwords hashed with `crypto.scrypt` / Argon2id; TOTP MFA for privileged staff. Never log OTPs. |
| **Sessions** | 32-byte CSPRNG opaque token, SHA-256 hashed in `dbo.Sessions`, `HttpOnly`, `SameSite=Lax`, `Secure` (prod), instant server-side revocation & idle/absolute expiry. |
| **Authorization & IDOR** | Every customer endpoint filters strictly by `CustomerProfileId` derived from verified session — never from query/body IDs. Every admin endpoint checks RBAC permission + staff MFA status. |
| **File Upload Security** | Max size (10 MB), extension + magic-byte allowlist (`JPEG`, `PNG`, `WEBP`, `PDF`), filename sanitization + UUID storage key, stored outside `public/`, served only via auth-checked `/api/files/private/[id]`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox` for attachments. |
| **Payment Security** | Server-side Razorpay order creation using integer-paise calculation; HMAC-SHA256 payment & webhook signature verification (`crypto.timingSafeEqual`); `IdempotencyKey` + unique `GatewayPaymentId` + unique `ExternalEventId`; zero raw card data storage. |
| **HTTP Security Headers** | Strict `Content-Security-Policy` (allowing only Razorpay checkout & configured media CDN), `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Strict-Transport-Security` (HTTPS prod). |
| **Error Handling** | Never return SQL Server error messages, stack traces, or table/column names to HTTP clients; log correlated error internally (`CorrelationId`). |
| **Privacy & DPDP Compliance** | Explicit registration consent timestamp (`ConsentAcceptedAtUtc`), customer data view/export, measurement deletion/anonymization request workflow, retention schedules. |

---

## 3. Accessibility (WCAG 2.2 AA) & Bilingual Typography

- **Design Tokens:** Warm ivory `#FAF7F0`, Champagne cream `#F2E9DC`, Antique gold `#B89A62` (decorative accents & borders — dark charcoal `#292525` or burgundy `#651E35` for body text to preserve `>= 4.5:1` contrast!).
- **Fonts (`next/font/google` self-hosted at build time):** `Cormorant Garamond` (headings) + `DM Sans` (body) + `Noto Sans Devanagari` (Hindi Devanagari script, loaded only when `locale === 'hi'` or Devanagari subset).
- **Controls:** Semantic landmarks (`<header>`, `<nav>`, `<main>`, `<footer>`), skip-to-content link, `44x44px` mobile touch targets, focus-visible rings, accessible modal/drawer focus traps, `prefers-reduced-motion` honored globally.

---

## 4. SEO & Discoverability Architecture

- Bilingual URLs (`/en/...`, `/hi/...`) with `<link rel="canonical">` and `<link rel="alternate" hreflang="en-IN" / "hi-IN" / "x-default">`.
- Dynamic `sitemap.xml` (published categories, products, services, CMS pages; `/admin` and `/account` excluded).
- `robots.txt` blocking `/admin`, `/api`, `/account`, `/cart`, `/checkout`.
- JSON-LD Structured Data (configurable from `BusinessSettings`, zero hardcoded fake address):
  - `LocalBusiness` / `ClothingStore` (New Delhi, India; opening hours; in-store pickup note)
  - `Product` (price in `INR`, availability, SKU, images)
  - `Service` (tailoring & alterations)
  - `BreadcrumbList`

---

## 5. Third-Party Integrations Inventory (Credential Requirements)

No third-party integration is claimed active until configured with real credentials and verified end-to-end.

| Integration | Official SDK / API | Required Environment Variables | Unconfigured / Dev Behavior |
|---|---|---|---|
| **SQL Server** | `mssql` v12 + `tedious` v20 | `DB_SERVER`, `DB_PORT`, `DB_INSTANCE`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_ENCRYPT`, `DB_TRUST_SERVER_CERT` | Required core runtime dependency (local SQL Server Developer Edition). |
| **Razorpay** | `razorpay` v2.9.8 | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Checkout blocks live capture and shows `"Payment Gateway Awaiting Merchant Credentials"` unless Razorpay Test/Live keys are set. |
| **OTP / SMS** | Configurable (`MSG91` / `Twilio`) | `OTP_PROVIDER`, `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID` (or Twilio vars) | In `NODE_ENV=development` with `ALLOW_DEV_OTP_CONSOLE=true`, writes challenge to server console/local dev helper (disabled automatically in `production`). |
| **Transactional Email** | `Resend` / `Nodemailer SMTP` | `EMAIL_PROVIDER`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Queues outbox row and marks `PROVIDER_UNCONFIGURED` cleanly without crashing order creation. |
| **WhatsApp Business** | Meta WhatsApp Cloud API | `WHATSAPP_API_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN` | Queues outbox notification and displays `UNCONFIGURED` status in Admin. |
| **Media Storage** | AWS S3 / R2 or Cloudinary | `MEDIA_PROVIDER`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (or Cloudinary vars) | Local dev uses `storage/public/` + protected `storage/private/` on disk with `sharp` optimization. |
| **Video Consultation** | Configurable (`DAILY` / `ZOOM` / `MANUAL_LINK`) | `VIDEO_PROVIDER`, `DAILY_API_KEY` (optional) | Falls back cleanly to staff-entered secure meeting URL (`MANUAL_LINK`) in Admin Appointments without faking automated video rooms. |
