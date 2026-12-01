import crypto from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  assertIsolatedTestDatabase,
  loadEnvLocalPreservingOverrides,
} from "@/database/connection/env-loader";
import { closeDbPool, getDbPool, sql } from "@/database/connection/pool";
import { AppDatabaseError, withTransaction } from "@/database/connection/tx";
import { clearEnvCacheForTest } from "@/backend/config/env";
import * as razorpayIntegration from "@/backend/integrations/razorpay";
import { GET as healthGet } from "@/app/api/health/route";
import { POST as razorpayWebhookPost } from "@/app/api/webhooks/razorpay/route";
import {
  captureVerifiedGatewayPaymentTx,
  checkoutCartAtomic,
  createPaymentOrderForCustomer,
  executeRefundReconciliationWorkflow,
  expireStaleReservationsBestEffort,
  finalizeRefundSettlementTx,
  requestCustomerCancellation,
  runReservationMaintenanceJob,
  upsertCartItem,
} from "@/database/repositories/commerce.repository";
import { adjustInventoryStock } from "@/database/repositories/admin.repository";

loadEnvLocalPreservingOverrides();
const hasDbPassword = Boolean(process.env.DB_PASSWORD);
if (hasDbPassword) {
  assertIsolatedTestDatabase();
}

describe.skipIf(!hasDbPassword)(
  "Backend Reliability & Concurrency Stress Suite (SQL Server)",
  () => {
    const runId = crypto.randomBytes(4).toString("hex");
    const createdUserIds: number[] = [];
    const createdCustomerIds: number[] = [];
    const createdOrderIds: number[] = [];
    const createdProductIds: number[] = [];
    const createdProdVarIds: number[] = [];
    const createdInvItemIds: number[] = [];
    const createdInvVarIds: number[] = [];
    const createdCouponIds: number[] = [];
    const createdJobRunIds: number[] = [];
    let staffUserId = 0;
    let staffProfileId = 0;

    async function createTestCustomer(tag: string) {
      const pool = await getDbPool();
      const phone = `+9196${crypto.randomInt(10000000, 99999999)}`;
      const u = await pool
        .request()
        .input("Phone", sql.VarChar(20), phone)
        .input("Email", sql.NVarChar(254), `rel_${tag}_${runId}@example.test`).query<{
        UserId: number;
      }>(`
          INSERT INTO dbo.Users (UserType, MobileE164, Email, MobileVerified, EmailVerified, Status, PreferredLocale, ConsentAcceptedAtUtc)
          OUTPUT INSERTED.UserId
          VALUES ('CUSTOMER', @Phone, @Email, 1, 1, 'ACTIVE', 'en', SYSUTCDATETIME())
        `);
      const userId = Number(u.recordset[0]!.UserId);
      createdUserIds.push(userId);

      const cp = await pool
        .request()
        .input("Uid", sql.BigInt, userId)
        .input("Name", sql.NVarChar(150), `Reliability Customer ${tag}`).query<{
        CustomerProfileId: number;
      }>(`
          INSERT INTO dbo.CustomerProfiles (UserId, FullName, PreferredCommunication)
          OUTPUT INSERTED.CustomerProfileId
          VALUES (@Uid, @Name, 'WHATSAPP')
        `);
      const customerProfileId = Number(cp.recordset[0]!.CustomerProfileId);
      createdCustomerIds.push(customerProfileId);
      return { userId, customerProfileId };
    }

    async function createCatalogProductAndStock(tag: string, initialOnHand: number, price = 4000) {
      const pool = await getDbPool();
      const cat = await pool
        .request()
        .query<{ CategoryId: number }>(
          "SELECT TOP 1 CategoryId FROM dbo.Categories WHERE CategoryType = 'GARMENT'",
        );
      const catId = cat.recordset[0]!.CategoryId;

      const prod = await pool
        .request()
        .input("CatId", sql.Int, catId)
        .input("Slug", sql.VarChar(160), `rel-${tag}-${runId}`)
        .input("Pref", sql.VarChar(40), `REL-${tag}-${runId}`)
        .input("Price", sql.Decimal(12, 2), price).query<{ ProductId: number }>(`
          INSERT INTO dbo.Products (CategoryId, ProductType, Slug, SkuPrefix, NameEn, NameHi, DescriptionEn, DescriptionHi, StartingPrice, TaxRatePercent, Status)
          OUTPUT INSERTED.ProductId
          VALUES (@CatId, 'READY_MADE', @Slug, @Pref, N'Stress Test Saree', N'टेस्ट साड़ी', N'Test item', N'टेस्ट', @Price, 5.00, 'PUBLISHED')
        `);
      const productId = Number(prod.recordset[0]!.ProductId);
      createdProductIds.push(productId);

      const pv = await pool
        .request()
        .input("Pid", sql.BigInt, productId)
        .input("Sku", sql.VarChar(50), `REL-PV-${tag}-${runId}`)
        .input("Price", sql.Decimal(12, 2), price).query<{ ProductVariantId: number }>(`
          INSERT INTO dbo.ProductVariants (ProductId, Sku, ColorNameEn, Unit, SellingPrice, IsActive)
          OUTPUT INSERTED.ProductVariantId
          VALUES (@Pid, @Sku, N'Emerald', 'PIECE', @Price, 1)
        `);
      const productVariantId = Number(pv.recordset[0]!.ProductVariantId);
      createdProdVarIds.push(productVariantId);

      const ii = await pool.request().input("Sku", sql.VarChar(50), `REL-II-${tag}-${runId}`)
        .query<{ InventoryItemId: number }>(`
          INSERT INTO dbo.InventoryItems (ItemType, Sku, NameEn, NameHi, Unit, IsActive)
          OUTPUT INSERTED.InventoryItemId
          VALUES ('READY_MADE', @Sku, N'Stress Stock', N'स्टॉक', 'PIECE', 1)
        `);
      const inventoryItemId = Number(ii.recordset[0]!.InventoryItemId);
      createdInvItemIds.push(inventoryItemId);

      const iv = await pool
        .request()
        .input("IiId", sql.BigInt, inventoryItemId)
        .input("PvId", sql.BigInt, productVariantId)
        .input("Code", sql.VarChar(40), `RIV-${tag}-${runId}`)
        .input("Price", sql.Decimal(12, 2), price)
        .input("OnHand", sql.Decimal(12, 3), initialOnHand).query<{ InventoryVariantId: number }>(`
          INSERT INTO dbo.InventoryVariants (InventoryItemId, ProductVariantId, VariantCode, ColorNameEn, UnitCost, SellingPrice, OnHandQuantity, ReservedQuantity)
          OUTPUT INSERTED.InventoryVariantId
          VALUES (@IiId, @PvId, @Code, N'Emerald', 2000.00, @Price, @OnHand, 0.000)
        `);
      const inventoryVariantId = Number(iv.recordset[0]!.InventoryVariantId);
      createdInvVarIds.push(inventoryVariantId);

      return { productId, productVariantId, inventoryItemId, inventoryVariantId };
    }

    beforeAll(async () => {
      process.env.RAZORPAY_KEY_ID = "rzp_test_integration_123";
      process.env.RAZORPAY_KEY_SECRET = "integration_test_razorpay_secret_32bytes";
      process.env.RAZORPAY_WEBHOOK_SECRET = "integration_test_webhook_secret_32bytes";
      clearEnvCacheForTest();

      const pool = await getDbPool();
      const su = await pool
        .request()
        .input("Email", sql.NVarChar(254), `rel_staff_${runId}@example.test`).query<{
        UserId: number;
      }>(`
          INSERT INTO dbo.Users (UserType, Email, EmailVerified, Status, PreferredLocale, ConsentAcceptedAtUtc)
          OUTPUT INSERTED.UserId
          VALUES ('STAFF', @Email, 1, 'ACTIVE', 'en', SYSUTCDATETIME())
        `);
      staffUserId = Number(su.recordset[0]!.UserId);
      createdUserIds.push(staffUserId);

      const sp = await pool
        .request()
        .input("Uid", sql.BigInt, staffUserId)
        .input("Emp", sql.VarChar(30), `EMP-${runId}`).query<{ StaffProfileId: number }>(`
          INSERT INTO dbo.StaffProfiles (UserId, EmployeeCode, FullName, Department, TitleEn, IsActive)
          OUTPUT INSERTED.StaffProfileId
          VALUES (@Uid, @Emp, N'Reliability Admin', N'MANAGEMENT', N'Manager', 1)
        `);
      staffProfileId = Number(sp.recordset[0]!.StaffProfileId);
    });

    afterAll(async () => {
      vi.restoreAllMocks();
      clearEnvCacheForTest();
      try {
        const pool = await getDbPool();
        const safeDelete = async (stmt: string, bind?: (r: sql.Request) => sql.Request) => {
          try {
            const req = pool.request();
            await (bind ? bind(req) : req).query(stmt);
          } catch {
            // Least-privilege runtime login denies DELETE on append-only audit/financial history tables.
          }
        };

        for (const oid of createdOrderIds) {
          for (const stmt of [
            "DELETE FROM dbo.PaymentReconciliations WHERE OrderId = @Id",
            "DELETE FROM dbo.Refunds WHERE OrderId = @Id",
            "DELETE pt FROM dbo.PaymentTransactions pt INNER JOIN dbo.Payments p ON p.PaymentId = pt.PaymentId WHERE p.OrderId = @Id",
            "DELETE FROM dbo.Payments WHERE OrderId = @Id",
            "DELETE FROM dbo.CouponUsage WHERE OrderId = @Id",
            "DELETE FROM dbo.MaterialReservations WHERE OrderId = @Id",
            "DELETE FROM dbo.OrderStatusHistory WHERE OrderId = @Id",
            "DELETE FROM dbo.OrderItems WHERE OrderId = @Id",
            "DELETE FROM dbo.PickupRecords WHERE OrderId = @Id",
            "DELETE FROM dbo.Orders WHERE OrderId = @Id",
          ]) {
            await safeDelete(stmt, (r) => r.input("Id", sql.BigInt, oid));
          }
        }
        for (const cid of createdCouponIds) {
          await safeDelete("DELETE FROM dbo.Coupons WHERE CouponId = @Id", (r) =>
            r.input("Id", sql.Int, cid),
          );
        }
        for (const jid of createdJobRunIds) {
          await safeDelete("DELETE FROM dbo.ScheduledJobRuns WHERE JobRunId = @Id", (r) =>
            r.input("Id", sql.BigInt, jid),
          );
        }
        for (const ivId of createdInvVarIds) {
          await safeDelete(
            "DELETE FROM dbo.InventoryVariants WHERE InventoryVariantId = @Id",
            (r) => r.input("Id", sql.BigInt, ivId),
          );
        }
        for (const iiId of createdInvItemIds) {
          await safeDelete("DELETE FROM dbo.InventoryItems WHERE InventoryItemId = @Id", (r) =>
            r.input("Id", sql.BigInt, iiId),
          );
        }
        for (const pvId of createdProdVarIds) {
          await safeDelete("DELETE FROM dbo.CartItems WHERE ProductVariantId = @Id", (r) =>
            r.input("Id", sql.BigInt, pvId),
          );
          await safeDelete("DELETE FROM dbo.ProductVariants WHERE ProductVariantId = @Id", (r) =>
            r.input("Id", sql.BigInt, pvId),
          );
        }
        for (const pId of createdProductIds) {
          await safeDelete("DELETE FROM dbo.Products WHERE ProductId = @Id", (r) =>
            r.input("Id", sql.BigInt, pId),
          );
        }
        for (const cpId of createdCustomerIds) {
          await safeDelete(
            "DELETE ci FROM dbo.CartItems ci INNER JOIN dbo.Carts c ON c.CartId = ci.CartId WHERE c.CustomerProfileId = @Id",
            (r) => r.input("Id", sql.BigInt, cpId),
          );
          await safeDelete("DELETE FROM dbo.Carts WHERE CustomerProfileId = @Id", (r) =>
            r.input("Id", sql.BigInt, cpId),
          );
          await safeDelete("DELETE FROM dbo.CustomerProfiles WHERE CustomerProfileId = @Id", (r) =>
            r.input("Id", sql.BigInt, cpId),
          );
        }
        if (staffProfileId > 0) {
          await safeDelete("DELETE FROM dbo.StaffProfiles WHERE StaffProfileId = @Id", (r) =>
            r.input("Id", sql.BigInt, staffProfileId),
          );
        }
        for (const uid of createdUserIds) {
          await safeDelete("DELETE FROM dbo.Users WHERE UserId = @Id", (r) =>
            r.input("Id", sql.BigInt, uid),
          );
        }
      } finally {
        await closeDbPool();
      }
    });

    it("prevents overselling under 20 concurrent checkout requests for 10 units in stock", async () => {
      const stock = await createCatalogProductAndStock("oversell20", 10, 4000);
      const customers = await Promise.all(
        Array.from({ length: 20 }, (_, i) => createTestCustomer(`b20_${i}`)),
      );

      for (const c of customers) {
        const added = await upsertCartItem({
          customerProfileId: c.customerProfileId,
          productVariantId: stock.productVariantId,
          quantity: 1,
        });
        expect(added.ok).toBe(true);
      }

      const settled = await Promise.allSettled(
        customers.map((c, idx) =>
          checkoutCartAtomic({
            customerProfileId: c.customerProfileId,
            customerUserId: c.userId,
            idempotencyKey: `stress-20-${runId}-${idx}`,
            paymentOption: "ADVANCE",
          }),
        ),
      );

      const fulfilled = settled.filter(
        (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof checkoutCartAtomic>>> =>
          r.status === "fulfilled",
      );
      const rejected = settled.filter((r): r is PromiseRejectedResult => r.status === "rejected");

      for (const ok of fulfilled) {
        createdOrderIds.push(ok.value.orderId);
      }

      expect(fulfilled).toHaveLength(10);
      expect(rejected).toHaveLength(10);
      for (const rej of rejected) {
        expect(rej.reason).toBeInstanceOf(AppDatabaseError);
        expect((rej.reason as AppDatabaseError).code).toBe("INSUFFICIENT_STOCK");
      }

      const pool = await getDbPool();
      const invCheck = await pool
        .request()
        .input("IvId", sql.BigInt, stock.inventoryVariantId)
        .query<{ OnHandQuantity: number; ReservedQuantity: number; AvailableQuantity: number }>(
          "SELECT OnHandQuantity, ReservedQuantity, AvailableQuantity FROM dbo.InventoryVariants WHERE InventoryVariantId = @IvId",
        );
      expect(invCheck.recordset[0]).toMatchObject({
        OnHandQuantity: 10,
        ReservedQuantity: 10,
        AvailableQuantity: 0,
      });
    }, 30_000);

    it("enforces coupon MaxTotalUses=1 across concurrent checkouts without negative counts", async () => {
      const stock = await createCatalogProductAndStock("coupon5", 5, 5000);
      const customers = await Promise.all(
        Array.from({ length: 5 }, (_, i) => createTestCustomer(`cpn_${i}`)),
      );
      for (const c of customers) {
        await upsertCartItem({
          customerProfileId: c.customerProfileId,
          productVariantId: stock.productVariantId,
          quantity: 1,
        });
      }

      const pool = await getDbPool();
      const couponCode = `STRESS${runId.toUpperCase()}`;
      const insCpn = await pool.request().input("Code", sql.VarChar(40), couponCode).query<{
        CouponId: number;
      }>(`
          INSERT INTO dbo.Coupons (
            Code, DiscountType, DiscountValue, MinOrderAmount,
            MaxTotalUses, StartsAtUtc, ExpiresAtUtc, IsActive
          )
          OUTPUT INSERTED.CouponId
          VALUES (
            @Code, 'FLAT', 500.00, 1000.00,
            1, DATEADD(HOUR, -1, SYSUTCDATETIME()), DATEADD(DAY, 1, SYSUTCDATETIME()), 1
          )
        `);
      const couponId = Number(insCpn.recordset[0]!.CouponId);
      createdCouponIds.push(couponId);

      const results = await Promise.allSettled(
        customers.map((c, idx) =>
          checkoutCartAtomic({
            customerProfileId: c.customerProfileId,
            customerUserId: c.userId,
            couponCode,
            idempotencyKey: `cpn-chk-${runId}-${idx}`,
            paymentOption: "ADVANCE",
          }),
        ),
      );

      for (const res of results) {
        if (res.status === "fulfilled") {
          createdOrderIds.push(res.value.orderId);
        }
      }

      const successes = results.filter((r) => r.status === "fulfilled");
      const couponFailures = results.filter(
        (r) => r.status === "rejected" && (r.reason as Error).message === "INVALID_COUPON",
      );
      expect(successes).toHaveLength(1);
      expect(couponFailures).toHaveLength(4);

      const cpnAfter = await pool
        .request()
        .input("CpnId", sql.Int, couponId)
        .query<{ UsedCount: number }>("SELECT UsedCount FROM dbo.Coupons WHERE CouponId = @CpnId");
      expect(cpnAfter.recordset[0]?.UsedCount).toBe(1);
    }, 20_000);

    it("protects in-flight payment grace window & avoids double expiry under parallel expiry runs", async () => {
      const stock = await createCatalogProductAndStock("expiry", 2, 3000);
      const cust = await createTestCustomer("exp");
      await upsertCartItem({
        customerProfileId: cust.customerProfileId,
        productVariantId: stock.productVariantId,
        quantity: 2,
      });

      const order = await checkoutCartAtomic({
        customerProfileId: cust.customerProfileId,
        customerUserId: cust.userId,
        idempotencyKey: `exp-chk-${runId}`,
        paymentOption: "ADVANCE",
      });
      createdOrderIds.push(order.orderId);

      const pool = await getDbPool();

      // Move reservation expiration into the past AND set payment status to PENDING updated just now -> grace window protects it!
      await pool
        .request()
        .input("OrderId", sql.BigInt, order.orderId)
        .input("PayId", sql.BigInt, order.paymentId).query(`
          UPDATE dbo.MaterialReservations
          SET ExpiresAtUtc = DATEADD(MINUTE, -10, SYSUTCDATETIME())
          WHERE OrderId = @OrderId;
          UPDATE dbo.Payments
          SET Status = 'PENDING', UpdatedAtUtc = SYSUTCDATETIME()
          WHERE PaymentId = @PayId;
        `);

      const guardedCount = await expireStaleReservationsBestEffort({ skipIfLocked: false });
      const stillReserved = await pool
        .request()
        .input("IvId", sql.BigInt, stock.inventoryVariantId)
        .query<{ ReservedQuantity: number }>(
          "SELECT ReservedQuantity FROM dbo.InventoryVariants WHERE InventoryVariantId = @IvId",
        );
      expect(guardedCount).toBeGreaterThanOrEqual(0);
      expect(stillReserved.recordset[0]?.ReservedQuantity).toBe(2);

      // Push Payments.UpdatedAtUtc outside 5-minute grace window and run two parallel expiry passes
      await pool
        .request()
        .input("PayId", sql.BigInt, order.paymentId)
        .query(
          "UPDATE dbo.Payments SET UpdatedAtUtc = DATEADD(MINUTE, -8, SYSUTCDATETIME()) WHERE PaymentId = @PayId",
        );

      const [run1, run2] = await Promise.all([
        expireStaleReservationsBestEffort({ skipIfLocked: true }),
        expireStaleReservationsBestEffort({ skipIfLocked: true }),
      ]);
      expect(run1 + run2).toBeGreaterThanOrEqual(1);

      const afterExpiry = await pool
        .request()
        .input("IvId", sql.BigInt, stock.inventoryVariantId)
        .input("OrderId", sql.BigInt, order.orderId).query<{
        ReservedQuantity: number;
        AvailableQuantity: number;
        OrderStatus: string;
      }>(`
          SELECT iv.ReservedQuantity, iv.AvailableQuantity, o.Status AS OrderStatus
          FROM dbo.InventoryVariants iv
          CROSS JOIN dbo.Orders o
          WHERE iv.InventoryVariantId = @IvId AND o.OrderId = @OrderId
        `);
      expect(afterExpiry.recordset[0]).toMatchObject({
        ReservedQuantity: 0,
        AvailableQuantity: 2,
        OrderStatus: "CANCELLED",
      });
    }, 20_000);

    it("prevents duplicate customer cancellations and keeps ReservedQuantity non-negative", async () => {
      const stock = await createCatalogProductAndStock("dupcan", 3, 2500);
      const cust = await createTestCustomer("dupcan");
      await upsertCartItem({
        customerProfileId: cust.customerProfileId,
        productVariantId: stock.productVariantId,
        quantity: 2,
      });

      const order = await checkoutCartAtomic({
        customerProfileId: cust.customerProfileId,
        customerUserId: cust.userId,
        idempotencyKey: `dupcan-${runId}`,
        paymentOption: "ADVANCE",
      });
      createdOrderIds.push(order.orderId);

      const [c1, c2] = await Promise.all([
        requestCustomerCancellation({
          orderId: order.orderId,
          customerProfileId: cust.customerProfileId,
          actorUserId: cust.userId,
          reason: "Changed mind 1",
        }),
        requestCustomerCancellation({
          orderId: order.orderId,
          customerProfileId: cust.customerProfileId,
          actorUserId: cust.userId,
          reason: "Changed mind 2",
        }),
      ]);

      const okCount = [c1, c2].filter((x) => x.ok).length;
      const conflictCount = [c1, c2].filter((x) => !x.ok).length;
      expect(okCount).toBe(1);
      expect(conflictCount).toBe(1);

      const pool = await getDbPool();
      const iv = await pool
        .request()
        .input("IvId", sql.BigInt, stock.inventoryVariantId)
        .query<{ OnHandQuantity: number; ReservedQuantity: number; AvailableQuantity: number }>(
          "SELECT OnHandQuantity, ReservedQuantity, AvailableQuantity FROM dbo.InventoryVariants WHERE InventoryVariantId = @IvId",
        );
      expect(iv.recordset[0]).toMatchObject({
        OnHandQuantity: 3,
        ReservedQuantity: 0,
        AvailableQuantity: 3,
      });
    });

    it("enforces inventory consumption idempotency via sp_ConsumeInventoryForOrder and guards admin stock reductions", async () => {
      const stock = await createCatalogProductAndStock("consume", 4, 3000);
      const cust = await createTestCustomer("consume");
      await upsertCartItem({
        customerProfileId: cust.customerProfileId,
        productVariantId: stock.productVariantId,
        quantity: 2,
      });

      const order = await checkoutCartAtomic({
        customerProfileId: cust.customerProfileId,
        customerUserId: cust.userId,
        idempotencyKey: `cons-${runId}`,
        paymentOption: "ADVANCE",
      });
      createdOrderIds.push(order.orderId);

      // Admin cannot reduce stock below ReservedQuantity (2) -> -3 from OnHand 4 leaves 1 < 2 -> rejected!
      const badAdj = await adjustInventoryStock({
        inventoryVariantId: stock.inventoryVariantId,
        staffProfileId,
        staffUserId,
        quantityDelta: -3,
        reason: "Audit shrinkage check",
      });
      expect(badAdj.ok).toBe(false);

      // Calling sp_ConsumeInventoryForOrder twice must only deduct once (OnHand 4->2, Reserved 2->0)
      await withTransaction(async (tx) => {
        await new sql.Request(tx)
          .input("OrderId", sql.BigInt, order.orderId)
          .input("PerformedByUserId", sql.BigInt, staffUserId)
          .execute("dbo.sp_ConsumeInventoryForOrder");
      }, "SERIALIZABLE");

      await withTransaction(async (tx) => {
        await new sql.Request(tx)
          .input("OrderId", sql.BigInt, order.orderId)
          .input("PerformedByUserId", sql.BigInt, staffUserId)
          .execute("dbo.sp_ConsumeInventoryForOrder");
      }, "SERIALIZABLE");

      const pool = await getDbPool();
      const iv = await pool
        .request()
        .input("IvId", sql.BigInt, stock.inventoryVariantId)
        .query<{ OnHandQuantity: number; ReservedQuantity: number; AvailableQuantity: number }>(
          "SELECT OnHandQuantity, ReservedQuantity, AvailableQuantity FROM dbo.InventoryVariants WHERE InventoryVariantId = @IvId",
        );
      expect(iv.recordset[0]).toMatchObject({
        OnHandQuantity: 2,
        ReservedQuantity: 0,
        AvailableQuantity: 2,
      });
    });

    it("prevents dual Razorpay orders under concurrent multi-tab /create-order requests and deduplicates capture races", async () => {
      const stock = await createCatalogProductAndStock("multitab", 2, 5000);
      const cust = await createTestCustomer("multitab");
      await upsertCartItem({
        customerProfileId: cust.customerProfileId,
        productVariantId: stock.productVariantId,
        quantity: 1,
      });

      const order = await checkoutCartAtomic({
        customerProfileId: cust.customerProfileId,
        customerUserId: cust.userId,
        idempotencyKey: `mt-${runId}`,
        paymentOption: "ADVANCE",
      });
      createdOrderIds.push(order.orderId);

      let gatewayOrderCalls = 0;
      const spy = vi
        .spyOn(razorpayIntegration, "createRazorpayOrder")
        .mockImplementation(async ({ amountPaise }) => {
          gatewayOrderCalls += 1;
          await new Promise((r) => setTimeout(r, 80));
          return {
            id: `order_rzp_${runId}_${gatewayOrderCalls}`,
            amount: amountPaise,
            currency: "INR",
          };
        });

      const [t1, t2, t3] = await Promise.all([
        createPaymentOrderForCustomer({
          customerProfileId: cust.customerProfileId,
          orderId: order.orderId,
          purpose: "ADVANCE",
          idempotencyKey: `tab1-${runId}`,
        }),
        createPaymentOrderForCustomer({
          customerProfileId: cust.customerProfileId,
          orderId: order.orderId,
          purpose: "ADVANCE",
          idempotencyKey: `tab2-${runId}`,
        }),
        createPaymentOrderForCustomer({
          customerProfileId: cust.customerProfileId,
          orderId: order.orderId,
          purpose: "ADVANCE",
          idempotencyKey: `tab3-${runId}`,
        }),
      ]);

      // Only 1 gateway order is ever created; concurrent tabs get PAYMENT_CREATION_IN_PROGRESS
      expect(gatewayOrderCalls).toBe(1);
      const createdTabs = [t1, t2, t3].filter((x) => x.ok);
      const busyTabs = [t1, t2, t3].filter(
        (x) => !x.ok && x.code === "PAYMENT_CREATION_IN_PROGRESS",
      );
      expect(createdTabs).toHaveLength(1);
      expect(busyTabs).toHaveLength(2);

      // Re-invoking with a DIFFERENT tab key after creation returns the same open Razorpay order cleanly!
      const followUpTab = await createPaymentOrderForCustomer({
        customerProfileId: cust.customerProfileId,
        orderId: order.orderId,
        purpose: "ADVANCE",
        idempotencyKey: `tab4-${runId}`,
      });
      expect(followUpTab.ok).toBe(true);
      if (followUpTab.ok && createdTabs[0] && createdTabs[0].ok) {
        expect(followUpTab.razorpayOrderId).toBe(createdTabs[0].razorpayOrderId);
      }
      expect(gatewayOrderCalls).toBe(1);
      spy.mockRestore();

      const gwOrderId = createdTabs[0]!.ok ? createdTabs[0]!.razorpayOrderId! : "";
      const gwPaymentId = `pay_rzp_${runId}_cap`;

      // Simultaneous client verify & webhook capture race on the same payment
      const [capClient, capWebhook] = await Promise.all([
        withTransaction(
          (tx) =>
            captureVerifiedGatewayPaymentTx(tx, {
              source: "CLIENT_VERIFY",
              paymentId: order.paymentId,
              customerProfileId: cust.customerProfileId,
              actorUserId: cust.userId,
              razorpayOrderId: gwOrderId,
              razorpayPaymentId: gwPaymentId,
              gatewayMethod: "upi",
            }),
          "SERIALIZABLE",
        ),
        withTransaction(
          (tx) =>
            captureVerifiedGatewayPaymentTx(tx, {
              source: "WEBHOOK",
              razorpayOrderId: gwOrderId,
              razorpayPaymentId: gwPaymentId,
              gatewayMethod: "upi",
              gatewayAmountPaise: createdTabs[0]!.ok ? createdTabs[0]!.amountPaise : 0,
              gatewayCurrency: "INR",
            }),
          "SERIALIZABLE",
        ),
      ]);

      expect(capClient.ok).toBe(true);
      expect(capWebhook.ok).toBe(true);
      if (capClient.ok && capWebhook.ok) {
        expect([capClient.alreadyCaptured, capWebhook.alreadyCaptured].sort()).toEqual([
          false,
          true,
        ]);
      }

      const pool = await getDbPool();
      const ordCheck = await pool
        .request()
        .input("OrderId", sql.BigInt, order.orderId)
        .query<{ PaidAmount: number; Status: string; RequiredAdvanceAmount: number }>(
          "SELECT PaidAmount, Status, RequiredAdvanceAmount FROM dbo.Orders WHERE OrderId = @OrderId",
        );
      // Advance (25%) paid once and status transitioned to MATERIAL_PREPARATION
      expect(ordCheck.recordset[0]?.PaidAmount).toBe(Number(order.expectedPayNow));
      expect(ordCheck.recordset[0]?.Status).toBe("MATERIAL_PREPARATION");
    }, 25_000);

    it("flags late capture after cancellation in PaymentReconciliations + creates PENDING_APPROVAL refund without breaching CHECK constraints", async () => {
      const stock = await createCatalogProductAndStock("latecap", 1, 4000);
      const cust = await createTestCustomer("latecap");
      await upsertCartItem({
        customerProfileId: cust.customerProfileId,
        productVariantId: stock.productVariantId,
        quantity: 1,
      });

      const order = await checkoutCartAtomic({
        customerProfileId: cust.customerProfileId,
        customerUserId: cust.userId,
        idempotencyKey: `late-${runId}`,
        paymentOption: "ADVANCE",
      });
      createdOrderIds.push(order.orderId);

      const spy = vi.spyOn(razorpayIntegration, "createRazorpayOrder").mockResolvedValue({
        id: `order_late_${runId}`,
        amount: Math.round(Number(order.expectedPayNow) * 100),
        currency: "INR",
      });
      const created = await createPaymentOrderForCustomer({
        customerProfileId: cust.customerProfileId,
        orderId: order.orderId,
        purpose: "ADVANCE",
        idempotencyKey: `late-pay-${runId}`,
      });
      spy.mockRestore();
      expect(created.ok).toBe(true);

      // Customer cancels order while Razorpay checkout was open
      const cancelled = await requestCustomerCancellation({
        orderId: order.orderId,
        customerProfileId: cust.customerProfileId,
        actorUserId: cust.userId,
        reason: "Cancelled before webhook arrival",
      });
      expect(cancelled.ok).toBe(true);

      // Late webhook payment.captured arrives after cancellation
      const capLate = await withTransaction(
        (tx) =>
          captureVerifiedGatewayPaymentTx(tx, {
            source: "WEBHOOK",
            razorpayOrderId: `order_late_${runId}`,
            razorpayPaymentId: `pay_late_${runId}`,
            gatewayMethod: "card",
            gatewayAmountPaise: Math.round(Number(order.expectedPayNow) * 100),
            gatewayCurrency: "INR",
          }),
        "SERIALIZABLE",
      );

      expect(capLate.ok).toBe(false);
      if (!capLate.ok) {
        expect(capLate.code).toBe("RECONCILIATION_REQUIRED");
        expect(capLate.issueType).toBe("LATE_CAPTURE_AFTER_CANCEL");
      }

      const pool = await getDbPool();
      const rec = await pool.request().input("OrderId", sql.BigInt, order.orderId).query<{
        IssueType: string;
        Status: string;
        RefundId: number | null;
      }>(`
          SELECT TOP 1 IssueType, Status, RefundId
          FROM dbo.PaymentReconciliations
          WHERE OrderId = @OrderId
          ORDER BY ReconciliationId DESC
        `);
      const recRefundId = Number(rec.recordset[0]?.RefundId ?? 0);
      expect(rec.recordset[0]?.IssueType).toBe("LATE_CAPTURE_AFTER_CANCEL");
      expect(rec.recordset[0]?.Status).toBe("OPEN");
      expect(recRefundId).toBeGreaterThan(0);

      // Ensure PaidAmount stayed 0 (not added to cancelled order) and settlement of that auto refund safely succeeds
      const settled = await withTransaction(
        (tx) =>
          finalizeRefundSettlementTx(tx, {
            refundId: recRefundId,
            gatewayRefundId: `rfnd_late_${runId}`,
            targetStatus: "REFUNDED",
            actorUserId: staffUserId,
          }),
        "SERIALIZABLE",
      );
      expect(settled.found).toBe(true);
      expect(settled.alreadyFinalized).toBe(false);

      // Duplicate finalize call does not subtract twice or fail
      const settledDup = await withTransaction(
        (tx) =>
          finalizeRefundSettlementTx(tx, {
            refundId: recRefundId,
            gatewayRefundId: `rfnd_late_${runId}`,
            targetStatus: "REFUNDED",
          }),
        "SERIALIZABLE",
      );
      expect(settledDup.alreadyFinalized).toBe(true);
    }, 20_000);

    it("recovers from out-of-order FAILED -> CAPTURED payment events and records ScheduledJobRuns audit trail", async () => {
      const stock = await createCatalogProductAndStock("outorder", 1, 2000);
      const cust = await createTestCustomer("outorder");
      await upsertCartItem({
        customerProfileId: cust.customerProfileId,
        productVariantId: stock.productVariantId,
        quantity: 1,
      });

      const order = await checkoutCartAtomic({
        customerProfileId: cust.customerProfileId,
        customerUserId: cust.userId,
        idempotencyKey: `ooo-${runId}`,
        paymentOption: "FULL_PAYMENT",
      });
      createdOrderIds.push(order.orderId);

      const fullPaise = Math.round(Number(order.expectedPayNow) * 100);
      const spy = vi.spyOn(razorpayIntegration, "createRazorpayOrder").mockResolvedValue({
        id: `order_ooo_${runId}`,
        amount: fullPaise,
        currency: "INR",
      });
      await createPaymentOrderForCustomer({
        customerProfileId: cust.customerProfileId,
        orderId: order.orderId,
        purpose: "FULL_PAYMENT",
        idempotencyKey: `ooo-pay-${runId}`,
      });
      spy.mockRestore();

      // Simulate webhook payment.failed arriving before delayed payment.captured
      const pool = await getDbPool();
      await pool.request().input("PayId", sql.BigInt, order.paymentId).query(`
          UPDATE dbo.Payments SET Status = 'FAILED', UpdatedAtUtc = SYSUTCDATETIME() WHERE PaymentId = @PayId;
          UPDATE dbo.PaymentTransactions SET Status = 'FAILED' WHERE PaymentId = @PayId;
        `);

      // Verify AMOUNT_MISMATCH protection rejects mismatched gateway amount cleanly
      const mismatchAttempt = await withTransaction(
        (tx) =>
          captureVerifiedGatewayPaymentTx(tx, {
            source: "WEBHOOK",
            razorpayOrderId: `order_ooo_${runId}`,
            razorpayPaymentId: `pay_ooo_bad_${runId}`,
            gatewayMethod: "upi",
            gatewayAmountPaise: fullPaise + 500,
            gatewayCurrency: "INR",
          }),
        "SERIALIZABLE",
      );
      expect(mismatchAttempt.ok).toBe(false);
      if (!mismatchAttempt.ok) {
        expect(mismatchAttempt.code).toBe("AMOUNT_MISMATCH");
      }

      const recovered = await withTransaction(
        (tx) =>
          captureVerifiedGatewayPaymentTx(tx, {
            source: "WEBHOOK",
            razorpayOrderId: `order_ooo_${runId}`,
            razorpayPaymentId: `pay_ooo_${runId}`,
            gatewayMethod: "upi",
            gatewayAmountPaise: fullPaise,
            gatewayCurrency: "INR",
          }),
        "SERIALIZABLE",
      );
      expect(recovered.ok).toBe(true);

      const jobRes = await runReservationMaintenanceJob({
        batchSize: 25,
        triggerSource: "INTEGRATION_TEST",
      });
      expect(jobRes.ok).toBe(true);
      if (jobRes.jobRunId) createdJobRunIds.push(jobRes.jobRunId);

      const jobRow = await pool
        .request()
        .input("Jid", sql.BigInt, jobRes.jobRunId)
        .query<{ Status: string; TriggerSource: string }>(
          "SELECT Status, TriggerSource FROM dbo.ScheduledJobRuns WHERE JobRunId = @Jid",
        );
      expect(jobRow.recordset[0]).toMatchObject({
        Status: "SUCCEEDED",
        TriggerSource: "INTEGRATION_TEST",
      });

      // Verify partial QUALITY_REMEDY refund keeps active order status intact
      const insPartialRef = await pool
        .request()
        .input("PayId", sql.BigInt, order.paymentId)
        .input("OrderId", sql.BigInt, order.orderId)
        .input("StaffUid", sql.BigInt, staffUserId).query<{ RefundId: number }>(`
          INSERT INTO dbo.Refunds (PaymentId, OrderId, RequestedByUserId, RefundAmount, ReasonCode, ReasonNotes, Status)
          OUTPUT INSERTED.RefundId
          VALUES (@PayId, @OrderId, @StaffUid, 200.00, 'QUALITY_REMEDY', N'Goodwill stitch remedy', 'APPROVED')
        `);
      const partialRefundId = Number(insPartialRef.recordset[0]!.RefundId);
      const partialSettled = await withTransaction(
        (tx) =>
          finalizeRefundSettlementTx(tx, {
            refundId: partialRefundId,
            gatewayRefundId: `rfnd_partial_${runId}`,
            targetStatus: "REFUNDED",
            actorUserId: staffUserId,
          }),
        "SERIALIZABLE",
      );
      expect(partialSettled.found).toBe(true);
      expect(partialSettled.fullOrderRefunded).toBe(false);
      const ordAfterPartial = await pool
        .request()
        .input("OrderId", sql.BigInt, order.orderId)
        .query<{ Status: string; PaidAmount: number }>(
          "SELECT Status, PaidAmount FROM dbo.Orders WHERE OrderId = @OrderId",
        );
      expect(ordAfterPartial.recordset[0]?.Status).toBe("MATERIAL_PREPARATION");
      expect(ordAfterPartial.recordset[0]?.PaidAmount).toBe(
        Number((Number(order.expectedPayNow) - 200).toFixed(2)),
      );
    }, 20_000);

    it("automatically detects and retries a genuine SQL Server 1205 cycle deadlock in withTransaction", async () => {
      const sA = await createCatalogProductAndStock("dl_a", 5, 1000);
      const sB = await createCatalogProductAndStock("dl_b", 5, 1000);

      let txAReadyResolve!: () => void;
      let txBReadyResolve!: () => void;
      const txAReady = new Promise<void>((r) => (txAReadyResolve = r));
      const txBReady = new Promise<void>((r) => (txBReadyResolve = r));

      let attemptsA = 0;
      let attemptsB = 0;

      const workerA = withTransaction(
        async (tx) => {
          attemptsA += 1;
          await new sql.Request(tx)
            .input("Id", sql.BigInt, sA.inventoryVariantId)
            .query(
              "UPDATE dbo.InventoryVariants SET ReservedQuantity = ReservedQuantity WHERE InventoryVariantId = @Id",
            );
          if (attemptsA === 1) {
            txAReadyResolve();
            await txBReady;
          }
          await new sql.Request(tx)
            .input("Id", sql.BigInt, sB.inventoryVariantId)
            .query(
              "UPDATE dbo.InventoryVariants SET ReservedQuantity = ReservedQuantity WHERE InventoryVariantId = @Id",
            );
          return "A_OK";
        },
        { isolation: "SERIALIZABLE", maxRetries: 4, operationName: "deadlock_cycle_A" },
      );

      const workerB = withTransaction(
        async (tx) => {
          attemptsB += 1;
          await new sql.Request(tx)
            .input("Id", sql.BigInt, sB.inventoryVariantId)
            .query(
              "UPDATE dbo.InventoryVariants SET ReservedQuantity = ReservedQuantity WHERE InventoryVariantId = @Id",
            );
          if (attemptsB === 1) {
            txBReadyResolve();
            await txAReady;
          }
          await new sql.Request(tx)
            .input("Id", sql.BigInt, sA.inventoryVariantId)
            .query(
              "UPDATE dbo.InventoryVariants SET ReservedQuantity = ReservedQuantity WHERE InventoryVariantId = @Id",
            );
          return "B_OK";
        },
        { isolation: "SERIALIZABLE", maxRetries: 4, operationName: "deadlock_cycle_B" },
      );

      const [resA, resB] = await Promise.all([workerA, workerB]);
      expect(resA).toBe("A_OK");
      expect(resB).toBe("B_OK");
      // One of the two workers had to be picked as SQL Server victim (1205) and transparently retried
      expect(attemptsA + attemptsB).toBeGreaterThanOrEqual(3);
    }, 20_000);

    async function createCapturedRefundScenario(
      tag: string,
      opts: { refundStatus?: string; refundAmount?: number; gatewayRefundId?: string | null } = {},
    ) {
      const stock = await createCatalogProductAndStock(tag, 1, 2000);
      const cust = await createTestCustomer(tag);
      await upsertCartItem({
        customerProfileId: cust.customerProfileId,
        productVariantId: stock.productVariantId,
        quantity: 1,
      });
      const order = await checkoutCartAtomic({
        customerProfileId: cust.customerProfileId,
        customerUserId: cust.userId,
        idempotencyKey: `ref21-${tag}-${runId}`,
        paymentOption: "FULL_PAYMENT",
      });
      createdOrderIds.push(order.orderId);

      const fullPaise = Math.round(Number(order.expectedPayNow) * 100);
      const rzpOrderId = `order_r21_${tag}_${runId}`;
      const rzpPaymentId = `pay_r21_${tag}_${runId}`;
      const orderSpy = vi.spyOn(razorpayIntegration, "createRazorpayOrder").mockResolvedValue({
        id: rzpOrderId,
        amount: fullPaise,
        currency: "INR",
      });
      try {
        await createPaymentOrderForCustomer({
          customerProfileId: cust.customerProfileId,
          orderId: order.orderId,
          purpose: "FULL_PAYMENT",
          idempotencyKey: `ref21-pay-${tag}-${runId}`,
        });
      } finally {
        orderSpy.mockRestore();
      }

      const cap = await withTransaction(
        (tx) =>
          captureVerifiedGatewayPaymentTx(tx, {
            source: "WEBHOOK",
            razorpayOrderId: rzpOrderId,
            razorpayPaymentId: rzpPaymentId,
            gatewayMethod: "upi",
            gatewayAmountPaise: fullPaise,
            gatewayCurrency: "INR",
          }),
        "SERIALIZABLE",
      );
      expect(cap.ok).toBe(true);

      const pool = await getDbPool();
      const refundAmount = opts.refundAmount ?? 200;
      const refundStatus = opts.refundStatus ?? "APPROVED";
      const insRef = await pool
        .request()
        .input("PayId", sql.BigInt, order.paymentId)
        .input("OrderId", sql.BigInt, order.orderId)
        .input("StaffUid", sql.BigInt, staffUserId)
        .input("StaffId", sql.BigInt, staffProfileId)
        .input("Amt", sql.Decimal(12, 2), refundAmount)
        .input("Status", sql.VarChar(25), refundStatus)
        .input("GwRef", sql.VarChar(100), opts.gatewayRefundId ?? null).query<{
        RefundId: number;
      }>(`
          INSERT INTO dbo.Refunds (PaymentId, OrderId, RequestedByUserId, ApprovedByStaffId, RefundAmount, ReasonCode, ReasonNotes, Status, GatewayRefundId)
          OUTPUT INSERTED.RefundId
          VALUES (@PayId, @OrderId, @StaffUid, @StaffId, @Amt, 'QUALITY_REMEDY', N'Phase 2.1 refund test', @Status, @GwRef)
        `);
      const refundId = Number(insRef.recordset[0]!.RefundId);
      return {
        orderId: order.orderId,
        paymentId: order.paymentId,
        refundId,
        rzpPaymentId,
        expectedPayNow: Number(order.expectedPayNow),
        refundAmount,
      };
    }

    it("prevents duplicate gateway refund on simultaneous RETRY_GATEWAY requests via atomic DB lease", async () => {
      const scenario = await createCapturedRefundScenario("concurrent_retry", {
        refundStatus: "FAILED",
      });

      const listSpy = vi
        .spyOn(razorpayIntegration, "fetchRazorpayPaymentRefunds")
        .mockImplementation(async () => {
          await new Promise((r) => setTimeout(r, 80));
          return [];
        });
      const createSpy = vi
        .spyOn(razorpayIntegration, "createRazorpayRefund")
        .mockResolvedValue({ id: `rfnd_conc_${runId}`, status: "processed" });

      try {
        const [r1, r2] = await Promise.all([
          executeRefundReconciliationWorkflow({
            refundId: scenario.refundId,
            action: "RETRY_GATEWAY",
            actorUserId: staffUserId,
            staffProfileId,
            notes: "Worker 1 retry",
          }),
          executeRefundReconciliationWorkflow({
            refundId: scenario.refundId,
            action: "RETRY_GATEWAY",
            actorUserId: staffUserId,
            staffProfileId,
            notes: "Worker 2 retry",
          }),
        ]);

        const okResults = [r1, r2].filter((r) => r.ok);
        const failResults = [r1, r2].filter((r) => !r.ok);
        expect(okResults).toHaveLength(1);
        expect(failResults).toHaveLength(1);
        expect(createSpy).toHaveBeenCalledTimes(1);

        if (!failResults[0]!.ok) {
          expect(failResults[0]!.status).toBe(409);
          expect(failResults[0]!.code).toBe("REFUND_RETRY_IN_PROGRESS");
        }

        const pool = await getDbPool();
        const refRow = await pool
          .request()
          .input("RefId", sql.BigInt, scenario.refundId)
          .query<{ Status: string; GatewayRefundId: string | null }>(
            "SELECT Status, GatewayRefundId FROM dbo.Refunds WHERE RefundId = @RefId",
          );
        expect(refRow.recordset[0]).toMatchObject({
          Status: "REFUNDED",
          GatewayRefundId: `rfnd_conc_${runId}`,
        });
      } finally {
        listSpy.mockRestore();
        createSpy.mockRestore();
      }
    }, 20_000);

    it("fails closed on Razorpay lookup errors without invoking createRazorpayRefund and settles when lookup finds processed refund", async () => {
      const scenario = await createCapturedRefundScenario("lookup_fail", {
        refundStatus: "FAILED",
      });

      const listSpy = vi
        .spyOn(razorpayIntegration, "fetchRazorpayPaymentRefunds")
        .mockRejectedValueOnce(
          Object.assign(new Error("Razorpay GET timeout"), { statusCode: 504 }),
        );
      const createSpy = vi.spyOn(razorpayIntegration, "createRazorpayRefund");

      try {
        const failedLookup = await executeRefundReconciliationWorkflow({
          refundId: scenario.refundId,
          action: "RETRY_GATEWAY",
          actorUserId: staffUserId,
          staffProfileId,
        });

        expect(failedLookup.ok).toBe(false);
        if (!failedLookup.ok) {
          expect(failedLookup.status).toBe(502);
          expect(failedLookup.code).toBe("GATEWAY_LOOKUP_FAILED");
          expect(failedLookup.reconciliationId).toBeGreaterThan(0);
        }
        expect(createSpy).not.toHaveBeenCalled();

        const pool = await getDbPool();
        const refAfterFail = await pool
          .request()
          .input("RefId", sql.BigInt, scenario.refundId)
          .query<{ Status: string }>("SELECT Status FROM dbo.Refunds WHERE RefundId = @RefId");
        expect(refAfterFail.recordset[0]?.Status).toBe("FAILED");

        // Now gateway recovers and returns an existing processed refund for this RefundId
        listSpy.mockResolvedValueOnce([
          {
            id: `rfnd_recovered_${runId}`,
            amount: 20000,
            status: "processed",
            notes: { refundId: String(scenario.refundId) },
          },
        ]);

        const recovered = await executeRefundReconciliationWorkflow({
          refundId: scenario.refundId,
          action: "RETRY_GATEWAY",
          actorUserId: staffUserId,
          staffProfileId,
        });

        expect(recovered.ok).toBe(true);
        if (recovered.ok) {
          expect(recovered.status).toBe("REFUNDED");
          expect(recovered.gatewayRefundId).toBe(`rfnd_recovered_${runId}`);
        }
        expect(createSpy).not.toHaveBeenCalled();

        const openRecs = await pool
          .request()
          .input("RefId", sql.BigInt, scenario.refundId)
          .query<{ Cnt: number }>(
            "SELECT COUNT(1) AS Cnt FROM dbo.PaymentReconciliations WHERE RefundId = @RefId AND Status IN ('OPEN', 'UNDER_REVIEW')",
          );
        expect(openRecs.recordset[0]?.Cnt).toBe(0);
      } finally {
        listSpy.mockRestore();
        createSpy.mockRestore();
      }
    }, 20_000);

    it("keeps PROCESSING + flags STUCK_REFUND on ambiguous createRazorpayRefund timeout and recovers expired crash leases safely", async () => {
      const scenario = await createCapturedRefundScenario("crash_lease", {
        refundStatus: "APPROVED",
      });

      const listSpy = vi
        .spyOn(razorpayIntegration, "fetchRazorpayPaymentRefunds")
        .mockResolvedValueOnce([]);
      const createSpy = vi
        .spyOn(razorpayIntegration, "createRazorpayRefund")
        .mockRejectedValueOnce(
          Object.assign(new Error("Gateway timeout"), { isGatewayTimeout: true, statusCode: 504 }),
        );

      try {
        const ambiguousRes = await executeRefundReconciliationWorkflow({
          refundId: scenario.refundId,
          action: "RETRY_GATEWAY",
          actorUserId: staffUserId,
          staffProfileId,
          leaseSeconds: 120,
        });

        expect(ambiguousRes.ok).toBe(false);
        if (!ambiguousRes.ok) {
          expect(ambiguousRes.status).toBe(504);
          expect(ambiguousRes.code).toBe("GATEWAY_REFUND_AMBIGUOUS");
          expect(ambiguousRes.reconciliationId).toBeGreaterThan(0);
        }

        // Unexpired PROCESSING lease blocks immediate blind retry
        const blocked = await executeRefundReconciliationWorkflow({
          refundId: scenario.refundId,
          action: "RETRY_GATEWAY",
          actorUserId: staffUserId,
          staffProfileId,
          leaseSeconds: 120,
        });
        expect(blocked.ok).toBe(false);
        if (!blocked.ok) {
          expect(blocked.status).toBe(409);
          expect(blocked.code).toBe("REFUND_RETRY_IN_PROGRESS");
        }

        // Simulate worker crash & lease expiration (backdate UpdatedAtUtc by 180s)
        const pool = await getDbPool();
        await pool.request().input("RefId", sql.BigInt, scenario.refundId).query(`
            UPDATE dbo.Refunds
            SET UpdatedAtUtc = DATEADD(SECOND, -180, SYSUTCDATETIME())
            WHERE RefundId = @RefId
          `);

        listSpy.mockResolvedValueOnce([]);
        createSpy.mockResolvedValueOnce({ id: `rfnd_reclaimed_${runId}`, status: "processed" });

        const reclaimed = await executeRefundReconciliationWorkflow({
          refundId: scenario.refundId,
          action: "RETRY_GATEWAY",
          actorUserId: staffUserId,
          staffProfileId,
          leaseSeconds: 120,
        });
        expect(reclaimed.ok).toBe(true);
        if (reclaimed.ok) {
          expect(reclaimed.status).toBe("REFUNDED");
          expect(reclaimed.gatewayRefundId).toBe(`rfnd_reclaimed_${runId}`);
        }
      } finally {
        listSpy.mockRestore();
        createSpy.mockRestore();
      }
    }, 20_000);

    it("blocks stale workers via expectedClaimUpdatedAtUtc fence without overwriting newer state", async () => {
      const scenario = await createCapturedRefundScenario("stale_fence", {
        refundStatus: "PROCESSING",
      });
      const pool = await getDbPool();
      const stampRes = await pool
        .request()
        .input("RefId", sql.BigInt, scenario.refundId)
        .query<{ UpdatedAtUtc: Date }>(
          "SELECT UpdatedAtUtc FROM dbo.Refunds WHERE RefundId = @RefId",
        );
      const staleClaimTime = new Date(stampRes.recordset[0]!.UpdatedAtUtc);

      // Move row forward with a newer claim timestamp
      await new Promise((r) => setTimeout(r, 30));
      await pool
        .request()
        .input("RefId", sql.BigInt, scenario.refundId)
        .query("UPDATE dbo.Refunds SET UpdatedAtUtc = SYSUTCDATETIME() WHERE RefundId = @RefId");

      const staleAttempt = await withTransaction(
        (tx) =>
          finalizeRefundSettlementTx(tx, {
            refundId: scenario.refundId,
            gatewayRefundId: `rfnd_stale_${runId}`,
            targetStatus: "REFUNDED",
            actorUserId: staffUserId,
            expectedClaimUpdatedAtUtc: staleClaimTime,
          }),
        "SERIALIZABLE",
      );

      expect(staleAttempt.found).toBe(true);
      expect(staleAttempt.staleClaim).toBe(true);

      const refAfter = await pool
        .request()
        .input("RefId", sql.BigInt, scenario.refundId)
        .query<{ Status: string; GatewayRefundId: string | null }>(
          "SELECT Status, GatewayRefundId FROM dbo.Refunds WHERE RefundId = @RefId",
        );
      expect(refAfter.recordset[0]).toMatchObject({
        Status: "PROCESSING",
        GatewayRefundId: null,
      });
    }, 20_000);

    it("records idempotent OTHER reconciliation and preserves REFUNDED balance on contradictory refund.failed webhook", async () => {
      const gwRefundId = `rfnd_contra_${runId}`;
      const scenario = await createCapturedRefundScenario("contra_wh", {
        refundStatus: "APPROVED",
        refundAmount: 200,
      });

      const settled = await withTransaction(
        (tx) =>
          finalizeRefundSettlementTx(tx, {
            refundId: scenario.refundId,
            gatewayRefundId: gwRefundId,
            targetStatus: "REFUNDED",
            actorUserId: staffUserId,
          }),
        "SERIALIZABLE",
      );
      expect(settled.status).toBe("REFUNDED");

      const pool = await getDbPool();
      const beforeOrd = await pool
        .request()
        .input("OrderId", sql.BigInt, scenario.orderId)
        .query<{ PaidAmount: number; Status: string }>(
          "SELECT PaidAmount, Status FROM dbo.Orders WHERE OrderId = @OrderId",
        );

      const sendWebhook = async (eventId: string) => {
        const rawBody = JSON.stringify({
          event: "refund.failed",
          payload: {
            refund: {
              entity: {
                id: gwRefundId,
                payment_id: scenario.rzpPaymentId,
                amount: 20000,
                status: "failed",
              },
            },
          },
        });
        const signature = crypto
          .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET!)
          .update(rawBody)
          .digest("hex");
        const req = new NextRequest("http://localhost:3000/api/webhooks/razorpay", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-razorpay-signature": signature,
            "x-razorpay-event-id": eventId,
          },
          body: rawBody,
        });
        return razorpayWebhookPost(req);
      };

      const wh1 = await sendWebhook(`evt_contra_1_${runId}`);
      expect(wh1.status).toBe(200);
      const wh2 = await sendWebhook(`evt_contra_2_${runId}`);
      expect(wh2.status).toBe(200);

      const afterRef = await pool
        .request()
        .input("RefId", sql.BigInt, scenario.refundId)
        .query<{ Status: string }>("SELECT Status FROM dbo.Refunds WHERE RefundId = @RefId");
      expect(afterRef.recordset[0]?.Status).toBe("REFUNDED");

      const afterOrd = await pool
        .request()
        .input("OrderId", sql.BigInt, scenario.orderId)
        .query<{ PaidAmount: number; Status: string }>(
          "SELECT PaidAmount, Status FROM dbo.Orders WHERE OrderId = @OrderId",
        );
      expect(afterOrd.recordset[0]).toEqual(beforeOrd.recordset[0]);

      const recRows = await pool
        .request()
        .input("RefId", sql.BigInt, scenario.refundId)
        .query<{ IssueType: string; Status: string }>(
          "SELECT IssueType, Status FROM dbo.PaymentReconciliations WHERE RefundId = @RefId AND IssueType = 'OTHER'",
        );
      expect(recRows.recordset).toHaveLength(1);
      expect(recRows.recordset[0]).toMatchObject({ IssueType: "OTHER", Status: "OPEN" });

      const histRows = await pool
        .request()
        .input("OrderId", sql.BigInt, scenario.orderId)
        .query<{ Remarks: string }>(
          "SELECT Remarks FROM dbo.OrderStatusHistory WHERE OrderId = @OrderId AND Remarks LIKE N'Contradictory gateway refund.failed%'",
        );
      expect(histRows.recordset).toHaveLength(1);

      // Also verify out-of-order refund.failed -> refund.processed settles properly on another row
      const ooo = await createCapturedRefundScenario("ooo_refund", { refundStatus: "PROCESSING" });
      await withTransaction(
        (tx) =>
          finalizeRefundSettlementTx(tx, {
            refundId: ooo.refundId,
            gatewayRefundId: `rfnd_ooo_f_${runId}`,
            targetStatus: "FAILED",
            actorUserId: staffUserId,
          }),
        "SERIALIZABLE",
      );
      const oooRecovered = await withTransaction(
        (tx) =>
          finalizeRefundSettlementTx(tx, {
            refundId: ooo.refundId,
            gatewayRefundId: `rfnd_ooo_ok_${runId}`,
            targetStatus: "REFUNDED",
            actorUserId: staffUserId,
          }),
        "SERIALIZABLE",
      );
      expect(oooRecovered.status).toBe("REFUNDED");
    }, 25_000);

    it("returns accurate RESERVATION_AND_PAYMENT_MAINTENANCE status and OPEN/UNDER_REVIEW counts from GET /api/health", async () => {
      const jobRes = await runReservationMaintenanceJob({
        batchSize: 10,
        triggerSource: "HEALTH_INTEGRATION_TEST",
      });
      expect(jobRes.ok).toBe(true);
      if (jobRes.jobRunId) createdJobRunIds.push(jobRes.jobRunId);

      const scenario = await createCapturedRefundScenario("health_rec", {
        refundStatus: "FAILED",
      });
      await withTransaction(
        (tx) =>
          new sql.Request(tx)
            .input("OrderId", sql.BigInt, scenario.orderId)
            .input("PayId", sql.BigInt, scenario.paymentId)
            .input("RefId", sql.BigInt, scenario.refundId).query(`
              INSERT INTO dbo.PaymentReconciliations (IssueType, OrderId, PaymentId, RefundId, Status, RecommendedAction)
              VALUES
                ('STUCK_REFUND', @OrderId, @PayId, @RefId, 'OPEN', N'Test OPEN item'),
                ('OTHER', @OrderId, @PayId, @RefId, 'UNDER_REVIEW', N'Test UNDER_REVIEW item'),
                ('OTHER', @OrderId, @PayId, @RefId, 'RESOLVED_REFUNDED', N'Resolved item should not count')
            `),
        "READ_COMMITTED",
      );

      const pool = await getDbPool();
      const expectedOpenRes = await pool
        .request()
        .query<{ Cnt: number }>(
          "SELECT COUNT(1) AS Cnt FROM dbo.PaymentReconciliations WHERE Status IN ('OPEN', 'UNDER_REVIEW')",
        );

      const res = await healthGet();
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);
      expect(body.database).toBe("connected");
      expect(body.openReconciliationsCount).toBe(expectedOpenRes.recordset[0]!.Cnt);
      expect(body.openReconciliationsCount).toBeGreaterThanOrEqual(2);
      expect(body.maintenanceJob).toBeTruthy();
      expect(body.maintenanceJob.status).toBe("SUCCEEDED");
      expect(typeof body.maintenanceJob.lastRunAtUtc).toBe("string");
    }, 20_000);
  },
);
