import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDbPool, getDbPool, sql } from "@/database/connection/pool";
import { AppDatabaseError, withTransaction } from "@/database/connection/tx";

const presetDbName = process.env.DB_NAME;
const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (fs.existsSync(envLocalPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envLocalPath);
}
if (presetDbName) {
  process.env.DB_NAME = presetDbName;
}

const hasDbPassword = Boolean(process.env.DB_PASSWORD);

describe.skipIf(!hasDbPassword)("SQL Server Integration: Transactions & Concurrency", () => {
  const testRunId = crypto.randomBytes(4).toString("hex");
  const createdUserIds: number[] = [];
  const createdCustomerIds: number[] = [];
  let createdOrderId: number | null = null;
  let createdSlotId: number | null = null;
  let createdInvItemId: number | null = null;
  let createdInvVarId: number | null = null;

  beforeAll(async () => {
    const pool = await getDbPool();
    const res = await pool.request().query<{ Ok: number }>("SELECT 1 AS Ok");
    expect(res.recordset[0]?.Ok).toBe(1);
  });

  afterAll(async () => {
    try {
      const pool = await getDbPool();
      const safeDelete = async (stmt: string, bind?: (req: sql.Request) => sql.Request) => {
        try {
          const request = pool.request();
          await (bind ? bind(request) : request).query(stmt);
        } catch {
          // Immutable tables (e.g. StockMovements) deny DELETE to least-privilege app login.
        }
      };
      if (createdOrderId) {
        await safeDelete(
          "DELETE FROM dbo.StockMovements WHERE ReferenceType = 'ORDER' AND ReferenceId = @OrderId",
          (r) => r.input("OrderId", sql.BigInt, createdOrderId),
        );
        await safeDelete("DELETE FROM dbo.MaterialReservations WHERE OrderId = @OrderId", (r) =>
          r.input("OrderId", sql.BigInt, createdOrderId),
        );
        await safeDelete("DELETE FROM dbo.Orders WHERE OrderId = @OrderId", (r) =>
          r.input("OrderId", sql.BigInt, createdOrderId),
        );
      }
      if (createdSlotId) {
        await safeDelete("DELETE FROM dbo.Appointments WHERE AvailabilitySlotId = @SlotId", (r) =>
          r.input("SlotId", sql.BigInt, createdSlotId),
        );
        await safeDelete(
          "DELETE FROM dbo.AvailabilitySlots WHERE AvailabilitySlotId = @SlotId",
          (r) => r.input("SlotId", sql.BigInt, createdSlotId),
        );
      }
      if (createdInvVarId) {
        await safeDelete("DELETE FROM dbo.StockMovements WHERE InventoryVariantId = @VarId", (r) =>
          r.input("VarId", sql.BigInt, createdInvVarId),
        );
        await safeDelete(
          "DELETE FROM dbo.InventoryVariants WHERE InventoryVariantId = @VarId",
          (r) => r.input("VarId", sql.BigInt, createdInvVarId),
        );
      }
      if (createdInvItemId) {
        await safeDelete("DELETE FROM dbo.InventoryItems WHERE InventoryItemId = @ItemId", (r) =>
          r.input("ItemId", sql.BigInt, createdInvItemId),
        );
      }
      for (const cid of createdCustomerIds) {
        await safeDelete("DELETE FROM dbo.CustomerProfiles WHERE CustomerProfileId = @Cid", (r) =>
          r.input("Cid", sql.BigInt, cid),
        );
      }
      for (const uid of createdUserIds) {
        await safeDelete("DELETE FROM dbo.Users WHERE UserId = @Uid", (r) =>
          r.input("Uid", sql.BigInt, uid),
        );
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
    const userId = uRes.recordset[0]!.UserId;
    createdUserIds.push(userId);

    const cRes = await pool
      .request()
      .input("UserId", sql.BigInt, userId)
      .input("FullName", sql.NVarChar(150), `Test Customer ${suffix}`)
      .query<{ CustomerProfileId: number }>(
        "INSERT INTO dbo.CustomerProfiles (UserId, FullName) OUTPUT INSERTED.CustomerProfileId VALUES (@UserId, @FullName)",
      );
    const customerId = cRes.recordset[0]!.CustomerProfileId;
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

  it("prevents concurrent double booking on a single-capacity slot", async () => {
    const pool = await getDbPool();
    const c1 = await createTestCustomer("apt1");
    const c2 = await createTestCustomer("apt2");

    const slotRes = await pool.request().query<{ AvailabilitySlotId: number }>(`
      INSERT INTO dbo.AvailabilitySlots (SlotDate, StartTime, EndTime, ConsultationMode, MaxCapacity)
      OUTPUT INSERTED.AvailabilitySlotId
      VALUES ('2099-12-15', '12:00:00', '12:45:00', 'VIDEO', 1)
    `);
    createdSlotId = slotRes.recordset[0]!.AvailabilitySlotId;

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
    createdInvItemId = itemRes.recordset[0]!.InventoryItemId;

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
    createdInvVarId = varRes.recordset[0]!.InventoryVariantId;

    const ordRes = await pool
      .request()
      .input("OrderNumber", sql.VarChar(30), `ORD-TEST-${testRunId}`)
      .input("CustomerProfileId", sql.BigInt, cust.customerId).query<{ OrderId: number }>(`
        INSERT INTO dbo.Orders (OrderNumber, CustomerProfileId, OrderChannel, Status, SubtotalAmount, TotalAmount, AdvancePolicyPercent, RequiredAdvanceAmount)
        OUTPUT INSERTED.OrderId
        VALUES (@OrderNumber, @CustomerProfileId, 'FABRIC_CART', 'AWAITING_ADVANCE', 1000.00, 1000.00, 25.00, 250.00)
      `);
    createdOrderId = ordRes.recordset[0]!.OrderId;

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
