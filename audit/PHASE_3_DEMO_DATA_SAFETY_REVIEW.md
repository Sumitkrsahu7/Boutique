# Phase 3 Demo Data Design & Safety Review

**Date:** `2026-12-01`  
**Script:** `src/database/scripts/demo-seed.ts`  
**Package Commands:** `db:seed:demo`, `db:seed:demo:verify`, `db:seed:demo:cleanup`  
**Database Execution Status:** **NOT EXECUTED** against any database (unit-tested with `validateDemoSafetyGate` + `--dry-run` only per strict DB safety constraints).

---

## 1. Hardcoded Safety Invariants Enforced

Every invocation of `runDemoCli()` validates environment preconditions inside `validateDemoSafetyGate()` **before** creating any SQL Server connection:

1. **Production Environment Block:** Immediately throws `DEMO_SAFETY_BLOCK` if `NODE_ENV=production`.
2. **Explicit Opt-In Gate:** Requires `ENABLE_DEMO_DATA=true`; fails closed if missing or set to any other value.
3. **Localhost Restriction:** Permits connections only to loopback/local hostnames (`localhost`, `127.0.0.1`, `::1`, `.`). Any remote host (e.g., `db83994.public.databaseasp.net`) is rejected.
4. **Protected Database Rejection:** Rejects database names matching `/^db\d+$/i`, `/prod/i`, or `/production/i` unconditionally. Blocks `BoutiqueStudioDB` unless both `ALLOW_LOCAL_BOUTIQUE_DEMO=true` AND `--target-db=BoutiqueStudioDB` are supplied together on a local server.
5. **Least-Privilege Runtime Guard:** Rejects runtime user `boutique_app` (which lacks `DELETE` permissions) and requires dedicated `MIGRATION_DB_USER` + `MIGRATION_DB_PASSWORD`.

---

## 2. Reversibility, Lineage Tracking & Reverse-FK Cleanup

- **Clear Record Markers:** All seeded entities carry explicit markers:
  - Demo patron identity: `demo.phase3.patron@example.invalid` / `+919999000301` (`DEMO_PHASE3_` profile & labels).
  - Business codes: `DEMO-P3-DR-001`, `DEMO-P3-QT-001`, `DEMO_P3_WELCOME10`, `DEMO-P3-APT-001`.
- **Manifest Lineage (`storage/demo/demo-phase3-manifest.json`):** Every inserted primary key (`userIds`, `customerProfileIds`, `measurementProfileIds`, `designRequestIds`, `quotationIds`, `couponIds`, `appointmentSlotIds`, `appointmentIds`, etc.) is atomically written to JSON upon transaction commit. Refuses to re-seed (`up`) while a manifest exists, and verifies matching target `database` before executing `cleanup`.
- **Reverse Foreign-Key Cleanup Sequence (`DEMO_CLEANUP_STEPS`):** Deletes strictly in child-to-parent dependency order inside a `SERIALIZABLE` transaction (`PaymentReconciliations -> Refunds -> PaymentTransactions -> Payments -> PickupHandovers -> OrderStatusHistory -> OrderItems -> MaterialReservations -> Orders -> QuotationItems -> Quotations -> DesignAttachments -> DesignComments -> DesignRequests -> Appointments -> AppointmentSlots -> MeasurementHistory -> MeasurementEntries -> MeasurementProfiles -> ProductReviews -> Coupons -> AuditLogs -> Sessions -> NotificationPreferences -> CustomerProfiles -> Users`) and removes the manifest only after commit.

---

## 3. Unit Verification & Dry-Run Results

- Verified inside `tests/unit/phase3-auth-oauth-demo.test.ts`:
  - Rejects `NODE_ENV=production`, `ENABLE_DEMO_DATA=false`, remote hosts, `db83994`, default `BoutiqueStudioDB`, and `boutique_app`.
  - Confirmed `runDemoCli(["up", "--dry-run"])` validates isolated local `BoutiqueStudioDB_Test` cleanly with zero database mutation.
  - Confirmed `DEMO_CLEANUP_STEPS` orders child financial/order tables strictly prior to `dbo.Users`.
- Per Phase 3 operational rules, `db:seed:demo`, `db:seed:demo:verify`, and `db:seed:demo:cleanup` have **not** been executed against SQL Server.

---

## 4. Technical Recommendation on `008_demo_data_isolation.sql`

- Adding `008_demo_data_isolation.sql` (e.g., pervasive `IsDemoData` flags across commerce tables) is **not recommended** for a production commerce database because every storefront, cart, reconciliation, and analytics query would need defensive filtering. Marker prefixes + manifest-tracked reversible CLI tooling with isolated target database checks satisfies testing needs cleanly with zero production schema bloat.
