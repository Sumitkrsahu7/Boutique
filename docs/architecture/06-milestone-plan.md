# Milestone 1 — Folder Structure & 8-Milestone Development Plan

## 1. Project Folder Structure (`d:\GovindUncle`)

```text
d:\GovindUncle\
├── docs\
│   ├── architecture\            # Architecture decisions & milestone execution plan
│   ├── database\                # SQL Server ERD, schema, SSMS & backup guide
│   ├── api\                     # Workflows & verified REST API reference
│   ├── security\                # RBAC matrix, CWV budgets, OWASP controls, integrations
│   ├── deployment\              # Production SQL Server, HTTPS/CSP, performance runbook
│   └── user-guides\             # Staff & Admin operational guide
├── database\
│   ├── setup\                   # 00_create_database.sql, 01_create_app_login.sql
│   ├── migrations\              # Versioned forward T-SQL migrations (001_initial_schema.sql, 002_views_and_procedures.sql)
│   ├── seeds\                   # Bilingual categories, roles, permissions, configurable sample data
│   ├── queries\                 # ssms_admin_inspection.sql (SSMS KPI, RBAC & Query Store diagnostics)
│   └── backup_restore\          # Checksummed T-SQL backup & restore scripts
├── storage\
│   ├── public\                  # Local fallback for public optimized image variants
│   └── private\                 # Protected uploads (sketches/measurements) outside webroot
├── messages\                    # Bilingual dictionary files (en.json, hi.json)
├── public\                      # Framework-required static assets & optimized WebP catalogue images
├── scripts\
│   └── assets\                  # generate-editorial-assets.mjs
├── src\
│   ├── proxy.ts                 # Next.js 16 locale routing + security headers proxy
│   ├── app\                     # Next.js 16 App Router pages, layouts & REST route handlers
│   │   ├── (storefront)\[locale]\   # Bilingual customer-facing pages (EN/HI) + cart/checkout/account/auth
│   │   ├── (admin)\admin\           # Isolated admin dashboard route group (zero storefront bundle leak)
│   │   ├── api\
│   │   │   ├── health\              # Database connectivity readiness check
│   │   │   ├── v1\                  # Public & Customer REST endpoints
│   │   │   ├── admin\               # RBAC-protected Admin REST endpoints
│   │   │   ├── webhooks\            # Razorpay signed webhook handlers
│   │   │   └── files\private\       # Access-controlled private media streaming
│   │   ├── sitemap.ts
│   │   └── robots.ts
│   ├── frontend\                # Customer-facing storefront UI layer
│   │   ├── components\          # StorefrontShell, StorefrontHeaderClient, ProductCard, CatalogBrowser
│   │   ├── features\            # account, appointments, auth, catalog, commerce, studio
│   │   └── lib\                 # i18n.ts, storefront-data.ts
│   ├── admin\                   # Isolated Admin UI layer (never imported by storefront)
│   │   ├── components\          # AdminLoginClient
│   │   └── modules\             # AdminPortalClient
│   ├── backend\                 # Auth, RBAC guards, sessions, config, logging & integrations
│   │   ├── auth\                # crypto.ts, guards.ts, session.ts
│   │   ├── config\              # env.ts, logger.ts
│   │   └── integrations\        # notifications.ts, razorpay.ts, status.ts, storage.ts
│   ├── database\                # Application-side SQL Server access layer & DB CLI
│   │   ├── connection\          # pool.ts, tx.ts
│   │   ├── repositories\        # Parameterized SQL Server data access layer (`mssql`/`tedious`)
│   │   └── scripts\             # migrate.ts, seed-admin.ts
│   └── shared\                  # Cross-layer constants, types, Zod schemas & pure utilities
│       ├── constants\           # boutique.ts
│       ├── schemas\             # auth.ts, commerce.ts
│       ├── types\               # api.ts
│       └── utils\               # money.ts, date-ist.ts
└── tests\
    ├── unit\                    # Money math, upload validation, crypto, localization parity
    ├── security\                # Production env guards, rate limiting, session digest, layer isolation
    └── integration\             # SQL Server concurrency, IDOR prevention, 15% advance, pickup, RBAC
```

---

## 2. Milestone-Based Execution Plan & Verification Gates

| Milestone | Scope & Key Deliverables | Verification Gate |
|---|---|---|
| **M1 — Architecture** | Spec audit, contradiction resolution, architecture, ERD, 62-table SQL schema, RBAC matrix, API contracts, workflows, performance budgets, security checklist, version checks, folder structure. | Completed in `docs/` + verified project skeleton. |
| **M2 — Local SQL Server & Data Layer** | SQL Server setup/SSMS scripts, least-privilege login, versioned T-SQL migrations (`001`..`N`), views, SPs, seed data, TypeScript migration runner, `mssql`/`tedious` pool & transaction wrappers. | Migrations run cleanly on SQL Server Developer Edition; transaction rollback, double-booking lock & negative stock constraints tested; inspected in SSMS. |
| **M3 — Design System & Storefront UI** | Next.js 16 + Tailwind v4 brand design system (`#FAF7F0`, `#F2E9DC`, `#B89A62`, `#651E35`, `#292525`), `Cormorant Garamond` + `DM Sans` + `Noto Sans Devanagari`, all 25 customer pages, bilingual `/en` & `/hi`, responsive mobile UX, SEO JSON-LD. | TypeScript strict + ESLint clean; responsive mobile/desktop audit; zero admin code in public bundle. |
| **M4 — Backend & Customer Workflows** | Mobile OTP + Email Auth + sessions, Measurement Book (with history & verification), Custom Design Studio + private uploads, Itemized Quotations (15% advance), Appointments concurrency, Cart/Checkout, 17-state Orders, In-store Pickup. | Unit & SQL Server integration tests passing (auth limits, IDOR prevention, double booking, negative stock, 15% advance math). |
| **M5 — Admin Dashboard** | Isolated `/admin` portal with live DB KPIs, Orders, Customers, Staff/Roles/Permissions, Measurements, Design Requests, Quotations, Appointments/Schedule, Products/Categories, Fabric & Material Inventory, Suppliers, Payments/Refunds, Coupons, Reviews, CMS, Reports, Business Settings, Audit Logs. | Every admin route verified against backend RBAC matrix; privilege escalation blocked; live DB stats verified. |
| **M6 — Real External Integrations** | Razorpay SDK (orders, HMAC signature verify, webhook idempotency, refunds), `sharp` image pipeline + S3/Cloudinary/private disk, OTP/SMS, Email outbox, WhatsApp Business API, configurable Video provider. | Tested with sandbox/test credentials where provided; explicit unconfigured guards documented where credentials are pending. |
| **M7 — Optimization, Security & QA** | Production build (`next build`), bundle analyzer, Lighthouse & CWV verification, SQL execution plans & Query Store tuning, security & upload penetration tests, WCAG 2.2 AA & bilingual E2E tests. | Lighthouse targets, zero high-severity security issues, Playwright & Vitest suites green. |
| **M8 — Production Preparation & Docs** | Azure SQL / hosted SQL Server deployment guide, HTTPS/CSP/proxy hardening, backup/restore drill scripts, API docs, SSMS admin guide, Admin User Guide, final status matrix. | Full clean production build + documented setup & operational runbooks. |
