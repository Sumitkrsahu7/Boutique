import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  assertIsolatedTestDatabase,
  loadEnvLocalPreservingOverrides,
} from "@/database/connection/env-loader";
import { closeDbPool, getDbPool, sql } from "@/database/connection/pool";
import { AppDatabaseError, withTransaction } from "@/database/connection/tx";

loadEnvLocalPreservingOverrides();
const hasDbPassword = Boolean(process.env.DB_PASSWORD);
if (hasDbPassword) {
  assertIsolatedTestDatabase();
}

describe.skipIf(!hasDbPassword)("SQL Server Integration: Transactions & Concurrency", () => {
  const testRunId = crypto.randomBytes(4).toString("hex");
  const createdUserIds: number[] = [];
  const createdCustomerIds: number[] = [];
  const createdAppointmentIds: number[] = [];
  let createdOrderId: number | null = null;
  let createdSlotId: number | null = null;
  let allocatedSlotDate: string | null = null;
  let createdInvItemId: number | null = null;
  let createdInvVarId: number | null = null;

  function readSqlErrNumber(err: unknown): number | undefined {
    if (!err || typeof err !== "object") return undefined;
    const e = err as { number?: unknown; originalError?: { number?: unknown } };
    if (typeof e.number === "number") return e.number;
    if (typeof e.originalError?.number === "number") return e.originalError.number;
    return undefined;
  }

  beforeAll(async () => {
    const pool = await getDbPool();
    const res = await pool.request().query<{ Ok: number }>("SELECT 1 AS Ok");
    expect(res.recordset[0]?.Ok).toBe(1);
  });

  afterAll(async () => {
    const cleanupFailures: string[] = [];
    const cleanupSummary = {
      deleted: [] as string[],
      softCleaned: [] as string[],
      alreadyClean: [] as string[],
      retainedImmutableAudit: [] as string[],
    };

    try {
      const pool = await getDbPool();

      const verifyRecordAbsent = async (
        label: string,
        verifyQuery: string,
        bind: (req: sql.Request) => sql.Request,
      ) => {
        const check = await bind(pool.request()).query<{ RemainingCount: number }>(verifyQuery);
        const remaining = Number(check.recordset[0]?.RemainingCount ?? 0);
        if (remaining !== 0) {
          cleanupFailures.push(
            `${label} DELETE completed but ${remaining} matching row(s) still remain.`,
          );
          return false;
        }
        return true;
      };

      const cleanupStep = async (opts: {
        label: string;
        deleteStmt: string;
        verifyAbsentQuery: string;
        bind: (req: sql.Request) => sql.Request;
        fallback?: {
          updateStmt: string;
          verifyStateQuery: string;
          assertState: (rows: Record<string, unknown>[]) => string | null;
          allowZeroMatchedRows?: boolean;
        };
        immutableAudit?: {
          verifyExclusiveQuery: string;
          assertExclusive: (rows: Record<string, unknown>[]) => string | null;
        };
      }) => {
        try {
          const delRes = await opts.bind(pool.request()).query(opts.deleteStmt);
          const deletedCount = delRes.rowsAffected?.[0] ?? 0;
          const absent = await verifyRecordAbsent(opts.label, opts.verifyAbsentQuery, opts.bind);
          if (absent) {
            cleanupSummary.deleted.push(`${opts.label}:deleted=${deletedCount}`);
          }
        } catch (err) {
          const errNum = readSqlErrNumber(err);
          const msg = err instanceof Error ? err.message : String(err);

          if (errNum !== 229) {
            cleanupFailures.push(
              `${opts.label} DELETE failed (SQL ${errNum ?? "unknown"}): ${msg}`,
            );
            return;
          }

          // SQL Error 229: DELETE denied to least-privilege runtime login (`boutique_app`, migration 005)
          if (opts.immutableAudit) {
            try {
              const res = await opts
                .bind(pool.request())
                .query<Record<string, unknown>>(opts.immutableAudit.verifyExclusiveQuery);
              const errDetail = opts.immutableAudit.assertExclusive(res.recordset);
              if (errDetail) {
                cleanupFailures.push(
                  `${opts.label} immutable retention check failed after SQL 229: ${errDetail}`,
                );
              } else {
                cleanupSummary.retainedImmutableAudit.push(
                  `${opts.label}:retained_rows=${res.recordset.length}`,
                );
              }
            } catch (verifyErr) {
              const vMsg = verifyErr instanceof Error ? verifyErr.message : String(verifyErr);
              cleanupFailures.push(
                `${opts.label} immutable verification failed after SQL 229: ${vMsg}`,
              );
            }
            return;
          }

          if (!opts.fallback) {
            cleanupFailures.push(
              `${opts.label} DELETE denied (SQL 229) and no approved fallback exists: ${msg}`,
            );
            return;
          }

          try {
            const updRes = await opts.bind(pool.request()).query(opts.fallback.updateStmt);
            const updatedCount = updRes.rowsAffected?.[0] ?? 0;
            const verifyRes = await opts
              .bind(pool.request())
              .query<Record<string, unknown>>(opts.fallback.verifyStateQuery);
            const rows = verifyRes.recordset;

            if (updatedCount === 0 && rows.length === 0) {
              if (opts.fallback.allowZeroMatchedRows) {
                cleanupSummary.alreadyClean.push(`${opts.label}:absent_or_uncommitted`);
              } else {
                cleanupFailures.push(
                  `${opts.label} fallback UPDATE affected 0 rows and target record is missing unexpectedly.`,
                );
              }
              return;
            }

            const stateErr = opts.fallback.assertState(rows);
            if (stateErr) {
              cleanupFailures.push(
                `${opts.label} fallback state verification failed (updated=${updatedCount}): ${stateErr}`,
              );
              return;
            }

            if (updatedCount === 0) {
              cleanupSummary.alreadyClean.push(`${opts.label}:verified_rows=${rows.length}`);
            } else {
              cleanupSummary.softCleaned.push(
                `${opts.label}:updated=${updatedCount},verified=${rows.length}`,
              );
            }
          } catch (fbErr) {
            const fbMsg = fbErr instanceof Error ? fbErr.message : String(fbErr);
            cleanupFailures.push(`${opts.label} fallback failed after SQL 229: ${fbMsg}`);
          }
        }
      };

      if (createdOrderId) {
        await cleanupStep({
          label: `StockMovements(order=${createdOrderId})`,
          deleteStmt:
            "DELETE FROM dbo.StockMovements WHERE ReferenceType = 'ORDER' AND ReferenceId = @OrderId",
          verifyAbsentQuery:
            "SELECT COUNT(*) AS RemainingCount FROM dbo.StockMovements WHERE ReferenceType = 'ORDER' AND ReferenceId = @OrderId",
          bind: (r) => r.input("OrderId", sql.BigInt, createdOrderId),
          immutableAudit: {
            verifyExclusiveQuery:
              "SELECT StockMovementId, InventoryVariantId, ReferenceType, ReferenceId, PerformedByUserId, MovementType FROM dbo.StockMovements WHERE ReferenceType = 'ORDER' AND ReferenceId = @OrderId",
            assertExclusive: (rows) => {
              if (rows.length === 0) {
                return "expected immutable order StockMovements row was not found";
              }
              const invalid = rows.find(
                (row) =>
                  Number(row.ReferenceId) !== Number(createdOrderId) ||
                  Number(row.InventoryVariantId) !== Number(createdInvVarId) ||
                  !createdUserIds.includes(Number(row.PerformedByUserId)),
              );
              return invalid
                ? `retained StockMovements row #${invalid.StockMovementId} does not exclusively match test order/variant/user`
                : null;
            },
          },
        });

        await cleanupStep({
          label: `MaterialReservations(order=${createdOrderId})`,
          deleteStmt: "DELETE FROM dbo.MaterialReservations WHERE OrderId = @OrderId",
          verifyAbsentQuery:
            "SELECT COUNT(*) AS RemainingCount FROM dbo.MaterialReservations WHERE OrderId = @OrderId",
          bind: (r) => r.input("OrderId", sql.BigInt, createdOrderId),
          fallback: {
            updateStmt:
              "UPDATE dbo.MaterialReservations SET Status = 'RELEASED', UpdatedAtUtc = SYSUTCDATETIME() WHERE OrderId = @OrderId AND Status = 'RESERVED'",
            verifyStateQuery:
              "SELECT MaterialReservationId, Status FROM dbo.MaterialReservations WHERE OrderId = @OrderId",
            assertState: (rows) => {
              const bad = rows.filter((r) => r.Status === "RESERVED" || r.Status === "CONSUMED");
              return bad.length > 0
                ? `unexpected active/consumed reservation status (${bad.map((b) => String(b.Status)).join(",")})`
                : null;
            },
          },
        });

        await cleanupStep({
          label: `Orders(${createdOrderId})`,
          deleteStmt: "DELETE FROM dbo.Orders WHERE OrderId = @OrderId",
          verifyAbsentQuery:
            "SELECT COUNT(*) AS RemainingCount FROM dbo.Orders WHERE OrderId = @OrderId",
          bind: (r) => r.input("OrderId", sql.BigInt, createdOrderId),
          fallback: {
            updateStmt:
              "UPDATE dbo.Orders SET Status = 'CANCELLED', UpdatedAtUtc = SYSUTCDATETIME() WHERE OrderId = @OrderId AND Status <> 'CANCELLED'",
            verifyStateQuery: "SELECT OrderId, Status FROM dbo.Orders WHERE OrderId = @OrderId",
            assertState: (rows) =>
              rows.length === 1 && rows[0]?.Status === "CANCELLED"
                ? null
                : `expected 1 CANCELLED row, got ${rows.length} status=${String(rows[0]?.Status)}`,
          },
        });
      }

      // Clean dependent Appointments strictly BEFORE parent AvailabilitySlots.
      for (const aptId of createdAppointmentIds) {
        await cleanupStep({
          label: `Appointments(${aptId})`,
          deleteStmt: "DELETE FROM dbo.Appointments WHERE AppointmentId = @AptId",
          verifyAbsentQuery:
            "SELECT COUNT(*) AS RemainingCount FROM dbo.Appointments WHERE AppointmentId = @AptId",
          bind: (r) => r.input("AptId", sql.BigInt, aptId),
          fallback: {
            updateStmt:
              "UPDATE dbo.Appointments SET Status = 'CANCELLED', StaffNotes = N'Test fixture cleanup', UpdatedAtUtc = SYSUTCDATETIME() WHERE AppointmentId = @AptId AND Status <> 'CANCELLED'",
            verifyStateQuery:
              "SELECT AppointmentId, Status FROM dbo.Appointments WHERE AppointmentId = @AptId",
            assertState: (rows) =>
              rows.length === 1 && rows[0]?.Status === "CANCELLED"
                ? null
                : `expected 1 CANCELLED appointment, got ${rows.length} status=${String(rows[0]?.Status)}`,
          },
        });
      }

      if (createdSlotId) {
        await cleanupStep({
          label: `Appointments(slot=${createdSlotId})`,
          deleteStmt: "DELETE FROM dbo.Appointments WHERE AvailabilitySlotId = @SlotId",
          verifyAbsentQuery:
            "SELECT COUNT(*) AS RemainingCount FROM dbo.Appointments WHERE AvailabilitySlotId = @SlotId",
          bind: (r) => r.input("SlotId", sql.BigInt, createdSlotId),
          fallback: {
            allowZeroMatchedRows: true,
            updateStmt:
              "UPDATE dbo.Appointments SET Status = 'CANCELLED', StaffNotes = N'Test fixture cleanup', UpdatedAtUtc = SYSUTCDATETIME() WHERE AvailabilitySlotId = @SlotId AND Status <> 'CANCELLED'",
            verifyStateQuery:
              "SELECT AppointmentId, Status FROM dbo.Appointments WHERE AvailabilitySlotId = @SlotId",
            assertState: (rows) => {
              const active = rows.filter((r) => r.Status !== "CANCELLED");
              return active.length > 0
                ? `${active.length} appointment(s) on slot not CANCELLED`
                : null;
            },
          },
        });

        await cleanupStep({
          label: `AvailabilitySlots(${createdSlotId})`,
          deleteStmt: "DELETE FROM dbo.AvailabilitySlots WHERE AvailabilitySlotId = @SlotId",
          verifyAbsentQuery:
            "SELECT COUNT(*) AS RemainingCount FROM dbo.AvailabilitySlots WHERE AvailabilitySlotId = @SlotId",
          bind: (r) => r.input("SlotId", sql.BigInt, createdSlotId),
          fallback: {
            updateStmt:
              "UPDATE dbo.AvailabilitySlots SET IsBlocked = 1, BookedCount = 0 WHERE AvailabilitySlotId = @SlotId AND (IsBlocked = 0 OR BookedCount <> 0)",
            verifyStateQuery:
              "SELECT AvailabilitySlotId, IsBlocked, BookedCount, SlotDate FROM dbo.AvailabilitySlots WHERE AvailabilitySlotId = @SlotId",
            assertState: (rows) => {
              const row = rows[0];
              if (rows.length !== 1 || !row) return "AvailabilitySlot missing unexpectedly";
              if (!row.IsBlocked || Number(row.BookedCount) !== 0) {
                return `expected IsBlocked=true, BookedCount=0; got IsBlocked=${String(row.IsBlocked)}, BookedCount=${String(row.BookedCount)}`;
              }
              return null;
            },
          },
        });
      }

      if (createdInvVarId) {
        await cleanupStep({
          label: `StockMovements(variant=${createdInvVarId})`,
          deleteStmt: "DELETE FROM dbo.StockMovements WHERE InventoryVariantId = @VarId",
          verifyAbsentQuery:
            "SELECT COUNT(*) AS RemainingCount FROM dbo.StockMovements WHERE InventoryVariantId = @VarId",
          bind: (r) => r.input("VarId", sql.BigInt, createdInvVarId),
          immutableAudit: {
            verifyExclusiveQuery:
              "SELECT StockMovementId, InventoryVariantId, ReferenceType, ReferenceId, PerformedByUserId, MovementType FROM dbo.StockMovements WHERE InventoryVariantId = @VarId",
            assertExclusive: (rows) => {
              if (rows.length === 0) {
                return "expected immutable variant StockMovements row was not found";
              }
              const invalid = rows.find(
                (row) =>
                  Number(row.InventoryVariantId) !== Number(createdInvVarId) ||
                  (createdOrderId !== null && Number(row.ReferenceId) !== Number(createdOrderId)) ||
                  !createdUserIds.includes(Number(row.PerformedByUserId)),
              );
              return invalid
                ? `retained variant StockMovements row #${invalid.StockMovementId} has unexpected ownership`
                : null;
            },
          },
        });

        await cleanupStep({
          label: `InventoryVariants(${createdInvVarId})`,
          deleteStmt: "DELETE FROM dbo.InventoryVariants WHERE InventoryVariantId = @VarId",
          verifyAbsentQuery:
            "SELECT COUNT(*) AS RemainingCount FROM dbo.InventoryVariants WHERE InventoryVariantId = @VarId",
          bind: (r) => r.input("VarId", sql.BigInt, createdInvVarId),
          fallback: {
            updateStmt:
              "UPDATE dbo.InventoryVariants SET ReservedQuantity = 0 WHERE InventoryVariantId = @VarId AND ReservedQuantity <> 0",
            verifyStateQuery:
              "SELECT InventoryVariantId, ReservedQuantity, AvailableQuantity FROM dbo.InventoryVariants WHERE InventoryVariantId = @VarId",
            assertState: (rows) => {
              const row = rows[0];
              if (rows.length !== 1 || !row) return "InventoryVariant missing unexpectedly";
              return Number(row.ReservedQuantity) === 0
                ? null
                : `expected ReservedQuantity=0, got ${String(row.ReservedQuantity)}`;
            },
          },
        });
      }

      if (createdInvItemId) {
        await cleanupStep({
          label: `InventoryItems(${createdInvItemId})`,
          deleteStmt: "DELETE FROM dbo.InventoryItems WHERE InventoryItemId = @ItemId",
          verifyAbsentQuery:
            "SELECT COUNT(*) AS RemainingCount FROM dbo.InventoryItems WHERE InventoryItemId = @ItemId",
          bind: (r) => r.input("ItemId", sql.BigInt, createdInvItemId),
          fallback: {
            updateStmt:
              "UPDATE dbo.InventoryItems SET IsActive = 0 WHERE InventoryItemId = @ItemId AND IsActive <> 0",
            verifyStateQuery:
              "SELECT InventoryItemId, IsActive FROM dbo.InventoryItems WHERE InventoryItemId = @ItemId",
            assertState: (rows) =>
              rows.length === 1 && rows[0]?.IsActive === false
                ? null
                : `expected IsActive=false, got ${String(rows[0]?.IsActive)}`,
          },
        });
      }

      for (const cid of createdCustomerIds) {
        await cleanupStep({
          label: `CustomerProfiles(${cid})`,
          deleteStmt: "DELETE FROM dbo.CustomerProfiles WHERE CustomerProfileId = @Cid",
          verifyAbsentQuery:
            "SELECT COUNT(*) AS RemainingCount FROM dbo.CustomerProfiles WHERE CustomerProfileId = @Cid",
          bind: (r) => r.input("Cid", sql.BigInt, cid),
          fallback: {
            updateStmt:
              "UPDATE dbo.CustomerProfiles SET Notes = N'[CLEANED_TEST_FIXTURE]', UpdatedAtUtc = SYSUTCDATETIME() WHERE CustomerProfileId = @Cid AND COALESCE(Notes, N'') <> N'[CLEANED_TEST_FIXTURE]'",
            verifyStateQuery:
              "SELECT CustomerProfileId, Notes FROM dbo.CustomerProfiles WHERE CustomerProfileId = @Cid",
            assertState: (rows) =>
              rows.length === 1 && rows[0]?.Notes === "[CLEANED_TEST_FIXTURE]"
                ? null
                : `expected [CLEANED_TEST_FIXTURE] note on customer ${cid}`,
          },
        });
      }

      for (const uid of createdUserIds) {
        await cleanupStep({
          label: `Users(${uid})`,
          deleteStmt: "DELETE FROM dbo.Users WHERE UserId = @Uid",
          verifyAbsentQuery: "SELECT COUNT(*) AS RemainingCount FROM dbo.Users WHERE UserId = @Uid",
          bind: (r) => r.input("Uid", sql.BigInt, uid),
          fallback: {
            updateStmt:
              "UPDATE dbo.Users SET Status = 'DEACTIVATED', UpdatedAtUtc = SYSUTCDATETIME() WHERE UserId = @Uid AND Status <> 'DEACTIVATED'",
            verifyStateQuery: "SELECT UserId, Status FROM dbo.Users WHERE UserId = @Uid",
            assertState: (rows) =>
              rows.length === 1 && rows[0]?.Status === "DEACTIVATED"
                ? null
                : `expected DEACTIVATED user ${uid}, got ${String(rows[0]?.Status)}`,
          },
        });
      }

      console.info("[db-concurrency cleanup summary]", JSON.stringify(cleanupSummary));

      if (cleanupFailures.length > 0) {
        throw new Error(`Integration test cleanup failed:\n- ${cleanupFailures.join("\n- ")}`);
      }
    } finally {
      await closeDbPool();
    }
  });

  async function createTestCustomer(
    suffix: string,
  ): Promise<{ userId: number; customerId: number }> {
    const pool = await getDbPool();
    const uRes = await pool
      .request()
      .input("Email", sql.NVarChar(254), `test-${testRunId}-${suffix}@example.test`)
      .query<{ UserId: number }>(
        "INSERT INTO dbo.Users (UserType, Email, EmailVerified) OUTPUT INSERTED.UserId VALUES ('CUSTOMER', @Email, 1)",
      );
    const userId = Number(uRes.recordset[0]!.UserId);
    createdUserIds.push(userId);

    const cRes = await pool
      .request()
      .input("UserId", sql.BigInt, userId)
      .input("FullName", sql.NVarChar(150), `Test Customer ${suffix}`)
      .query<{ CustomerProfileId: number }>(
        "INSERT INTO dbo.CustomerProfiles (UserId, FullName) OUTPUT INSERTED.CustomerProfileId VALUES (@UserId, @FullName)",
      );
    const customerId = Number(cRes.recordset[0]!.CustomerProfileId);
    createdCustomerIds.push(customerId);
    return { userId, customerId };
  }

  it("rolls back failed transactions cleanly", async () => {
    const pool = await getDbPool();
    const email = `rollback-${testRunId}@example.test`;

    await expect(
      withTransaction(async (tx) => {
        await new sql.Request(tx)
          .input("Email", sql.NVarChar(254), email)
          .query("INSERT INTO dbo.Users (UserType, Email) VALUES ('CUSTOMER', @Email)");
        throw new Error("Simulated failure after insert");
      }),
    ).rejects.toThrow();

    const check = await pool
      .request()
      .input("Email", sql.NVarChar(254), email)
      .query<{ Cnt: number }>("SELECT COUNT(*) AS Cnt FROM dbo.Users WHERE Email = @Email");
    expect(check.recordset[0]?.Cnt).toBe(0);
  });

  /**
   * Allocates and inserts a single-capacity pooled slot backed by SQL Server's unique index
   * UX_AvailabilitySlots_PoolSlot (SlotDate, StartTime, ConsultationMode WHERE StaffProfileId IS NULL).
   * Retries ONLY on SQL unique-key conflicts (2601/2627) with a bounded fresh-candidate loop.
   */
  async function insertUniqueFuturePoolSlot(
    pool: sql.ConnectionPool,
  ): Promise<{ slotId: number; slotDate: string }> {
    const baseMs = Date.UTC(2050, 0, 1);
    const MAX_ATTEMPTS = 25;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const dayOffset = crypto.randomInt(0, 17500);
      const candidate = new Date(baseMs + dayOffset * 86_400_000).toISOString().slice(0, 10);

      // Fast-path skip if already in AvailabilitySlots or closed in Holidays
      const conflictRes = await pool.request().input("SlotDate", sql.Date, candidate).query<{
        ConflictFound: number;
      }>(`
          SELECT CASE WHEN
            EXISTS (
              SELECT 1 FROM dbo.AvailabilitySlots
              WHERE SlotDate = @SlotDate AND StartTime = '12:00:00' AND ConsultationMode = 'VIDEO'
                AND StaffProfileId IS NULL
            )
            OR EXISTS (
              SELECT 1 FROM dbo.Holidays WHERE HolidayDate = @SlotDate AND IsFullDayClosed = 1
            )
          THEN 1 ELSE 0 END AS ConflictFound
        `);
      if (conflictRes.recordset[0]?.ConflictFound !== 0) {
        continue;
      }

      try {
        const slotRes = await pool.request().input("SlotDate", sql.Date, candidate).query<{
          AvailabilitySlotId: number;
        }>(`
            INSERT INTO dbo.AvailabilitySlots (SlotDate, StartTime, EndTime, ConsultationMode, MaxCapacity)
            OUTPUT INSERTED.AvailabilitySlotId
            VALUES (@SlotDate, '12:00:00', '12:45:00', 'VIDEO', 1)
          `);
        return {
          slotId: Number(slotRes.recordset[0]!.AvailabilitySlotId),
          slotDate: candidate,
        };
      } catch (insertErr) {
        const errNum = readSqlErrNumber(insertErr);
        // Only retry unique index/constraint collision (2601 UX_AvailabilitySlots_PoolSlot / 2627)
        if (errNum === 2601 || errNum === 2627) {
          continue;
        }
        throw insertErr;
      }
    }

    throw new Error(
      `Failed to insert unique future AvailabilitySlots test fixture after ${MAX_ATTEMPTS} attempts.`,
    );
  }

  it("prevents concurrent double booking on a single-capacity slot", async () => {
    const pool = await getDbPool();
    const c1 = await createTestCustomer("apt1");
    const c2 = await createTestCustomer("apt2");
    const allocated = await insertUniqueFuturePoolSlot(pool);
    createdSlotId = allocated.slotId;
    allocatedSlotDate = allocated.slotDate;

    const attemptBook = (customerId: number, code: string) =>
      withTransaction(async (tx) => {
        const res = await new sql.Request(tx)
          .input("AppointmentCode", sql.VarChar(30), code)
          .input("CustomerProfileId", sql.BigInt, customerId)
          .input("AvailabilitySlotId", sql.BigInt, createdSlotId!)
          .input("ConsultationMode", sql.VarChar(15), "VIDEO")
          .execute("dbo.sp_BookAppointmentSlot");
        return res.recordset[0];
      }, "SERIALIZABLE");

    const results = await Promise.allSettled([
      attemptBook(c1.customerId, `APT-TEST-${testRunId}-1`),
      attemptBook(c2.customerId, `APT-TEST-${testRunId}-2`),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    const bookedRow = (
      fulfilled[0] as PromiseFulfilledResult<{
        AppointmentId: number;
        AppointmentDate: Date;
      }>
    ).value;
    createdAppointmentIds.push(Number(bookedRow.AppointmentId));
    expect(new Date(bookedRow.AppointmentDate).toISOString().slice(0, 10)).toBe(allocatedSlotDate);

    const slotCheck = await pool
      .request()
      .input("SlotId", sql.BigInt, createdSlotId)
      .input("SlotDate", sql.Date, allocatedSlotDate)
      .query<{ BookedCount: number }>(
        "SELECT BookedCount FROM dbo.AvailabilitySlots WHERE AvailabilitySlotId = @SlotId AND SlotDate = @SlotDate",
      );
    expect(slotCheck.recordset[0]?.BookedCount).toBe(1);

    const reason = (rejected[0] as PromiseRejectedResult).reason;
    expect(reason).toBeInstanceOf(AppDatabaseError);
    expect((reason as AppDatabaseError).code).toBe("SLOT_UNAVAILABLE");
  });

  it("prevents negative stock when parallel reservations exceed available quantity", async () => {
    const pool = await getDbPool();
    const cust = await createTestCustomer("inv");

    const itemRes = await pool.request().input("Sku", sql.VarChar(60), `TEST-FAB-${testRunId}`)
      .query<{ InventoryItemId: number }>(`
        INSERT INTO dbo.InventoryItems (ItemType, Sku, NameEn, Unit, ReorderThreshold)
        OUTPUT INSERTED.InventoryItemId
        VALUES ('FABRIC', @Sku, N'Test Silk', 'METER', 1.000)
      `);
    createdInvItemId = Number(itemRes.recordset[0]!.InventoryItemId);

    const varRes = await pool
      .request()
      .input("ItemId", sql.BigInt, createdInvItemId)
      .input("Code", sql.VarChar(60), `TEST-VAR-${testRunId}`).query<{
      InventoryVariantId: number;
    }>(`
        INSERT INTO dbo.InventoryVariants (InventoryItemId, VariantCode, UnitCost, OnHandQuantity, ReservedQuantity)
        OUTPUT INSERTED.InventoryVariantId
        VALUES (@ItemId, @Code, 500.00, 3.000, 0.000)
      `);
    createdInvVarId = Number(varRes.recordset[0]!.InventoryVariantId);

    const ordRes = await pool
      .request()
      .input("OrderNumber", sql.VarChar(30), `ORD-TEST-${testRunId}`)
      .input("CustomerProfileId", sql.BigInt, cust.customerId).query<{ OrderId: number }>(`
        INSERT INTO dbo.Orders (OrderNumber, CustomerProfileId, OrderChannel, Status, SubtotalAmount, TotalAmount, AdvancePolicyPercent, RequiredAdvanceAmount)
        OUTPUT INSERTED.OrderId
        VALUES (@OrderNumber, @CustomerProfileId, 'FABRIC_CART', 'AWAITING_ADVANCE', 1000.00, 1000.00, 25.00, 250.00)
      `);
    createdOrderId = Number(ordRes.recordset[0]!.OrderId);

    const attemptReserve = () =>
      withTransaction(async (tx) => {
        await new sql.Request(tx)
          .input("OrderId", sql.BigInt, createdOrderId!)
          .input("InventoryVariantId", sql.BigInt, createdInvVarId!)
          .input("Quantity", sql.Decimal(12, 3), 2.0)
          .input("PerformedByUserId", sql.BigInt, cust.userId)
          .execute("dbo.sp_ReserveInventoryForOrder");
      }, "SERIALIZABLE");

    // 3.000 meters available; two concurrent 2.000 meter requests -> only ONE succeeds!
    const results = await Promise.allSettled([attemptReserve(), attemptReserve()]);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect(((rejected[0] as PromiseRejectedResult).reason as AppDatabaseError).code).toBe(
      "INSUFFICIENT_STOCK",
    );

    const check = await pool
      .request()
      .input("VarId", sql.BigInt, createdInvVarId)
      .query<{ AvailableQuantity: number; ReservedQuantity: number }>(
        "SELECT AvailableQuantity, ReservedQuantity FROM dbo.InventoryVariants WHERE InventoryVariantId = @VarId",
      );
    expect(check.recordset[0]?.ReservedQuantity).toBe(2);
    expect(check.recordset[0]?.AvailableQuantity).toBe(1);
  });
});
