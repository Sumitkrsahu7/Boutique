# Phase 3.1 Final Migration 007 Review (`007_oauth_external_logins.sql`)

**Date:** `2026-12-01`  
**Branch:** `feature/phase-3-ui-auth-demo`  
**Reviewed Files:**
- [`database/migrations/007_oauth_external_logins.sql`](file:///d:/GovindUncle/database/migrations/007_oauth_external_logins.sql)
- [`database/rollbacks/007_rollback_oauth_external_logins.sql`](file:///d:/GovindUncle/database/rollbacks/007_rollback_oauth_external_logins.sql)
- [`src/database/scripts/migrate.ts`](file:///d:/GovindUncle/src/database/scripts/migrate.ts)

**Execution Status:** **STRICTLY NOT EXECUTED** against any database (`BoutiqueStudioDB`, `BoutiqueStudioDB_Test`, or remote `db83994`), in compliance with Phase 3.1 safety constraints.

---

## 1. Line-by-Line Schema & Least-Privilege Verification

1. **Idempotent Guarding & Additive Table Creation:**
   - Wraps `CREATE TABLE dbo.UserExternalLogins` in `IF OBJECT_ID(N'dbo.UserExternalLogins', N'U') IS NULL`.
   - Wraps all 3 indexes (`UX_UserExternalLogins_ProviderSub`, `UX_UserExternalLogins_UserProvider`, `IX_UserExternalLogins_UserId`) in `IF NOT EXISTS (SELECT 1 FROM sys.indexes ...)`.
   - Purely additive; touches zero existing columns or tables from migrations `001`–`006`.
2. **Data Integrity & Re-Linking Semantics:**
   - Foreign key `UserId BIGINT NOT NULL REFERENCES dbo.Users(UserId)`.
   - Provider domain constrained via `CK_UserExternalLogins_Provider CHECK (Provider IN ('GOOGLE', 'FACEBOOK'))`.
   - Filtered unique index `UX_UserExternalLogins_ProviderSub` (`(Provider, ProviderSubject) WHERE RevokedAtUtc IS NULL`) blocks multiple active users binding the same Google/Facebook subject while permitting safe soft-revoke + re-link flows.
   - Filtered unique index `UX_UserExternalLogins_UserProvider` (`(UserId, Provider) WHERE RevokedAtUtc IS NULL`) limits each user to at most one active Google and one active Facebook binding at any time.
3. **Least-Privilege Permissions (`boutique_app`):**
   - Grants `SELECT, INSERT, UPDATE` and explicitly executes `DENY DELETE ON dbo.UserExternalLogins TO [boutique_app]`, matching Phase 3's soft-revocation (`RevokedAtUtc`) security model.
   - Conditionally ensures `db_datareader` membership if `boutique_app` principal exists (`IF EXISTS (SELECT 1 FROM sys.database_principals WHERE name = N'boutique_app')`).
4. **Migration Runner Compatibility (`migrate.ts`):**
   - Verified in [`migrate.ts`](file:///d:/GovindUncle/src/database/scripts/migrate.ts): batch splitting on `GO` handles all 5 batches in `007_oauth_external_logins.sql` inside an explicit transaction, and `migrate.ts` automatically records `MigrationId = '007_oauth_external_logins.sql'` + SHA-256 checksum in `dbo.SchemaMigrations`.

---

## 2. Rollback Script Review (`007_rollback_oauth_external_logins.sql`)

- **Data-Loss Prevention:** Aborts cleanly with `THROW 50020` if any non-revoked rows (`WHERE RevokedAtUtc IS NULL`) remain in `dbo.UserExternalLogins`, preventing accidental customer credential lockout.
- **SchemaMigrations Cleanup:** Deletes `MigrationId = N'007_oauth_external_logins.sql'` matching `migrate.ts`.
- **Minor Operational Note (`sqlcmd` Directive):** Line 11 contains `:on error exit`, which requires **SQLCMD mode** if executed inside SSMS/Azure Data Studio or invocation via `sqlcmd` CLI (standardized alongside `006_rollback_backend_reliability_hardening.sql`). Executing directly as raw T-SQL without SQLCMD mode would raise a syntax error on line 11.

---

## 3. Approval Verdict for Future Execution

**Verdict:** **APPROVED FOR ISOLATED TEST DATABASE**
- Safe to merge with `feature/phase-3-ui-auth-demo`: migration `007_oauth_external_logins.sql` remains strictly unexecuted, and runtime application code degrades gracefully (`503 OAUTH_SCHEMA_PENDING`) until explicitly authorized execution on `BoutiqueStudioDB_Test` followed by DBA staging/production rollout.
- Preserves migrations `001`–`006` completely untouched. Rollback `007_rollback_oauth_external_logins.sql` must be invoked in SQLCMD mode due to `:on error exit`.
