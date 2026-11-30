# Milestone 1 — System Architecture, Specification Analysis & Technology Verification

> **Project:** Configurable Premium Women's Fashion Boutique, Custom Tailoring & Designer Studio Platform  
> **Market:** New Delhi, India (In-Store Pickup Only; INR; IST display / UTC storage)  
> **Languages:** English (`en`) and Hindi (`hi`)  
> **Primary Database:** Microsoft SQL Server (Developer Edition locally; Azure SQL Database / licensed SQL Server in production)  
> **Database Administration Tool:** SQL Server Management Studio (SSMS)  

---

## 1. Specification Analysis & Resolved Ambiguities / Contradictions

Before writing application code, the full specification was audited for contradictions, implicit assumptions, and missing operational decisions.

| # | Area | Ambiguity / Potential Contradiction | Architectural Resolution |
|---|---|---|---|
| 1 | **Payment Policy Across Order Types** | Sec 12 specifies a 15% advance on approved custom quotations and requires different payment policies for ready-made products and fabrics, without specifying ready-made/fabric defaults. | Model `PaymentPolicies` per `OrderType` (`CUSTOM_TAILORING`, `DESIGN_STUDIO`, `READY_MADE`, `FABRIC`) in `BusinessSettings` / `SystemConfiguration`. Defaults (confirmed): `15.00%` advance for custom/design studio orders (computed only after quotation approval); `25.00%` configurable partial advance online for ready-made & fabric orders with remaining balance verified/settled at in-store pickup (configurable up to `100.00%`). |
| 2 | **Cart Checkout vs. Custom Quotation Flow** | Ready-made outfits and fabrics have deterministic prices and immediate stock; Custom Design Studio and custom-quoted tailoring services require designer review and quotation before pricing exists. Mixing unpriced custom requests into instant cart checkout breaks total/advance calculation and inventory locking. | Separate two clean checkout channels that converge into a unified `Orders` & `Payments` model: **(A) Instant Checkout** (Cart: ready-made items, cut fabrics, fixed-price catalog items) and **(B) Quotation Checkout** (Design Studio requests & custom-quoted tailoring services -> Itemized Quotation -> Customer Approval -> Advance Payment -> Production). |
| 3 | **Decimal Quantities for Fabrics vs. Integer Product Counts** | Ready-made garments are counted in integer pieces, whereas fabrics/materials are sold in meters, rolls, and configurable units (`2.50 m`). Using `INT` breaks fabric ordering; allowing floats violates financial/stock accuracy. | Use `DECIMAL(12, 3)` for `OnHandQuantity`, `ReservedQuantity`, `CartItems.Quantity`, `OrderItems.Quantity`, and `StockMovements.QuantityDelta`. Enforce `Unit` rules in backend validation and database checks (`PIECE`/`SET` require whole numbers; `METER`/`YARD`/`KG` allow fractional increments like `0.25`). |
| 4 | **Inventory Stock Math & Negative Stock Prevention** | Prompt lists both `Quantity`, `Reserved stock`, `Available stock` (ready-made) and `Available quantity`, `Reserved quantity` (fabrics). Storing independent mutable numbers causes drift and overselling. | Store `OnHandQuantity DECIMAL(12,3)` and `ReservedQuantity DECIMAL(12,3)` in `InventoryVariants`, with SQL Server persisted computed column `AvailableQuantity AS (OnHandQuantity - ReservedQuantity) PERSISTED` and `CHECK (OnHandQuantity >= 0 AND ReservedQuantity >= 0 AND OnHandQuantity >= ReservedQuantity)`. |
| 5 | **No Floating-Point Monetary Calculations** | JavaScript `number` is IEEE-754 binary64 floating point; `0.15 * 12999` or GST splitting introduces rounding drift, violating Rule 27.9. | Perform **all** monetary arithmetic in TypeScript using an integer **paise (`bigint`)** money module (`src/shared/utils/money.ts`) with deterministic half-up rounding, converting only at serialization boundaries (`DECIMAL(12, 2)` in SQL Server, integer paise for Razorpay). |
| 6 | **Separate `/admin` Application vs. Next.js Monolith** | Sec 14 requests a "separate secure `/admin` application" while Sec 3 & 17 require Next.js with strict bundle isolation. | Implement `/admin` as a dedicated Next.js App Router route group (`src/app/(admin)/admin/...`) with its own root layout, separate staff session validation, zero shared storefront client bundles, `noindex, nofollow` headers, and isolated `/api/admin/*` routes. Can be split to an independent deployment later without changing business services. |
| 7 | **Customer vs. Staff Authentication Flows** | Sec 10 requires Mobile OTP, Email verification, sessions, and account recovery for customers; Sec 18.2 recommends MFA for privileged staff accounts. | **Customers:** Passwordless Mobile OTP (primary) + Email/Password & Email OTP verification + secure token recovery. **Staff/Admin:** Email + `scrypt`/`argon2id` password + RFC-6238 TOTP MFA (configurable/enforced for `Super Admin`, `Accountant`, `Manager`) + server-side revocable sessions stored hashed (`SHA-256`) in SQL Server. |
| 8 | **SQL Server Authentication Compatibility (`mssql`/`tedious`)** | Windows Integrated Authentication (SSPI) via `tedious` causes cross-environment login fragility and does not port cleanly to Azure SQL Database. | Use SQL Server Mixed Mode Authentication locally with a dedicated least-privilege SQL login (`boutique_app`, never `sa`) over TLS (`encrypt=true`, `trustServerCertificate=true` only in local dev), matching Azure SQL Database connection patterns. |
| 9 | **Next.js 16 Middleware Naming & Bilingual Routing** | Next.js 16 replaces `middleware.ts` with `proxy.ts` for request interception / locale routing. | Use `src/proxy.ts` for locale detection/routing (`/en/...`, `/hi/...`) on customer routes while bypassing `/admin` and `/api` from locale prefixes. |
| 10 | **GST / Tax & Invoicing Rules (New Delhi)** | Apparel/fabric/tailoring GST slabs in India vary by HSN/SAC and price threshold (and whether catalogue prices are tax-inclusive or exclusive). | Store `TaxConfig` (`GstMode`: `INCLUSIVE` | `EXCLUSIVE`, configurable default HSN/SAC tax percentages per category/service) in `BusinessSettings`, and record frozen `UnitPrice`, `TaxRatePercent`, `TaxAmount`, `LineTotal` snapshots on `QuotationItems` and `OrderItems`. |
| 11 | **Private Uploads & Cloud Storage Readiness** | Customer design sketches and measurement photos are confidential PII (Sec 18.5), while local development may start without S3/Cloudinary credentials. | Implement a `StorageProvider` interface supporting S3/R2 (signed private URLs) and local private disk (`storage/private/` outside `public/`). Serve private files **only** through authenticated RBAC-checked streaming route `/api/files/private/[assetId]` with magic-byte validation and `X-Content-Type-Options: nosniff`. |
| 12 | **Unconfigured Third-Party Integrations** | Rules 27.17–18 prohibit mocking integrations as finished features. | Each integration (`razorpay`, `otp`, `email`, `whatsapp`, `video`, `storage`) exposes explicit health/configuration state (`LIVE`, `SANDBOX`, `UNCONFIGURED`). Dev mode uses explicit test/console adapters clearly labeled in Admin System Status and never claims real external delivery without live credentials & test verification. |

---

## 2. Verified Technology Stack & SQL Server Compatibility

Versions verified against official documentation and npm ecosystem releases (November 2026):

| Layer | Technology | Verified Version / Target | Compatibility & Architectural Notes |
|---|---|---|---|
| **Runtime** | Node.js | `v22.23.4` (installed locally) | Active LTS; native `crypto`, `WebCrypto`, full ESM/TS compatibility with Next.js 16 & `tedious` v20. |
| **Framework** | Next.js (App Router) | `v16.x` (e.g. `16.4+`) | Turbopack default, Server Components default, `proxy.ts` request proxy, fine-grained caching, async `params`. |
| **UI Library** | React | `v19.x` (`19.3+`) | Server Components, `useActionState`, minimal client hydration. |
| **Styling** | Tailwind CSS | `v4.x` (`4.3+`) | CSS-first `@theme` design tokens, Oxide Rust engine, zero runtime CSS-in-JS overhead. |
| **Language** | TypeScript | `v5.x` (`strict: true`) | End-to-end strict types across repositories, services, schemas, and UI. |
| **i18n** | `next-intl` (or typed server i18n) | Next.js 16 compatible | Server-side `getTranslations` keeps translation JSON out of client bundles; supports `/en` & `/hi` SEO routes. |
| **Database Engine** | Microsoft SQL Server | Developer Edition (2022 / 2025 locally); Azure SQL DB in prod | TDS 7.4 compatible; full ACID transactions, `UPDLOCK`/`HOLDLOCK`/`SERIALIZABLE`, `ROWVERSION`, `DATETIME2`, `NVARCHAR`. |
| **DB Admin** | SQL Server Management Studio | SSMS 20 / 21 / 22 | Used solely for DB administration, inspection, Query Store, backups, restores — never in app runtime path. |
| **DB Driver** | `mssql` + `tedious` | `mssql` `v12.x`, `tedious` `v20.x` | Strict TypeScript via `@types/mssql`. Pure JS TDS 7.4 driver supporting SQL Server 2012–2025 & Azure SQL. Chosen over Prisma ORM because Prisma has documented SQL Server gaps (`CHECK` constraints, shadow DB permissions, filtered unique indexes, `RESTRICT` actions). |
| **Validation** | `zod` | `v4.x` (`4.6+`) | Shared request/form schema validation at API boundaries. |
| **Image Processing** | `sharp` | `v0.35+` | Server-side WebP/AVIF resizing, compression, EXIF stripping, variant generation (`thumb`, `card`, `detail`). |
| **Payments** | `razorpay` Node SDK | `v2.9.8` | Server-side order creation, HMAC-SHA256 signature verification, webhook signature verification, refunds. |
| **Testing** | `vitest` + Playwright | `vitest` `v5.1+`, Playwright | Unit/integration tests (money math, RBAC, concurrency, SQL repos) + E2E responsive/a11y/checkout checks. |

---

## 3. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Clients["Client Layer (Browser / Mobile)"]
        C1["Customer Website (/en, /hi)\nRSC-First · Minimal Client JS"]
        C2["Admin Dashboard (/admin)\nIsolated Route Group · Staff Auth + MFA"]
    end

    subgraph Edge["Next.js 16 Application Server (Node.js 22)"]
        P["src/proxy.ts\nLocale Routing · Security Headers · CSP"]
        RSC["Server Components & SSR Pages\nSEO Metadata · JSON-LD · Server Data Fetch"]
        API["REST API Routes (/api/v1/*, /api/admin/*, /api/webhooks/*)\nZod Validation · Rate Limit · RBAC Guards · Idempotency"]
        SVC["Domain Service Layer\nAuth · Catalog · Studio · Quotations · Appointments\nOrders · Money (BigInt Paise) · Inventory · Pickup"]
        REPO["Typed Repository Layer\nParameterized Queries · Explicit Transactions · Error Mapping"]
        BG["Background Outbox / Notification Worker\nRetries Email / SMS / WhatsApp without blocking Checkout"]
    end

    subgraph Data["Data & Storage Layer"]
        SQL[("Microsoft SQL Server\n(Developer Ed. Local / Azure SQL Prod)\nApp Login: boutique_app")]
        SSMS["SSMS (Admin Tool Only)\nQueries · Backups · Query Store"]
        PRIV["Private Media Storage\n(S3/Cloudinary Private or storage/private/)"]
        PUB["Public Media CDN\n(Optimized WebP/AVIF Variants)"]
    end

    subgraph External["External Integrations (Configurable)"]
        RZP["Razorpay Gateway + Webhooks"]
        OTP["OTP / SMS / WhatsApp Providers"]
        MAIL["Transactional Email (SMTP/Resend/SES)"]
        VID["Video Consultation Provider"]
    end

    C1 --> P
    C2 --> P
    P --> RSC
    P --> API
    RSC --> SVC
    API --> SVC
    SVC --> REPO
    REPO -->|"TDS 7.4 Encrypted Pool (mssql/tedious)"| SQL
    SSMS -.->|"Admin Connection (Separate)"| SQL
    SVC --> BG
    SVC --> PRIV
    SVC --> PUB
    SVC --> RZP
    RZP -->|"Signed Webhook"| API
    BG --> OTP
    BG --> MAIL
    SVC --> VID
```

### Key Architectural Boundaries
1. **Strict Zero Direct DB Access:** Browser code never communicates with SQL Server and never receives DB credentials or raw SQL error traces.
2. **Configurable Brand & Business Core:** Store name, logo URLs, New Delhi locality/address, contact phone/email, GST numbers, social links, advance percentage (`15%`), cancellation copy, and opening hours live in `BusinessSettings` & `ContentPages` (`en`/`hi`), cached with explicit invalidation tags on admin updates.
3. **Server-Computed Financial Truth:** All prices, discounts, coupons, taxes, 15% advances, and remaining balances are recalculated server-side in integer paise from database records — never trusted from client payloads.
4. **Notification Decoupling:** Critical mutations (payment capture, order status update, stock deduction) commit inside SQL Server transactions alongside a `Notifications` outbox row. Asynchronous delivery (Email/SMS/WhatsApp) runs outside the user-facing transaction so third-party latency or downtime never corrupts orders or payments.

---

## 4. Public Page Map (All 25 Specification Pages + Checkout/Auth)

| Group | Route Pattern | Specification Page |
|---|---|---|
| **Storefront Core** | `/[locale]` | 1. Home |
| **Collections** | `/[locale]/collections` | 2. Collections |
| | `/[locale]/collections/bridal-lehenga` | 3. Bridal Lehenga |
| | `/[locale]/collections/sarees` | 4. Sarees |
| | `/[locale]/collections/blouse-designs` | 5. Blouse Designs |
| | `/[locale]/collections/salwar-suits` | 6. Salwar Suits |
| | `/[locale]/collections/anarkali-suits` | 7. Anarkali Suits |
| | `/[locale]/collections/kurtis` | 8. Kurtis |
| | `/[locale]/collections/designer-gowns` | 9. Designer Gowns |
| | `/[locale]/collections/partywear` | 10. Partywear |
| | `/[locale]/collections/ready-to-wear` | 11. Ready-to-Wear |
| | `/[locale]/fabrics` | 12. Fabrics and Materials |
| **Product Detail** | `/[locale]/products/[slug]` | Product / Fabric Detail Page |
| **Bespoke & Services** | `/[locale]/custom-tailoring` | 13. Custom Tailoring |
| | `/[locale]/custom-design-studio` | 14. Custom Design Studio |
| | `/[locale]/alterations-repairs` | 15. Alterations and Repairs |
| | `/[locale]/appointments` | 16. Appointment Booking |
| **Brand & Trust** | `/[locale]/about-designer` | 17. About the Designer |
| | `/[locale]/lookbook` | 18. Portfolio / Lookbook |
| | `/[locale]/reviews` | 19. Customer Reviews |
| | `/[locale]/contact` | 20. Contact |
| | `/[locale]/faqs` | 21. FAQs |
| **Customer Portal** | `/[locale]/account/**` | 22. Customer Account (Profile, Orders, Appointments, Measurements, Design Requests, Quotations, Payments, Wishlist, Notifications, Pickup) |
| **Shopping & Auth** | `/[locale]/cart`, `/[locale]/checkout`, `/[locale]/auth/*` | Cart, In-Store Pickup Checkout, OTP/Email Login & Recovery |
| **Legal** | `/[locale]/legal/privacy-policy` | 23. Privacy Policy |
| | `/[locale]/legal/terms-and-conditions` | 24. Terms and Conditions |
| | `/[locale]/legal/cancellation-refund-policy` | 25. Cancellation and Refund Policy |
| **Admin App** | `/admin/**` | Isolated Staff & Owner Management Portal (`noindex`, RBAC + MFA) |
