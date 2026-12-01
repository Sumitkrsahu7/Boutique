  # Phase 2.3 Cleanup Verification & Concurrent Test Isolation Report

  - **Verification Date:** 2026-12-01
  - **Repository:** `d:\GovindUncle` (`Sumitkrsahu7/Boutique`)
  - **Base Branch (`main`):** `8849c1d`
  - **Feature Branch (`feature/backend-reliability-hardening`):** HEAD `697e0ae` + uncommitted Phase 2.2/2.3 cleanup & concurrency updates (not committed/pushed)

  ---

  ## 1. SQL Error 229 Cleanup Behavior (`tests/integration/db-concurrency.test.ts`)

  In `afterAll` of [`db-concurrency.test.ts`](file:///d:/GovindUncle/tests/integration/db-concurrency.test.ts), every cleanup target executes `DELETE` first under `cleanupStep()` and checks `rowsAffected[0]` plus `verifyAbsentQuery` (`SELECT COUNT(*) AS RemainingCount`):

  1. **If `DELETE` succeeds (e.g., privileged login):** Succeeds only after `verifyAbsentQuery` confirms `RemainingCount === 0`; recorded under `cleanupSummary.deleted`.
  2. **If `DELETE` returns non-`229` SQL errors:** Appends immediately to `cleanupFailures` (never swallowed); throws `Error` from `afterAll`.
  3. **If `DELETE` returns SQL `229` (`The DELETE permission was denied...`):**
    - **Without an approved `fallback` OR `immutableAudit` handler:** Pushes an immediate failure into `cleanupFailures` (`DELETE denied (SQL 229) and no approved fallback exists`). Never returns silently.
    - **Immutable audit tables (`StockMovements`):** Verifies record existence and exclusive test ownership via `verifyExclusiveQuery` + `assertExclusive` and records under `cleanupSummary.retainedImmutableAudit`.
    - **Operational tables with approved soft-cleanup `fallback`:** Runs the scoped `UPDATE`, checks `rowsAffected[0]` and post-update `verifyStateQuery`:
      - If `updatedCount === 0` AND `rows.length === 0`: fails `afterAll` (`missing unexpectedly`), unless `allowZeroMatchedRows` is explicitly enabled for safety-net queries (`Appointments(slot=...)` when individual `Appointments` IDs already cleaned).
      - If `assertState(rows)` detects non-compliant state: fails `afterAll`.
      - Distinguishes `"softCleaned"` (`updated > 0`) vs `"alreadyClean"` (`updated === 0` with `verified_rows > 0` already in target state).

  ---

  ## 2. Entity-by-Entity Disposition & Verification Matrix

  | Table | `005` / `01_setup` Privilege on `boutique_app` | Primary Action | SQL `229` Handling | Scope & Verification Query | Schema State Validity & Isolation Guarantee |
  |---|---|---|---|---|---|
  | `dbo.StockMovements` | `INSERT` only (`DENY UPDATE, DELETE`) | `DELETE` (`order` & `variant`) | **Intentionally Retained (`RETAINED_IMMUTABLE_AUDIT`)** | Verified `StockMovementId` rows match `ReferenceId = @OrderId`, `InventoryVariantId = @VarId`, `PerformedByUserId IN createdUserIds` | Codebase audit confirms zero `SELECT` inventory/financial totals compute from `StockMovements` (`InventoryVariants` stores `OnHand`/`Reserved`/`Available`). References isolated test SKU/order/user only. |
  | `dbo.MaterialReservations` | `INSERT, UPDATE` (`229` on `DELETE`) | `DELETE WHERE OrderId = @OrderId` | Soft `UPDATE` -> `Status = 'RELEASED', UpdatedAtUtc = SYSUTCDATETIME()` | Verify `Status` not `'RESERVED'`/`'CONSUMED'` | Valid per `CK_MR_Status`. Excluded from `sp_ExpireStaleReservations` (`Status = 'RESERVED'` filter). |
  | `dbo.Orders` | `INSERT, UPDATE`, `DENY DELETE` | `DELETE WHERE OrderId = @OrderId` | Soft `UPDATE` -> `Status = 'CANCELLED', UpdatedAtUtc = SYSUTCDATETIME()` | Verify exact 1 row `OrderId = @OrderId`, `Status = 'CANCELLED'` | Valid per `CK_Ord_Status` (`PaidAmount = 0`). Excluded from active production/pickup queries. |
  | `dbo.Appointments` | `INSERT, UPDATE` (`229` on `DELETE`) | `DELETE WHERE AppointmentId = @AptId` (plus slot safety net) before parent slot | Soft `UPDATE` -> `Status = 'CANCELLED', StaffNotes = N'Test fixture cleanup'` | Verify exact `@AptId` / `@SlotId` rows have `Status = 'CANCELLED'` | Valid per `CK_Apt_Status`. Filtered out of `UX_Appointments_StaffSlotActive` & upcoming dashboards. |
  | `dbo.AvailabilitySlots` | `INSERT, UPDATE` (`229` on `DELETE`) | `DELETE WHERE AvailabilitySlotId = @SlotId` | Soft `UPDATE` -> `IsBlocked = 1, BookedCount = 0` | Verify exact 1 row has `IsBlocked = true`, `BookedCount = 0` | Valid per `CK_Slots_Booked` & `CK_AvailabilitySlots_NoOverbook` (`0 <= 1`). Blocked (`IsBlocked = 1`) and isolated by unique `SlotDate`. |
  | `dbo.InventoryVariants` | `INSERT, UPDATE` (`229` on `DELETE`) | `DELETE WHERE InventoryVariantId = @VarId` | Soft `UPDATE` -> `ReservedQuantity = 0` | Verify exact 1 row `ReservedQuantity = 0` (`AvailableQuantity = 3`) | Valid per `CK_InvVar_Reserved` & `CK_InventoryVariants_NoNegativeAvailable`. Unique `VariantCode` (`TEST-VAR-${testRunId}`). |
  | `dbo.InventoryItems` | `INSERT, UPDATE` (`229` on `DELETE`) | `DELETE WHERE InventoryItemId = @ItemId` | Soft `UPDATE` -> `IsActive = 0` | Verify exact 1 row `IsActive = false` | Excluded by `IsActive = 1` filters (`vw_LowStockInventory`). Unique `Sku` (`TEST-FAB-${testRunId}`). |
  | `dbo.CustomerProfiles` | `INSERT, UPDATE`, `DENY DELETE` | `DELETE WHERE CustomerProfileId = @Cid` | Soft `UPDATE` -> `Notes = N'[CLEANED_TEST_FIXTURE]', UpdatedAtUtc = SYSUTCDATETIME()` | Verify exact 1 row has `Notes = '[CLEANED_TEST_FIXTURE]'` | Scoped to tracked `createdCustomerIds` only; paired with deactivated `Users`. |
  | `dbo.Users` | `INSERT, UPDATE`, `DENY DELETE` | `DELETE WHERE UserId = @Uid` | Soft `UPDATE` -> `Status = 'DEACTIVATED', UpdatedAtUtc = SYSUTCDATETIME()` | Verify exact 1 row has `Status = 'DEACTIVATED'` | Valid per `CK_Users_Status`. Unique email (`test-${testRunId}-${suffix}@example.test`). |

  ---

  ## 3. Unique Index Definition & Concurrent Date Allocation Strategy

  - **Verified Schema Unique Index ([`001_initial_schema.sql:550-551`](file:///d:/GovindUncle/database/migrations/001_initial_schema.sql#L550-L551)):**
    `CREATE UNIQUE NONCLUSTERED INDEX UX_AvailabilitySlots_PoolSlot ON dbo.AvailabilitySlots(SlotDate, StartTime, ConsultationMode) WHERE StaffProfileId IS NULL;`
  - **Concurrency-Safe Allocation (`insertUniqueFuturePoolSlot`):**
    1. Draws random candidate `SlotDate` values in `2050-01-01` .. `2097-11-30` (bounded to `MAX_ATTEMPTS = 25`).
    2. Performs a fast-path check excluding existing `(SlotDate, '12:00:00', 'VIDEO')` slots and closed `dbo.Holidays`.
    3. Executes `INSERT INTO dbo.AvailabilitySlots ... OUTPUT INSERTED.AvailabilitySlotId` directly as the authoritative collision gate.
    4. Catches ONLY SQL unique-key conflicts (`2601` / `2627`) to retry with a brand-new candidate date; rethrows all unrelated SQL errors immediately.
    5. Reuses the exact successfully inserted `{ slotId, slotDate }` for `sp_BookAppointmentSlot`, `AppointmentDate` & `BookedCount` assertions, and `afterAll` cleanup.

  ---

  ## 4. Test Isolation & Execution Evidence

  ### Database Isolation
  - Confirmed `env-loader.ts` refuses `.env.local` (`db83994`), refuses `BoutiqueStudioDB`, and refuses non-local `DB_SERVER` values (`REFUSED INTEGRATION RUN`), requiring `DB_NAME=BoutiqueStudioDB_Test` and localhost. `boutique_app` permissions were untouched (no extra grants added).

  ### Observed Verification Results (BoutiqueStudioDB_Test, Spied Razorpay)

  | Check | Result | Exit | Count / Timing | Database & Boundary |
  |---|---|---|---|---|
  | `npm run format:check` | **PASS** | `0` | All `src/` & `tests/` files | Static |
  | `npm run typecheck` | **PASS** | `0` | `tsc --noEmit` (`0` errors) | Static |
  | `npm run lint` | **PASS** | `0` | `eslint .` (`0` errors) | Static |
  | `npm run test:unit` | **PASS** | `0` | `39/39` specs (`5` files) | Mocked DB pool & storefront |
  | `npm run test:security` | **PASS** | `0` | `19/19` specs (`1` file) | Static security controls |
  | `npm run test:integration` (Consecutive 1) | **PASS** | `0` | `25/25` specs (`3` files, `19.69s`) | Real `BoutiqueStudioDB_Test` (`boutique_app`), Razorpay spied |
  | `npm run test:integration` (Consecutive 2) | **PASS** | `0` | `25/25` specs (`3` files, `23.02s`) | Immediate rerun without manual DB cleanup (`Slot #48`) |
  | Simultaneous `db-concurrency.test.ts` (Job 1 & Job 2) | **PASS** | `0` / `0` | `3/3` (`4.02s`) & `3/3` (`3.97s`) started at `07:29:33` | Two parallel OS processes hitting `BoutiqueStudioDB_Test` simultaneously (`Slot #52`/`Order #441` & `Slot #51`/`Order #440`); both passed & verified cleanup |
  | `npm run job:maintenance` | **PASS** | `0` | `jobRunId: "27"`, `ok: true`, `240ms` | Real `BoutiqueStudioDB_Test` (`boutique_app`) |
  | `npm run build` | **PASS** | `0` | `76/76` routes (`Next.js 16.4.6`) | Webpack production build |
  | `git diff --check` | **PASS** | `0` | Clean whitespace check | Working tree after final report edits |
  | Live Razorpay / SMS / S3 | **NOT EXECUTED** | — | External provider APIs not called | Excluded |

  ### Sample Verified Cleanup Output (`db-concurrency.test.ts`, Simultaneous Run Job 1 & Job 2)
  ```text
  [db-concurrency cleanup summary] {"deleted":[],"softCleaned":["MaterialReservations(order=441):updated=1,verified=1","Orders(441):updated=1,verified=1","Appointments(13):updated=1,verified=1","AvailabilitySlots(52):updated=1,verified=1","InventoryVariants(237):updated=1,verified=1","InventoryItems(237):updated=1,verified=1","CustomerProfiles(518):updated=1,verified=1","CustomerProfiles(519):updated=1,verified=1","CustomerProfiles(521):updated=1,verified=1","Users(594):updated=1,verified=1","Users(595):updated=1,verified=1","Users(597):updated=1,verified=1"],"alreadyClean":["Appointments(slot=52):verified_rows=1"],"retainedImmutableAudit":["StockMovements(order=441):retained_rows=1","StockMovements(variant=237):retained_rows=1"]}
  ```

  ---

  ## 5. Final Verdict

  ### **Verdict: `READY FOR FINAL MERGE REVIEW`**

  All Phase 2.3 cleanup verification, fail-loud SQL `229` handling, immutable `StockMovements` audit isolation, `UX_AvailabilitySlots_PoolSlot` concurrency-safe retry, consecutive integration reruns, simultaneous process execution, maintenance job, production build, and whitespace checks passed cleanly. Uncommitted modifications await user review before committing and merging `feature/backend-reliability-hardening` into `main`.
