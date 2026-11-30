# Premium Women's Fashion Boutique, Custom Tailoring & Designer Studio Platform

A secure, lightweight, SEO-optimized, bilingual (**English & Hindi**) full-stack platform for a bespoke women's fashion boutique & custom tailoring studio in **New Delhi, India**, backed by **Microsoft SQL Server (`BoutiqueStudioDB`)** and administered via **SQL Server Management Studio (SSMS)**.

> **Core Business Rules:**
> - **Fulfillment:** Strictly **in-store pickup only** (no courier shipping or home delivery).
> - **Brand Configuration:** Business name, tagline, address, contact info, GSTIN, advance percentages, and legal pages are configured in SQL Server (`dbo.BusinessSettings`, `dbo.ContentPages`).
> - **Financial Accuracy:** Zero floating-point monetary arithmetic; all INR & GST calculations use **integer paise (`bigint`)** (`src/shared/utils/money.ts`) persisted as `DECIMAL(12, 2)` in SQL Server.

---

## 1. Complete Folder Structure & Layer Responsibilities

The repository cleanly separates Customer Frontend UI, Isolated Admin UI, Backend API/Auth/Integrations, SQL Server Repositories/Scripts, and Shared Utilities inside Next.js 16 App Router's required framework entrypoints (`src/app/`, `src/proxy.ts`, `public/`):

```text
BoutiqueStudio (d:\GovindUncle)\
├── src\
│   ├── app\                          # [Next.js Required] App Router pages, layouts & REST route handlers
│   │   ├── (storefront)\[locale]\    # Customer-facing bilingual pages (/en/*, /hi/*)
│   │   ├── (admin)\admin\            # Isolated Admin UI routes (/admin, /admin/login)
│   │   ├── api\
│   │   │   ├── health\               # DB health endpoint (GET /api/health)
│   │   │   ├── v1\                   # Customer & public storefront API routes
│   │   │   ├── admin\                # RBAC-protected Admin REST API routes
│   │   │   ├── webhooks\razorpay\    # Timing-safe Razorpay webhook receiver
│   │   │   └── files\private\        # Session & owner/staff-checked private upload streaming
│   │   ├── globals.css               # Tailwind v4 design tokens & global accessible CSS
│   │   ├── layout.tsx                # Root HTML layout & fonts
│   │   ├── robots.ts                 # Dynamic robots.txt disallowing /admin, /api, /account, /cart, /checkout
│   │   └── sitemap.ts                # Dynamic bilingual XML sitemap (excludes private/admin pages)
│   ├── proxy.ts                      # [Next.js Required] CSP, security headers, X-Robots-Tag & EN/HI locale routing
│   │
│   ├── frontend\                     # Customer Frontend Layer (zero admin imports)
│   │   ├── components\               # StorefrontShell, StorefrontHeaderClient, ProductCard, CatalogBrowser
│   │   ├── features\                 # Interactive customer modules (account, appointments, auth, catalog, commerce, studio)
│   │   └── lib\                      # Localization dictionary loader (i18n.ts) & cached storefront helpers
│   │
│   ├── admin\                        # Admin Portal UI Layer (never bundled into storefront pages)
│   │   ├── components\               # AdminLoginClient
│   │   └── modules\                  # AdminPortalClient (12 operational workspace tabs)
│   │
│   ├── backend\                      # Backend Core Layer
│   │   ├── auth\                     # Scrypt password hashing, TOTP AES-256-GCM, OTP HMAC, sessions, RBAC guards, rate limiter
│   │   ├── config\                   # Validated environment config (env.ts) & structured logger (logger.ts)
│   │   └── integrations\             # Razorpay SDK/HMAC, OTP/SMS/Email/WhatsApp outbox, Sharp storage, health status
│   │
│   ├── database\                     # Application-Side SQL Server Layer
│   │   ├── connection\               # mssql/Tedious connection pool (pool.ts) & TX/error mapper (tx.ts)
│   │   ├── repositories\             # Parameterized domain repositories (admin, appointments, auth, commerce, measurements, storefront, studio)
│   │   └── scripts\                  # Versioned migration/seed runner (migrate.ts) & Super Admin bootstrap (seed-admin.ts)
│   │
│   └── shared\                       # Cross-Layer Shared Code (Frontend + Admin + Backend)
│       ├── constants\                # Shared platform constants (boutique.ts)
│       ├── schemas\                  # Zod input validation schemas (auth.ts, commerce.ts)
│       ├── types\                    # Canonical API envelopes (api.ts)
│       └── utils\                    # Exact integer-paise money math (money.ts) & IST date utilities (date-ist.ts)
│
├── database\                         # Microsoft SQL Server & SSMS Scripts (BoutiqueStudioDB)
│   ├── setup\                        # 00_create_database.sql, 01_create_app_login.sql
│   ├── migrations\                   # 001_initial_schema.sql (62 tables), 002_views_and_procedures.sql
│   ├── seeds\                        # 001_seed_core_data.sql, 002_seed_sample_catalog.sql
│   ├── queries\                      # ssms_admin_inspection.sql (KPI, RBAC, stock & Query Store queries)
│   └── backup_restore\               # backup_database.sql, restore_database.sql
│
├── messages\                         # Bilingual translation dictionaries (en.json, hi.json)
├── public\                           # [Next.js Required] Static optimized WebP catalog & editorial assets
├── scripts\assets\                   # generate-editorial-assets.mjs
├── storage\                          # Local runtime file folders (.gitignored except .gitkeep)
│   ├── private\                      # Customer sketches & design uploads stored outside public webroot
│   └── public\                       # Local fallback public upload directory
├── tests\
│   ├── unit\                         # Money/GST math, upload validation, crypto, localization key parity
│   ├── security\                     # Prod env/TLS guards, sliding rate limits, session digests, layer boundary checks
│   └── integration\                  # Live SQL Server TX rollback, double-booking/stock locks, IDOR, 15% advance, pickup, RBAC
├── docs\                             # Categorized architecture, database, api, security, deployment & user-guide docs
├── .env.example                      # Sanitized environment variable template
├── .gitignore                        # Ignores .env*, .next/, node_modules/, backups, private storage files
├── eslint.config.mjs                 # ESLint 9 flat config
├── next.config.ts                    # Server external packages, AVIF/WebP config, X-Powered-By disabled
├── package.json                      # Build, lint, test, migration & admin-seed scripts
├── postcss.config.mjs                # Tailwind CSS v4 PostCSS plugin
├── tsconfig.json                     # Strict TypeScript compiler & @/* path mapping
└── vitest.config.ts                  # Vitest Node runner & @ alias config
```

---

## 2. System Communication Architecture

The platform runs as a single hardened **Next.js 16 application** (with strict client-bundle separation between customer `(storefront)` routes and `/admin` routes) communicating privately with a standalone **Microsoft SQL Server** engine. **SSMS** connects independently for DBA tasks and is never part of runtime traffic:

```mermaid
flowchart LR
    U["Customer Browser\n(/en, /hi)"] --> P["src/proxy.ts\nLocale Routing · CSP · Security Headers"]
    A["Staff Browser\n(/admin, noindex)"] --> P

    P --> SF["Customer SSR Pages\nsrc/app/(storefront) + src/frontend"]
    P --> AD["Isolated Admin UI\nsrc/app/(admin) + src/admin"]
    P --> API["Backend REST API Routes\nsrc/app/api/v1/* · /api/admin/* · /api/webhooks/*"]

    SF --> DBRepo
    API --> BE["Backend Auth, Guards & Integrations\nsrc/backend/{auth,config,integrations}"]
    BE --> DBRepo["SQL Server Connection & Repositories\nsrc/database/{connection,repositories}"]

    DBRepo -->|"TLS · TDS 7.4 (boutique_app)\nParameterized Queries Only"| SQL[("Microsoft SQL Server\nBoutiqueStudioDB\n(Private Network Only)")]
    SSMS["SSMS Workbench\nDBA Inspection · Backups · Query Store"] -->|"Admin Auth Only\nNot App Runtime"| SQL
    BE --> EXT["External Gateways\nRazorpay · OTP/SMS · Email · WhatsApp · Media"]
```

---

## 3. SQL Server Setup & SSMS Administration Guide

1. **Install SQL Server Developer Edition & SSMS (Windows):**
   - Enable **Database Engine Services** and **Mixed Mode Authentication**.
   - In **SQL Server Configuration Manager**, enable **TCP/IP** on port `1433` and restart `MSSQLSERVER`.
2. **Create `BoutiqueStudioDB` & Least-Privilege App Login (`boutique_app`):**
   ```powershell
   sqlcmd -S tcp:localhost,1433 -E -C -i database\setup\00_create_database.sql
   sqlcmd -S tcp:localhost,1433 -E -C -v APP_DB_PASSWORD="YourStrongDevPassword123!" -i database\setup\01_create_app_login.sql
   ```
   - Runtime code connects strictly as `boutique_app` (`db_datareader`, `db_datawriter`, `EXECUTE` on `dbo`) — never `sa`.
   - Detailed walkthrough, Query Store tips, and SSMS views: [`docs/database/07-ssms-and-database-guide.md`](docs/database/07-ssms-and-database-guide.md) & [`database/queries/ssms_admin_inspection.sql`](database/queries/ssms_admin_inspection.sql).

---

## 4. Environment Configuration & Installation

1. Copy `.env.example` to `.env.local` (never commit `.env.local`):
   - **Database:** `DB_SERVER=localhost`, `DB_PORT=1433`, `DB_NAME=BoutiqueStudioDB`, `DB_USER=boutique_app`, `DB_PASSWORD=...`, `DB_ENCRYPT=true`, `DB_TRUST_SERVER_CERT=true` (local Dev self-signed cert only; enforced `"false"` in production for remote hosts).
   - **Security Secrets (64-char hex):** `SESSION_SIGNING_SECRET`, `OTP_HMAC_SECRET`, `MFA_ENCRYPTION_KEY`.
   - **External Providers:** Razorpay (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`), OTP (`OTP_PROVIDER`), Email (`EMAIL_PROVIDER`), WhatsApp (`WHATSAPP_PROVIDER`), Media (`MEDIA_PROVIDER`), Video (`VIDEO_PROVIDER`).
2. **Install dependencies, migrate, and seed:**
   ```powershell
   npm install
   npm run db:migrate
   npm run db:seed
   ```
3. **Bootstrap First Super Admin (optional / before signing into `/admin/login`):**
   ```powershell
   $env:ADMIN_BOOTSTRAP_EMAIL="owner@your-domain.in"
   $env:ADMIN_BOOTSTRAP_PASSWORD="YourStrongAdminPassword#2026"
   npm run db:seed-admin
   ```

---

## 5. Development, Testing, Production Build & Deployment Commands

### Development & Code Quality
```powershell
npm run dev              # Next.js development server (--turbopack)
npm run typecheck        # Strict TypeScript compiler check (tsc --noEmit)
npm run lint             # ESLint 9 flat config check (eslint .)
npm run format:check     # Prettier formatting check
```

### Verification Suites
```powershell
npm run test:unit         # Monetary integer-paise/GST math, upload validation, crypto, i18n parity
npm run test:security     # Prod TLS/secret guards, rate limiting, session digests, bundle layer isolation
npm run test:integration  # Live SQL Server concurrency, IDOR prevention, 15% advance, pickup & RBAC tests
npm test                  # Runs all Vitest suites
```

### Production Build & Startup
```powershell
npm run build             # Next.js production webpack build (configured in package.json for Windows Tailwind v4 stability)
npm run start             # Starts built Next.js server (enforce strong secrets + DB_TRUST_SERVER_CERT=false on remote SQL)
```

### Deployment Topology
- **Application Host:** Deploy the single Next.js server behind a TLS reverse proxy (Nginx, Caddy, Cloudflare, or Azure App Service / Container Apps forwarding `X-Forwarded-Proto: https`). Health probes poll `GET /api/health` (`200` when `BoutiqueStudioDB` answers `SELECT 1`).
- **Database Host:** Migrate from local SQL Server Developer Edition to **Azure SQL Database** or licensed hosted SQL Server on a private network (VNet/Private Endpoint), never exposed directly to public internet traffic.
- Full production hardening checklist: [`docs/deployment/09-production-deployment-security-and-performance.md`](docs/deployment/09-production-deployment-security-and-performance.md).

---

## 6. Backup & Restore

```powershell
# Verified compressed backup with CHECKSUM & RESTORE VERIFYONLY
sqlcmd -S tcp:localhost,1433 -E -C -v BACKUP_PATH="C:\SQLBackups\BoutiqueStudioDB.bak" -i database\backup_restore\backup_database.sql

# Safe restore with automatic boutique_app login SID re-linking
sqlcmd -S tcp:localhost,1433 -E -C -v BACKUP_PATH="C:\SQLBackups\BoutiqueStudioDB.bak" -i database\backup_restore\restore_database.sql
```

---

## 7. Security & Performance Summary

- **Security Controls:** HttpOnly SHA-256 session cookies, scrypt staff passwords, optional AES-256-GCM TOTP MFA, CSPRNG OTP with HMAC-SHA256 challenge hashes, sliding-window rate limits, magic-byte file verification + EXIF-stripping `sharp` WebP conversion outside `public/`, timing-safe Razorpay payment/webhook HMAC verification, strict CSP + `X-Frame-Options: DENY` + `X-Robots-Tag: noindex, nofollow` on `/admin` & `/account`, and immutable `dbo.AuditLogs`.
- **Performance Controls:** React Server Components by default, isolated `/admin` client bundle, `sharp` WebP/AVIF optimized images, SQL Server connection pooling, server-side pagination, `READ_COMMITTED_SNAPSHOT ON` + covering indexes, and target Core Web Vitals (`LCP <= 2.5s`, `INP <= 200ms`, `CLS <= 0.1` — architectural targets, not yet field-measured in Lighthouse).

---

## 8. Documentation Index

| Category | Document |
|---|---|
| **Architecture** | [`docs/architecture/01-architecture-and-analysis.md`](docs/architecture/01-architecture-and-analysis.md) · [`docs/architecture/06-milestone-plan.md`](docs/architecture/06-milestone-plan.md) |
| **Database & SSMS** | [`docs/database/02-database-erd-and-schema.md`](docs/database/02-database-erd-and-schema.md) · [`docs/database/07-ssms-and-database-guide.md`](docs/database/07-ssms-and-database-guide.md) |
| **API & Workflows** | [`docs/api/04-api-and-workflows.md`](docs/api/04-api-and-workflows.md) · [`docs/api/08-api-documentation.md`](docs/api/08-api-documentation.md) |
| **Security, RBAC & Perf** | [`docs/security/03-roles-and-permissions.md`](docs/security/03-roles-and-permissions.md) · [`docs/security/05-performance-security-seo.md`](docs/security/05-performance-security-seo.md) |
| **Deployment Runbook** | [`docs/deployment/09-production-deployment-security-and-performance.md`](docs/deployment/09-production-deployment-security-and-performance.md) · [`docs/DEVELOPMENT-AND-DEPLOYMENT.md`](docs/DEVELOPMENT-AND-DEPLOYMENT.md) |
| **Automation Scripts** | [`Start-Local.ps1`](Start-Local.ps1) · [`Deploy-Production.ps1`](Deploy-Production.ps1) |
| **Admin Operations** | [`docs/user-guides/10-admin-user-guide.md`](docs/user-guides/10-admin-user-guide.md) |
