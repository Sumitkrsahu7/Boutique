# Phase 3 Database Migration & Schema Review

**Date:** `2026-12-01`  
**Target Migration Added:** `database/migrations/007_oauth_external_logins.sql`  
**Rollback Script Added:** `database/rollbacks/007_rollback_oauth_external_logins.sql`  
**Execution Status:** **NOT EXECUTED** (by design per Phase 3 operational safety constraints; schema compatibility checks implemented in application runtime).

---

## 1. Existing Migrations (`001` – `006`) Preservation

- All existing migration scripts (`001_initial_schema.sql` through `006_backend_reliability_hardening.sql`) and rollbacks (`003`–`006`) remain byte-for-byte unmodified.
- No SQL statements, seeds, or DDL changes were executed against `BoutiqueStudioDB`, `BoutiqueStudioDB_Test`, or hosted databases (`db83994`).

---

## 2. Review of `007_oauth_external_logins.sql`

### Schema Design (`dbo.UserExternalLogins`)
- **Columns:** `ExternalLoginId` (`BIGINT IDENTITY`), `UserId` (`BIGINT` FK -> `dbo.Users(UserId)`), `Provider` (`CHECK (Provider IN ('GOOGLE', 'FACEBOOK'))`), `ProviderSubject` (`VARCHAR(255)`), `ProviderEmail` (`NVARCHAR(254)`), `ProviderEmailVerified` (`BIT`), `LinkedAtUtc`, `LastUsedAtUtc`, `RevokedAtUtc`, `CreatedAtUtc`, `UpdatedAtUtc`.
- **Indexes:**
  - `UX_UserExternalLogins_ProviderSub` (unique filtered index `(Provider, ProviderSubject) WHERE RevokedAtUtc IS NULL`): guarantees one active external social identity cannot be bound to multiple customer rows simultaneously, while permitting re-linking after explicit revocation (`RevokedAtUtc IS NOT NULL`).
  - `UX_UserExternalLogins_UserProvider` (unique filtered index `(UserId, Provider) WHERE RevokedAtUtc IS NULL`): guarantees a user holds at most one active Google and one active Facebook link at a time.
  - `IX_UserExternalLogins_UserId`: covering lookup index for account profile listing and sole-credential unlink validation.
- **Least-Privilege Grants:**
  - `GRANT SELECT, INSERT, UPDATE ON dbo.UserExternalLogins TO [boutique_app]`
  - `DENY DELETE ON dbo.UserExternalLogins TO [boutique_app]` (unlinks are soft-revoked via `RevokedAtUtc = SYSUTCDATETIME()`, preserving auditability).
- **Idempotency & `SchemaMigrations` Compatibility:**
  - Verified against `src/database/scripts/migrate.ts`: `migrate.ts` inserts `(MigrationId, Checksum)` automatically after batch execution. `007_oauth_external_logins.sql` avoids duplicate manual `INSERT INTO dbo.SchemaMigrations`, preventing PK collisions.

### Runtime Pre-Migration Safety Guard
- `src/database/repositories/oauth.repository.ts` checks `SELECT OBJECT_ID(N'dbo.UserExternalLogins', N'U') AS ObjId` before querying the table. Until a DBA executes `npm run db:migrate`, OAuth repository calls fail cleanly with structured `OAUTH_SCHEMA_PENDING` (`503`) rather than throwing raw SQL error `208`.

### Rollback Safety (`007_rollback_oauth_external_logins.sql`)
- Uses `:on error exit` and aborts with `THROW 50020` if active (`RevokedAtUtc IS NULL`) rows exist in `dbo.UserExternalLogins`, preventing accidental customer lockout before explicit revocation/export.
- Deletes migration tracking entry `007_oauth_external_logins.sql` from `dbo.SchemaMigrations` when dropped cleanly.

---

## 3. Recommendation Regarding Proposed Migration `008_demo_data_isolation.sql`

- **Decision:** `008_demo_data_isolation.sql` was **not created**.
- **Architectural Recommendation:**
  - Do **not** add `IsDemoData BIT` columns across 20+ financial/catalog tables (`Orders`, `Payments`, `Users`, etc.) yet. Adding `IsDemoData` across core commerce tables requires modifying every storefront, checkout, inventory, reconciliation, and admin view/query to filter `WHERE IsDemoData = 0`, creating a high risk of missed filters on production queries.
  - Current Phase 3 isolation via prefix/manifest tracking (`DEMO_PHASE3_` + `storage/demo/demo-phase3-manifest.json` + local-DB/env-flag CLI gates in `src/database/scripts/demo-seed.ts`) is zero-schema-impact, transactionally reversible in reverse FK order, and enforces a strict boundary separating demo fixtures from production schemas.
  - If permanent shared staging demos are ever required alongside production codepaths in a future Phase 4, dedicate an isolated staging database (`BoutiqueStudioDB_Staging`) rather than co-mingling demo records inside `BoutiqueStudioDB`.
