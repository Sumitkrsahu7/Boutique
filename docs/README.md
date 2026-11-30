# Project Documentation Index

Welcome to the documentation suite for the **Atelier Boutique, Custom Tailoring & Designer Studio** full-stack platform (`Next.js 16` + `Microsoft SQL Server BoutiqueStudioDB`).

---

## Primary Operational & Reference Manuals (Current Verified State)

| Document | Audience | What It Covers |
|---|---|---|
| [`SYSTEM-DOCUMENTATION.md`](./SYSTEM-DOCUMENTATION.md) | Architects, Developers, Technical Leads | Full system overview, stack, Next.js 16 `proxy.ts` architecture diagram, folder structure, EN/HI public routes, end-to-end customer workflows, complete **`47`-endpoint API reference**, **`63`-table DB overview**, integration readiness model, and remaining external-provider backlog. |
| [`ADMIN-PANEL-AND-SUPER-ADMIN-GUIDE.md`](./ADMIN-PANEL-AND-SUPER-ADMIN-GUIDE.md) | Boutique Owners, Admins, Operations Staff | Admin login/lockout/TOTP MFA, responsive sidebar workspace & role-scoped navigation, `12` completed Admin modules (Orders & Production Assignments, Studio comments/status, Catalog CRUD/WebP upload/CMS, Staff/Role/`SUPER_ADMIN`/password governance), exact **`5`-role x `31`-permission RBAC matrix**, and **Super Admin creation & recovery** procedures. |
| [`ENVIRONMENT-AND-CREDENTIALS-REFERENCE.md`](./ENVIRONMENT-AND-CREDENTIALS-REFERENCE.md) | DevOps, Developers, Security Admins | Complete inventory of all environment variables across `.env.example`, `env.ts`, `proxy.ts`, `next.config.ts`, migration scripts, and PowerShell automation; masked `.env.local` status snapshot; production fail-closed checks; secret generation and key rotation impact guide. |
| [`DEVELOPMENT-AND-OPERATIONS-GUIDE.md`](./DEVELOPMENT-AND-OPERATIONS-GUIDE.md) | Developers, DBAs, Release Engineers | Local Windows + SQL Server Developer Ed. + SSMS setup, `Start-Local.ps1` & `Deploy-Production.ps1` flags, `package.json` commands, migration/seed/rollback caveats, hosting-independent deployment stages, and troubleshooting playbook. |
| [`SECURITY-AND-BACKUP-GUIDE.md`](./SECURITY-AND-BACKUP-GUIDE.md) | Security Engineers, DBAs, Operations | Implemented security controls (sessions, `scrypt`, HMAC OTP, AES-256-GCM TOTP, RBAC, CSRF, `sharp` upload sanitization, Razorpay HMAC/webhooks, SQL rate limiting), honest security gap backlog, SQL `FULL` backup/restore procedures, incident response playbooks, and pre-launch checklist. |

---

## Existing Design, Schema & Quickstart Reference Docs (`docs/`)

| Document | Contents & Accuracy Note |
|---|---|
| [`DEVELOPMENT-AND-DEPLOYMENT.md`](./DEVELOPMENT-AND-DEPLOYMENT.md) | Concise quickstart for `Start-Local.ps1` and `Deploy-Production.ps1`. |
| [`database/02-database-erd-and-schema.md`](./database/02-database-erd-and-schema.md) | Detailed column-level schema reference and Mermaid ERD diagrams. |
| [`database/07-ssms-and-database-guide.md`](./database/07-ssms-and-database-guide.md) | SSMS setup, inspection queries, and SQL Server maintenance notes. |
| [`api/04-api-and-workflows.md`](./api/04-api-and-workflows.md) | Initial API & state machine workflow design specification. |
| [`api/08-api-documentation.md`](./api/08-api-documentation.md) | Compact endpoint envelope overview. |
| [`architecture/01-architecture-and-analysis.md`](./architecture/01-architecture-and-analysis.md) | Early system architecture blueprint *(note: planned S3/SMS/Email/Outbox items are unimplemented stubs in current code — see `SYSTEM-DOCUMENTATION.md` Section 9)*. |
| [`architecture/06-milestone-plan.md`](./architecture/06-milestone-plan.md) | Milestone breakdown reference. |
| [`security/03-roles-and-permissions.md`](./security/03-roles-and-permissions.md) | Security & RBAC design overview. |
| [`security/05-performance-security-seo.md`](./security/05-performance-security-seo.md) | Performance, security headers, and bilingual SEO design notes. |
| [`deployment/09-production-deployment-security-and-performance.md`](./deployment/09-production-deployment-security-and-performance.md) | Earlier deployment & hardening notes. |
| [`user-guides/10-admin-user-guide.md`](./user-guides/10-admin-user-guide.md) | Early operator guide *(warning: cites non-existent roles `STORE_MANAGER` and `PICKUP_DESK / CASHIER` — see `ADMIN-PANEL-AND-SUPER-ADMIN-GUIDE.md` Section 6 for the real 5 roles)*. |
| [`IMAGE_LICENSES.md`](./IMAGE_LICENSES.md) | Catalog & editorial image asset provenance. |
