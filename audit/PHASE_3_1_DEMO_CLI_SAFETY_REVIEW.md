# Phase 3.1 Demo CLI Safety & Schema Compatibility Review

**Date:** `2026-12-01`  
**Target File:** [`src/database/scripts/demo-seed.ts`](file:///d:/GovindUncle/src/database/scripts/demo-seed.ts)  
**Database Execution Status:** **NOT EXECUTED** (`up` / `verify` / `cleanup` never invoked against SQL Server; inspected against DDL in [`001_initial_schema.sql`](file:///d:/GovindUncle/database/migrations/001_initial_schema.sql) and verified via `--dry-run` and Zod unit assertions).

---

## 1. Critical Schema & Manifest Defects Caught and Fixed in Phase 3.1

Inspection of the original Phase 3 `demo-seed.ts` against `database/migrations/001_initial_schema.sql` revealed **high-severity SQL runtime bugs** that would have caused every real seed/cleanup execution to fail:

| Finding ID | Original Defect in `demo-seed.ts` | Exact Fix Applied in Phase 3.1 |
|---|---|---|
| `P3.1-DEMO-01` | Referenced nonexistent table `dbo.AppointmentSlots` and column `SlotId` instead of `dbo.AvailabilitySlots` / `AvailabilitySlotId`, causing instant SQL `208` / `207` failure on slot & appointment seeding/cleanup. | Corrected queries and `DEMO_CLEANUP_STEPS` to `dbo.AvailabilitySlots` (`AvailabilitySlotId`) and `dbo.Appointments(..., AvailabilitySlotId, ...)`. |
| `P3.1-DEMO-02` | Inserted nonexistent columns (`CustomerConfirmedAtUtc` on `MeasurementProfiles`, `DisplayOrder` on `MeasurementEntries` and `QuotationItems`, `MaxUsesTotal` on `Coupons`) and omitted required `NOT NULL` columns (`ChangedByUserId` on `MeasurementHistory`, `CustomerProfileId` & `PreparedByStaffId` on `Quotations`, `TaxAmount` on `QuotationItems`, `StartsAtUtc`/`ExpiresAtUtc` on `Coupons`). | Aligned every `INSERT` statement with exact `001_initial_schema.sql` columns (`MeasurementConfirmations`, `MeasurementEntries`, `MeasurementHistory`, `Quotations`, `QuotationItems`, `Coupons` `MaxTotalUses`), plus explicit missing-staff guard before `Quotations` insert. |
| `P3.1-DEMO-03` | Unvalidated `JSON.parse()` on `demo-phase3-manifest.json`, non-atomic direct file writes, missing orphan pre-check before seeding, and incomplete child table cleanup (`MeasurementConfirmations`, `DesignRequestHistory`, `QuotationApprovals`, `CouponUsage`, `UserExternalLogins`). | Added strict Zod `DemoManifestSchema` / `parseDemoManifest()` (`DEMO_MANIFEST_CORRUPT`), atomic `.tmp` + `renameSync` writes, orphan `DEMO_PHASE3_` SQL pre-check in `up`, and reverse-FK cleanup covering all dependent child tables with conditional `OBJECT_ID(N'dbo.UserExternalLogins', N'U')`. |

---

## 2. Hardcoded Safety Gates Re-Verified

Unit assertions in [`tests/unit/phase3-auth-oauth-demo.test.ts`](file:///d:/GovindUncle/tests/unit/phase3-auth-oauth-demo.test.ts) confirm `validateDemoSafetyGate()` rejects:
1. `NODE_ENV=production`
2. Missing or non-`"true"` `ENABLE_DEMO_DATA`
3. Non-local `DB_SERVER` hosts (e.g., `db83994.public.databaseasp.com`)
4. Protected DB targets (`BoutiqueStudioDB` without dual explicit opt-in flags, `db83994`, `*prod*`)
5. Least-privilege runtime login `boutique_app` or missing `MIGRATION_DB_USER` / `MIGRATION_DB_PASSWORD`
6. Corrupt or schema-invalid manifest payloads (`DEMO_MANIFEST_CORRUPT`)

And confirms `runDemoCli(["up", "--dry-run"])` passes safely for isolated local `BoutiqueStudioDB_Test` without executing SQL writes.

---

## 3. Decision on `008_demo_data_isolation.sql`

- `database/migrations/008_demo_data_isolation.sql` remains **correctly omitted**. Prefix/manifest isolation (`DEMO_PHASE3_*`) avoids injecting invasive `IsDemoData` predicates across 20+ production commerce tables and queries.
